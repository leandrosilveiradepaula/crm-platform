import { createAdminClient } from '@/lib/supabase/admin';
import { createTtlCache } from '@/lib/ttl-cache';
import type { AccessState } from '@/config/subscription';

export type OrganizationStatus = 'active' | 'suspended';

// A suspension, an ended trial or a cancellation reaches every open session within this time.
const accessCache = createTtlCache<AccessState>({ ttlMs: 15_000, maxEntries: 500 });

/**
 * Companies. The tables are server-only; the operator script creates,
 * suspends, resumes and sets plans. The application only asks whether a
 * company may be used.
 */
export class OrganizationService {
    /**
     * Why a company may not be used, or 'ok'. A company without a row, or without a
     * subscription, counts as usable (fixtures and companies from before the tables).
     */
    static async access(organizationId: string, now: number = Date.now()): Promise<AccessState> {
        const cached = accessCache.get(organizationId, now);
        if (cached) return cached;
        const supabase = createAdminClient();
        const [organization, subscription] = await Promise.all([
            supabase.from('organizations').select('status').eq('id', organizationId).maybeSingle(),
            supabase.from('organization_subscriptions').select('status,trial_ends_at').eq('organization_id', organizationId).maybeSingle(),
        ]);
        if (organization.error || subscription.error) throw new Error('Unauthorized: Organization unavailable');
        const sub = subscription.data as { status?: string; trial_ends_at?: string | null } | null;
        let state: AccessState = 'ok';
        if ((organization.data as { status?: string } | null)?.status === 'suspended') state = 'suspended';
        else if (sub?.status === 'canceled') state = 'canceled';
        else if (sub?.status === 'trial' && sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() <= now) state = 'trial_ended';
        accessCache.set(organizationId, state, now);
        return state;
    }

    /** True when the company may not be used, for any reason. */
    static async isBlocked(organizationId: string): Promise<boolean> {
        return (await this.access(organizationId)) !== 'ok';
    }

    /** Test hook: forget what was cached. */
    static forget(organizationId?: string): void {
        if (organizationId) accessCache.delete(organizationId);
    }
}
