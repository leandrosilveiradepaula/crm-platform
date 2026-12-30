import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import { alertVisibleTo, type AlertRow } from '@/config/alerts';
import { ESCALATION_PUSH_ROLES, alertPushMessage, inQuietHours, type PushItem } from '@/config/alert-center';
import { AgendaAlertService } from './AgendaAlertService';
import { AlertService } from './AlertService';
import { SchedulingService } from './SchedulingService';

const PUSH_COLUMNS = 'id,kind,audience,audience_user_ids,severity,title,body,href,ref,lead_id,seen_at,escalated_at,created_at,pushed_at,escalation_pushed_at';
type PushRow = AlertRow & { pushed_at: string | null; escalation_pushed_at: string | null };
type Member = { id: string; role: string | null };

/**
 * Phone alerts of the alert center: sends each alert once to its audience and once more to the manager and the
 * administrator when it escalates. Quiet hours hold everything but the urgent alerts; what waited goes out together
 * on the first check after the quiet period. Best effort: the bell is the record, the phone is the nudge.
 */
export class AlertCenterService {
    /** Sends what is due now. Answers how many phone alerts left. */
    static async dispatch(organizationId: string, now = Date.now()): Promise<number> {
        // The clinic turned the phone alerts off (Configurações → Alertas no celular): the bell still works.
        if (!(await AgendaAlertService.settings(organizationId)).enabled) return 0;
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('alerts').select(PUSH_COLUMNS)
            .eq('organization_id', organizationId).is('handled_at', null)
            .or('pushed_at.is.null,and(escalated_at.not.is.null,escalation_pushed_at.is.null)')
            .order('created_at', { ascending: true }).limit(200);
        if (error || !data?.length) return 0;
        const [settings, scheduling] = await Promise.all([AlertService.settings(organizationId), SchedulingService.settings(organizationId).catch(() => null)]);
        const quiet = inQuietHours(settings, now, scheduling?.timeZone || 'America/Sao_Paulo');
        // An alert whose cause is gone while it waited is closed here, not sent.
        const live = await AlertService.reconcile(organizationId, data as PushRow[]) as PushRow[];
        const allowed = (row: PushRow) => !quiet || row.severity === 'urgent';
        const first = live.filter((row) => !row.pushed_at && allowed(row));
        const escalated = live.filter((row) => row.escalated_at && !row.escalation_pushed_at && allowed(row));
        if (first.length === 0 && escalated.length === 0) return 0;

        const [claimedFirst, claimedEscalated] = await Promise.all([
            AlertCenterService.claim(organizationId, first, false), AlertCenterService.claim(organizationId, escalated, true),
        ]);
        const members = await AlertCenterService.members(organizationId);
        const labels = await AlertService.patientLabels(organizationId, [...claimedFirst, ...claimedEscalated]);
        const perUser = new Map<string, PushItem[]>();
        const add = (userId: string, row: PushRow) => {
            const items = perUser.get(userId) || [];
            if (items.some((item) => item.id === row.id)) return;
            items.push({ id: row.id, title: row.title, body: row.body, patient: row.lead_id ? labels.get(row.lead_id) ?? null : null, href: row.href, urgent: row.severity === 'urgent' });
            perUser.set(userId, items);
        };
        for (const row of claimedFirst) for (const member of members) if (alertVisibleTo({ ...row, escalated_at: null }, member.role, member.id)) add(member.id, row);
        for (const row of claimedEscalated) {
            // Whoever is already in the audience got the first alert; the escalation reaches the others.
            for (const member of members) {
                const inAudience = alertVisibleTo({ ...row, escalated_at: null }, member.role, member.id);
                if (!inAudience && ESCALATION_PUSH_ROLES.includes(member.role || '')) add(member.id, row);
            }
        }
        let sent = 0;
        for (const [userId, items] of perUser) {
            const role = members.find((member) => member.id === userId)?.role ?? null;
            const ordered = [...items].sort((a, b) => Number(b.urgent) - Number(a.urgent));
            sent += await AgendaAlertService.sendToUser(organizationId, userId, alertPushMessage(ordered, role)).catch(() => 0);
        }
        return sent;
    }

    private static async claim(organizationId: string, rows: PushRow[], escalation: boolean): Promise<PushRow[]> {
        if (rows.length === 0) return [];
        const { data, error } = await createAdminClient().rpc('claim_alert_push', { p_org: organizationId, p_ids: rows.map((row) => row.id), p_escalation: escalation });
        if (error || !Array.isArray(data)) return [];
        const taken = new Set(data as string[]);
        return rows.filter((row) => taken.has(row.id));
    }

    private static async members(organizationId: string): Promise<Member[]> {
        const { data } = await createAdminClient().from('profiles').select('id,role').eq('organization_id', organizationId).eq('status', 'active').limit(500);
        return ((data || []) as Member[]).filter((row) => typeof row.id === 'string');
    }

    /** One organization's check: escalate what is late, send what is due, forget handled alerts past the retention. */
    static async run(organizationId: string, options: { purge?: boolean; now?: number } = {}): Promise<{ sent: number; purged: number }> {
        const supabase = createAdminClient();
        // The clinic's own rules look at the agenda and the receipts first, so what they open goes out in the same check.
        await AlertCenterService.evaluateRules(organizationId, options.now);
        await supabase.rpc('escalate_due_alerts', { p_org: organizationId });
        const sent = await AlertCenterService.dispatch(organizationId, options.now).catch(() => 0);
        let purged = 0;
        if (options.purge) {
            const { retentionDays } = await AlertService.settings(organizationId);
            const result = await supabase.rpc('purge_handled_alerts', { p_org: organizationId, p_days: retentionDays });
            purged = typeof result.data === 'number' ? result.data : 0;
        }
        return { sent, purged };
    }

    private static async evaluateRules(organizationId: string, now?: number): Promise<void> {
        try {
            // Loaded on demand: the rule service reaches the scheduling service, which raises alerts too.
            const { AlertRuleService } = await import('./AlertRuleService');
            await AlertRuleService.evaluate(organizationId, { now });
        } catch { /* the bell and the phone keep working without the rules */ }
    }

    /** Every organization that has alerts or rules (scheduled run). */
    static async runAll(options: { purge?: boolean; now?: number } = {}): Promise<{ organizations: number; sent: number; purged: number }> {
        const { data } = await createAdminClient().from('alerts').select('organization_id').order('created_at', { ascending: false }).limit(5000);
        const withRules = await import('./AlertRuleService').then(({ AlertRuleService }) => AlertRuleService.organizationsWithRules()).catch(() => [] as string[]);
        const blocked = await OrganizationService.blockedIds(options.now);
        const organizations = Array.from(new Set([...((data || []) as Array<{ organization_id: string }>).map((row) => row.organization_id), ...withRules])).filter((id) => !blocked.has(id));
        const total = { organizations: organizations.length, sent: 0, purged: 0 };
        for (const organizationId of organizations) {
            const result = await AlertCenterService.run(organizationId, options).catch(() => null);
            if (result) { total.sent += result.sent; total.purged += result.purged; }
        }
        return total;
    }
}
