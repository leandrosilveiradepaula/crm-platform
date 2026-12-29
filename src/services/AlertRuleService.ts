import { createAdminClient } from '@/lib/supabase/admin';
import { RULE_ALERT_KIND } from '@/config/alerts';
import {
    ALERT_RULE_LIMIT, ALERT_RULE_RAISE_CAP, ALERT_RULE_TRIGGERS, absentPatients, isRuleUuid, missedStreaks, parseRuleRef,
    patientCancellations, receiptsWaiting, ruleFromRow, ruleHref, ruleLookbackDays, ruleRef, sanitizeAlertRuleInput, unansweredConversations,
    type AlertRule, type AlertRuleTrigger, type ReceiptRow, type WaitingConversation, type WaitingMessage,
} from '@/config/alert-rules';
import { INBOX_TEAM_QUEUE } from '@/config/service-inbox';
import { leadStageKind, resolveLeadFunnel } from '@/config/lead-funnel';
import { queueAlertDispatch } from '@/lib/alert-dispatch-trigger';
import { SchedulingService } from './SchedulingService';
import { SettingsService } from './SettingsService';

const RULE_COLUMNS = 'id,kind,threshold,window_days,audience,severity,escalate_minutes,enabled';
const MESSAGES_PER_CONVERSATION = 20;
/** Kinds decided by what just happened to one patient: they are looked at right after the event. */
export const EVENT_RULE_KINDS: readonly AlertRuleTrigger[] = ['missed_streak', 'cancellations'];
const DAY = 86_400_000;
const HOUR = 3_600_000;
/** A frequent trigger must not read the agenda of every clinic every few minutes: a rule is looked at most this often per server. */
const EVALUATE_SPACING_MS = 10 * 60_000;
const CHUNK = 100;
const PREVIEW_RULE_ID = '00000000-0000-4000-8000-000000000000';

interface Finding { ref: string; leadId: string | null; conversationId?: string | null }
interface Scope { leadIds?: string[]; receiptIds?: string[]; conversationIds?: string[] }

const chunks = <T>(list: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size));
    return out;
};

/**
 * Alert rules of the clinic. The administrator picks a trigger, a number and who is told; this service looks at the
 * agenda and the receipts of ONE organization, opens one alert per situation and closes it when the situation ends.
 * Texts come from the trigger (never from the rule), and the name of the patient reaches the screens only through the
 * clinic's privacy setting, like every other alert.
 */
export class AlertRuleService {
    private static lastEvaluated = new Map<string, number>();

    static async list(organizationId: string): Promise<AlertRule[]> {
        const { data, error } = await createAdminClient().from('alert_rules').select(RULE_COLUMNS)
            .eq('organization_id', organizationId).order('created_at', { ascending: true }).limit(ALERT_RULE_LIMIT);
        if (error) throw new Error('Não foi possível carregar as regras.');
        return ((data || []) as Array<Record<string, unknown>>).map(ruleFromRow).filter((rule): rule is AlertRule => rule !== null);
    }

    static async save(organizationId: string, userId: string, raw: unknown): Promise<{ success: true; id: string } | { success: false; error: string }> {
        const checked = sanitizeAlertRuleInput(raw);
        if (!checked.success) return checked;
        const rule = checked.value;
        const { data, error } = await createAdminClient().rpc('save_alert_rule', {
            p_org: organizationId, p_id: rule.id, p_kind: rule.kind, p_threshold: rule.threshold, p_window: rule.windowDays, p_audience: rule.audience,
            p_severity: rule.severity, p_escalate_minutes: rule.escalateMinutes, p_enabled: rule.enabled, p_user: userId,
        });
        if (error) {
            const text = `${error.message || ''}`;
            if (text.includes('ALERT_RULE_LIMIT')) return { success: false, error: `Cada clínica pode ter até ${ALERT_RULE_LIMIT} regras.` };
            if (text.includes('ALERT_RULE_NOT_FOUND')) return { success: false, error: 'Regra não encontrada.' };
            if (error.code === '23505') return { success: false, error: 'Já existe uma regra com esse tipo e esse número.' };
            return { success: false, error: 'Não foi possível salvar a regra.' };
        }
        return typeof data === 'string' && isRuleUuid(data) ? { success: true, id: data } : { success: false, error: 'Não foi possível salvar a regra.' };
    }

    static async remove(organizationId: string, id: string): Promise<boolean> {
        if (!isRuleUuid(id)) return false;
        const { data, error } = await createAdminClient().rpc('delete_alert_rule', { p_org: organizationId, p_id: id });
        if (error) throw new Error('Não foi possível excluir a regra.');
        return data === true;
    }

    private static async enabledRules(organizationId: string, ids?: string[]): Promise<AlertRule[]> {
        let query = createAdminClient().from('alert_rules').select(RULE_COLUMNS).eq('organization_id', organizationId).eq('enabled', true);
        if (ids) query = query.in('id', ids);
        const { data, error } = await query.limit(ALERT_RULE_LIMIT);
        if (error) throw new Error('rules unavailable');
        return ((data || []) as Array<Record<string, unknown>>).map(ruleFromRow).filter((rule): rule is AlertRule => rule !== null);
    }

    /** Patients still in the journey: not erased, not in a lost or closed stage. */
    private static async journeyLeads(organizationId: string, leadIds: string[]): Promise<Set<string>> {
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const supabase = createAdminClient();
        const kept = new Set<string>();
        for (const part of chunks([...new Set(leadIds)], 200)) {
            const { data, error } = await supabase.from('leads').select('id,status,erased_at').eq('organization_id', organizationId).in('id', part);
            if (error) throw new Error('leads unavailable');
            for (const lead of (data || []) as Array<{ id: string; status: string; erased_at: string | null }>) {
                const stage = leadStageKind(funnel, lead.status);
                if (!lead.erased_at && stage !== 'lost' && stage !== 'closed') kept.add(lead.id);
            }
        }
        return kept;
    }

    /** The situations a rule finds right now, optionally only among some patients or receipts. */
    private static async findings(organizationId: string, rule: AlertRule, now: number, scope: Scope = {}): Promise<Finding[]> {
        if (rule.kind === 'receipt_waiting') return AlertRuleService.receiptFindings(organizationId, rule, now, scope.receiptIds);
        if (rule.kind === 'conversation_unanswered') return AlertRuleService.conversationFindings(organizationId, rule, now, scope.conversationIds);
        const leadIds = scope.leadIds ? [...new Set(scope.leadIds)] : undefined;
        if (leadIds && leadIds.length === 0) return [];
        const from = new Date(now - ruleLookbackDays(rule.kind, rule.threshold, rule.windowDays) * DAY).toISOString();
        const parts = leadIds ? chunks(leadIds, 200) : [undefined];
        const found: Array<{ leadId: string; anchorId: string }> = [];
        for (const part of parts) {
            const rows = await SchedulingService.attendanceRows(organizationId, from, part ? { leadIds: part } : {});
            if (rule.kind === 'missed_streak') found.push(...missedStreaks(rows, rule.threshold, now));
            else if (rule.kind === 'absent_days') found.push(...absentPatients(rows, rule.threshold, now));
            else found.push(...patientCancellations(rows, rule.threshold, rule.windowDays ?? ALERT_RULE_TRIGGERS.cancellations.window.default, now));
        }
        if (found.length === 0) return [];
        const journey = await AlertRuleService.journeyLeads(organizationId, found.map((item) => item.leadId));
        return found.filter((item) => journey.has(item.leadId)).map((item) => ({ ref: ruleRef(rule.id, item.leadId, item.anchorId), leadId: item.leadId }));
    }

    /** Open conversations with the team that nobody answered for the minutes asked (the inbox's own waiting rule). */
    private static async conversationFindings(organizationId: string, rule: AlertRule, now: number, conversationIds?: string[]): Promise<Finding[]> {
        if (conversationIds && conversationIds.length === 0) return [];
        const supabase = createAdminClient();
        let query = supabase.from('omnichannel_conversations').select('id,lead_id,handled_by,status,queue').eq('organization_id', organizationId).eq('handled_by', 'human');
        query = conversationIds ? query.in('id', conversationIds.slice(0, 200)) : query.order('last_message_at', { ascending: false }).limit(300);
        const { data, error } = await query;
        if (error) throw new Error('conversations unavailable');
        const conversations = (data || []) as WaitingConversation[];
        if (conversations.length === 0) return [];
        const messages = await supabase.from('omnichannel_messages').select('id,conversation_id,sender_type,created_at')
            .eq('organization_id', organizationId).in('conversation_id', conversations.map((row) => row.id))
            .order('created_at', { ascending: false }).limit(conversations.length * MESSAGES_PER_CONVERSATION);
        if (messages.error) throw new Error('messages unavailable');
        const byConversation = new Map<string, WaitingMessage[]>();
        for (const message of (messages.data || []) as Array<WaitingMessage & { conversation_id: string }>) {
            const list = byConversation.get(message.conversation_id) || [];
            if (list.length < MESSAGES_PER_CONVERSATION) list.push(message);
            byConversation.set(message.conversation_id, list);
        }
        return unansweredConversations(conversations, byConversation, rule.threshold, now, INBOX_TEAM_QUEUE)
            .map((item) => ({ ref: ruleRef(rule.id, item.conversationId, item.anchorId), leadId: item.leadId, conversationId: item.conversationId }));
    }

    private static async receiptFindings(organizationId: string, rule: AlertRule, now: number, receiptIds?: string[]): Promise<Finding[]> {
        if (receiptIds && receiptIds.length === 0) return [];
        const supabase = createAdminClient();
        let query = supabase.from('monthly_pix_receipts').select('id,charge_id,received_at').eq('organization_id', organizationId);
        query = receiptIds
            ? query.in('id', receiptIds.slice(0, 200))
            : query.lte('received_at', new Date(now - rule.threshold * HOUR).toISOString()).order('received_at', { ascending: true }).limit(200);
        const { data, error } = await query;
        if (error) throw new Error('receipts unavailable');
        const receipts = (data || []) as Array<{ id: string; charge_id: string; received_at: string }>;
        if (receipts.length === 0) return [];
        const charges = await supabase.from('monthly_billing_charges').select('id,status,patient_id')
            .eq('organization_id', organizationId).in('id', [...new Set(receipts.map((row) => row.charge_id))]);
        if (charges.error) throw new Error('charges unavailable');
        const chargeOf = new Map(((charges.data || []) as Array<{ id: string; status: string; patient_id: string | null }>).map((row) => [row.id, row]));
        const rows: ReceiptRow[] = receipts.map((row) => ({
            id: row.id, received_at: row.received_at, charge_status: chargeOf.get(row.charge_id)?.status ?? null, patient_id: chargeOf.get(row.charge_id)?.patient_id ?? null,
        }));
        return receiptsWaiting(rows, rule.threshold, now).map((row) => ({ ref: ruleRef(rule.id, row.id), leadId: row.patient_id }));
    }

    /** Refs of this kind that already have an alert, open or handled: a handled situation never comes back. */
    private static async knownRefs(organizationId: string, refs: string[]): Promise<Set<string>> {
        const known = new Set<string>();
        for (const part of chunks(refs, CHUNK)) {
            const { data, error } = await createAdminClient().from('alerts').select('ref')
                .eq('organization_id', organizationId).eq('kind', RULE_ALERT_KIND).in('ref', part);
            if (error) throw new Error('alerts unavailable');
            for (const row of (data || []) as Array<{ ref: string }>) known.add(row.ref);
        }
        return known;
    }

    /**
     * Looks at every rule that is on and opens the alerts of the new situations. Best effort per rule: one failing
     * rule never stops the others. Answers how many alerts were opened.
     */
    static async evaluate(organizationId: string, options: { now?: number; force?: boolean; kinds?: readonly AlertRuleTrigger[]; leadIds?: string[] } = {}): Promise<number> {
        const now = options.now ?? Date.now();
        const scoped = Boolean(options.leadIds);
        const last = AlertRuleService.lastEvaluated.get(organizationId) ?? 0;
        // A look at one patient right after an event is cheap and never waits for the spacing of the full check.
        if (!options.force && !scoped && now - last < EVALUATE_SPACING_MS) return 0;
        const rules = (await AlertRuleService.enabledRules(organizationId).catch(() => [] as AlertRule[]))
            .filter((rule) => !options.kinds || options.kinds.includes(rule.kind));
        if (rules.length === 0) return 0;
        if (!scoped) AlertRuleService.lastEvaluated.set(organizationId, now);
        let opened = 0;
        let urgent = false;
        for (const rule of rules) {
            try {
                const found = await AlertRuleService.findings(organizationId, rule, now, options.leadIds ? { leadIds: options.leadIds } : {});
                if (found.length === 0) continue;
                const known = await AlertRuleService.knownRefs(organizationId, found.map((item) => item.ref));
                const trigger = ALERT_RULE_TRIGGERS[rule.kind];
                let raisedHere = 0;
                for (const item of found) {
                    if (raisedHere >= ALERT_RULE_RAISE_CAP) break;
                    if (known.has(item.ref)) continue;
                    const { data, error } = await createAdminClient().rpc('raise_rule_alert', {
                        p_org: organizationId, p_rule: rule.id, p_ref: item.ref, p_lead: item.leadId, p_title: trigger.title, p_body: trigger.body,
                        p_href: ruleHref(rule.kind, item.leadId, item.conversationId ?? null),
                    });
                    if (error) throw new Error('raise failed');
                    if (typeof data === 'string') { raisedHere++; opened++; if (rule.severity === 'urgent') urgent = true; }
                }
            } catch (error) {
                console.error('Alert rule failed', { rule: rule.id, kind: rule.kind, message: error instanceof Error ? error.message : 'unknown' });
            }
        }
        if (opened > 0) queueAlertDispatch(organizationId, { urgent });
        return opened;
    }

    /**
     * Which of the refs of rule alerts are still true: the rule is on and its situation holds. Throws when the rules or
     * the data cannot be read, so the caller keeps the alerts instead of closing them on a failed read.
     */
    static async stillOpen(organizationId: string, refs: string[], now = Date.now()): Promise<Set<string>> {
        const alive = new Set<string>();
        const byRule = new Map<string, Array<{ ref: string; subject: string }>>();
        for (const ref of refs) {
            const parsed = parseRuleRef(ref);
            if (!parsed) continue; // not a ref this engine writes: closed
            byRule.set(parsed.ruleId, [...(byRule.get(parsed.ruleId) || []), { ref, subject: parsed.subject }]);
        }
        if (byRule.size === 0) return alive;
        const rules = await AlertRuleService.enabledRules(organizationId, [...byRule.keys()]);
        for (const rule of rules) {
            const entries = byRule.get(rule.id) || [];
            const subjects = entries.map((entry) => entry.subject);
            const scope: Scope = rule.kind === 'receipt_waiting' ? { receiptIds: subjects }
                : rule.kind === 'conversation_unanswered' ? { conversationIds: subjects } : { leadIds: subjects };
            const found = await AlertRuleService.findings(organizationId, rule, now, scope);
            const current = new Set(found.map((item) => item.ref));
            for (const entry of entries) if (current.has(entry.ref)) alive.add(entry.ref);
        }
        return alive;
    }

    /**
     * How many patients (or receipts) the rule would warn about today, before it is turned on. Only a number: no name
     * leaves the server. Reads, never writes.
     */
    static async preview(organizationId: string, raw: unknown, now = Date.now()): Promise<{ success: true; count: number } | { success: false; error: string }> {
        const checked = sanitizeAlertRuleInput(raw);
        if (!checked.success) return checked;
        const { value } = checked;
        const rule: AlertRule = { id: value.id ?? PREVIEW_RULE_ID, kind: value.kind, threshold: value.threshold, windowDays: value.windowDays, audience: value.audience, severity: value.severity, escalateMinutes: value.escalateMinutes, enabled: true };
        try {
            return { success: true, count: (await AlertRuleService.findings(organizationId, rule, now)).length };
        } catch {
            return { success: false, error: 'Não foi possível calcular agora. Tente de novo.' };
        }
    }

    /** Organizations that have a rule on (the scheduled run also looks at clinics that have no alert yet). */
    static async organizationsWithRules(): Promise<string[]> {
        const { data } = await createAdminClient().from('alert_rules').select('organization_id').eq('enabled', true).limit(5000);
        return [...new Set(((data || []) as Array<{ organization_id: string }>).map((row) => row.organization_id))];
    }
}
