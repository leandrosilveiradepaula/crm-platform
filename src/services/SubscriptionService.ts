import { createAdminClient } from '@/lib/supabase/admin';
import { createTtlCache } from '@/lib/ttl-cache';
import { NO_LIMITS, UsageLimitError, type PlanLimits, type SubscriptionStatus, type UsageMetric } from '@/config/subscription';

export interface SubscriptionView {
    /** False for a company with no subscription row: no limits. */
    hasPlan: boolean;
    planCode: string | null;
    planName: string | null;
    status: SubscriptionStatus | null;
    trialEndsAt: string | null;
    periodEndsAt: string | null;
    limits: PlanLimits;
}

export interface UsageView { users: number; pendingInvitations: number; whatsappMessages: number; aiCalls: number }

const WITHOUT_PLAN: SubscriptionView = { hasPlan: false, planCode: null, planName: null, status: null, trialEndsAt: null, periodEndsAt: null, limits: NO_LIMITS };
// A plan change reaches every request within this time.
const cache = createTtlCache<SubscriptionView>({ ttlMs: 15_000, maxEntries: 500 });

type SubscriptionRow = {
    status: SubscriptionStatus; trial_ends_at: string | null; current_period_ends_at: string | null;
    plans: { code: string; name: string; max_users: number | null; max_whatsapp_messages: number | null; max_ai_calls: number | null } | null;
};

const METRIC_LIMIT: Record<UsageMetric, keyof PlanLimits> = { whatsapp_messages: 'whatsappMessages', ai_calls: 'aiCalls' };

/** The month used by the counters: first day, in the clinic's time zone (America/Sao_Paulo). */
export function usagePeriod(now: Date = new Date()): string {
    const local = new Date(now.getTime() - 3 * 3_600_000);
    return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Plan, limits and usage of a company. Everything here fails open on a storage
 * problem: a counter outage must not stop the care of patients.
 */
export class SubscriptionService {
    static async get(organizationId: string): Promise<SubscriptionView> {
        const cached = cache.get(organizationId);
        if (cached) return cached;
        let result: { data: unknown; error: unknown };
        try {
            result = await createAdminClient().from('organization_subscriptions')
                .select('status,trial_ends_at,current_period_ends_at,plans(code,name,max_users,max_whatsapp_messages,max_ai_calls)')
                .eq('organization_id', organizationId).maybeSingle();
        } catch { return WITHOUT_PLAN; }
        const { data, error } = result;
        if (error) return WITHOUT_PLAN;
        const row = data as unknown as SubscriptionRow | null;
        const view: SubscriptionView = !row?.plans ? WITHOUT_PLAN : {
            hasPlan: true, planCode: row.plans.code, planName: row.plans.name, status: row.status,
            trialEndsAt: row.trial_ends_at, periodEndsAt: row.current_period_ends_at,
            limits: { users: row.plans.max_users, whatsappMessages: row.plans.max_whatsapp_messages, aiCalls: row.plans.max_ai_calls },
        };
        cache.set(organizationId, view);
        return view;
    }

    /** Counts one unit before it is used. Throws UsageLimitError at the limit; counts nothing when it does. */
    static async consume(organizationId: string, metric: UsageMetric): Promise<void> {
        const limit = (await SubscriptionService.get(organizationId)).limits[METRIC_LIMIT[metric]];
        let outcome: { data: unknown; error: unknown };
        try {
            outcome = await createAdminClient().rpc('consume_usage', { p_organization_id: organizationId, p_metric: metric, p_amount: 1, p_limit: limit });
        } catch { outcome = { data: null, error: true }; }
        if (outcome.error) { console.error('[Subscription] usage counter unavailable'); return; }
        if (outcome.data === false) throw new UsageLimitError(metric);
    }

    /** Gives one unit back, for an action that was counted and then did not happen. */
    static async release(organizationId: string, metric: UsageMetric): Promise<void> {
        try {
            await createAdminClient().rpc('consume_usage', { p_organization_id: organizationId, p_metric: metric, p_amount: -1, p_limit: null });
        } catch { /* a counter that cannot be reached is not worth failing a send for */ }
    }

    /** The plan's message when the limit was reached, else null. For callers that answer with a message instead of throwing. */
    static async refuse(organizationId: string, metric: UsageMetric): Promise<string | null> {
        try { await SubscriptionService.consume(organizationId, metric); return null; } catch (error) {
            if (error instanceof UsageLimitError) return error.message;
            return null;
        }
    }

    static async usage(organizationId: string, now: Date = new Date()): Promise<UsageView> {
        const supabase = createAdminClient();
        const [active, pending, used] = await Promise.all([
            supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('status', 'active'),
            supabase.from('invitations').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('status', 'pending').gt('expires_at', now.toISOString()),
            supabase.from('organization_usage').select('metric,used').eq('organization_id', organizationId).eq('period', usagePeriod(now)),
        ]);
        const byMetric = new Map(((used.data ?? []) as { metric: string; used: number }[]).map((row) => [row.metric, row.used]));
        return { users: active.count ?? 0, pendingInvitations: pending.count ?? 0, whatsappMessages: byMetric.get('whatsapp_messages') ?? 0, aiCalls: byMetric.get('ai_calls') ?? 0 };
    }

    /**
     * Whether one more person (an invitation or a reactivation) fits the plan.
     * `replacingInvitationFor` names the e-mail of a pending invitation that the new one replaces.
     */
    static async canAddUser(organizationId: string, options: { replacingInvitationFor?: string } = {}): Promise<boolean> {
        const max = (await SubscriptionService.get(organizationId)).limits.users;
        if (max === null) return true;
        try {
            const supabase = createAdminClient();
            const { count: active, error } = await supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('status', 'active');
            let pendingQuery = supabase.from('invitations').select('id', { count: 'exact', head: true })
                .eq('organization_id', organizationId).eq('status', 'pending').gt('expires_at', new Date().toISOString());
            if (options.replacingInvitationFor) pendingQuery = pendingQuery.neq('email', options.replacingInvitationFor);
            const { count: pending, error: pendingError } = await pendingQuery;
            if (error || pendingError) return true;
            return (active ?? 0) + (pending ?? 0) < max;
        } catch { return true; }
    }

    /** A person who holds an invitation already counts; this checks only the people already active. */
    static async canActivateInvitedUser(organizationId: string): Promise<boolean> {
        const max = (await SubscriptionService.get(organizationId)).limits.users;
        if (max === null) return true;
        const { count, error } = await createAdminClient().from('profiles').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('status', 'active');
        if (error) return true;
        return (count ?? 0) < max;
    }

    /** Test hook. */
    static forget(organizationId?: string): void {
        if (organizationId) cache.delete(organizationId);
    }
}
