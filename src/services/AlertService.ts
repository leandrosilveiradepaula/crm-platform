import { createAdminClient } from '@/lib/supabase/admin';
import { PixProofService } from './PixProofService';
import { PayoutUnpricedService } from './PayoutUnpricedService';
import {
    ALERT_KIND_CONFIG, ALERT_PANEL_LIMIT, RULE_ALERT_KIND, alertShowsPatient, alertVisibleTo, alertView, sortAlerts,
    type AlertKind, type AlertRow, type AlertView,
} from '@/config/alerts';
import {
    ALERT_CENTER_SETTINGS_KEY, escalationMinutesFor, sanitizeAlertCenterSettings, type AlertCenterSettings,
} from '@/config/alert-center';
import { queueAlertDispatch } from '@/lib/alert-dispatch-trigger';
import { queueAlertRuleSweep } from '@/lib/alert-rule-trigger';
import { AGENDA_ALERT_SETTINGS_KEY, patientLabel, sanitizeAgendaAlertSettings } from '@/config/agenda-alerts';
import { hasCrisisSigns } from '@/config/reception-ai';
import { INBOX_TEAM_QUEUE, normalizeInboxStatus, waitingSinceFrom } from '@/config/service-inbox';

const ALERT_COLUMNS = 'id,kind,audience,audience_user_ids,severity,title,body,href,ref,lead_id,seen_at,escalated_at,created_at';
const MESSAGES_PER_CONVERSATION = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MyAlerts {
    alerts: AlertView[];
    /** Alerts nobody has looked at yet. */
    unseen: number;
}

interface RaiseInput {
    ref: string;
    leadId?: string | null;
    conversationId?: string | null;
    /** Overrides the kind's fixed link (the conversation alerts open their own conversation). */
    href?: string | null;
    /** Single users who also receive it (the professional of a patient). */
    userIds?: string[];
}

/** Scheduled money jobs and the screen where each one is checked. */
const BILLING_JOBS = { pix_issuance: '/financeiro/saldos', pix_delivery: '/financeiro/saldos', payout_closing: '/financeiro/repasses', pix_reminder: '/financeiro/inadimplencia' } as const;

/** Which alerts of one kind are still true: refs that came back are kept, the others are closed. */
type StillOpen = (organizationId: string, refs: string[]) => Promise<Set<string>>;

async function stillOpenWhere<T extends { id: string }>(
    organizationId: string, table: string, columns: string, refs: string[], keep: (row: T) => boolean,
): Promise<Set<string>> {
    const ids = refs.filter((ref) => UUID.test(ref));
    if (ids.length === 0) return new Set();
    const { data, error } = await createAdminClient().from(table).select(columns).eq('organization_id', organizationId).in('id', ids);
    // A read that failed must not close alerts: keep them all until the next look.
    if (error) return new Set(refs);
    return new Set(((data || []) as unknown as T[]).filter(keep).map((row) => row.id));
}

/**
 * The alert center. Writes go through SECURITY DEFINER functions (the table is read-only to the
 * service role); every call is scoped by the organization of the session.
 */
export class AlertService {
    static async settings(organizationId: string): Promise<AlertCenterSettings> {
        const { data, error } = await createAdminClient().from('app_settings').select('value')
            .eq('key', ALERT_CENTER_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        return sanitizeAlertCenterSettings(error || !data ? null : (data as { value: unknown }).value);
    }

    static async saveSettings(organizationId: string, input: unknown): Promise<{ success: true; value: AlertCenterSettings } | { success: false; error: string }> {
        const value = sanitizeAlertCenterSettings(input);
        const { error } = await createAdminClient().from('app_settings').upsert({
            key: ALERT_CENTER_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) return { success: false, error: 'Não foi possível salvar os alertas.' };
        return { success: true, value };
    }

    /** Opens (or refreshes) the open alert of this kind and ref. Never throws to the caller of a business action. */
    static async raise(organizationId: string, kind: AlertKind, input: RaiseInput): Promise<void> {
        const config = ALERT_KIND_CONFIG[kind];
        const settings = await AlertService.settings(organizationId);
        const escalateAt = new Date(Date.now() + escalationMinutesFor(kind, settings) * 60_000).toISOString();
        const { error } = await createAdminClient().rpc('raise_alert', {
            p_org: organizationId, p_kind: kind, p_ref: input.ref.slice(0, 120),
            p_audience: config.audience, p_audience_user_ids: (input.userIds || []).filter((id) => UUID.test(id)), p_severity: config.severity,
            p_title: config.title, p_body: config.body,
            p_lead: input.leadId ?? null, p_conversation: input.conversationId ?? null,
            p_href: input.href ?? config.href, p_escalate_at: escalateAt,
        });
        if (error) throw new Error('Não foi possível registrar o alerta.');
        // The phones hear about it once the answer of the real action went out.
        queueAlertDispatch(organizationId, { urgent: config.severity === 'urgent' });
    }

    /** Same as `raise`, for the places where an alert must never break the real work. */
    static async tryRaise(organizationId: string, kind: AlertKind, input: RaiseInput): Promise<void> {
        await AlertService.raise(organizationId, kind, input).catch(() => undefined);
    }

    /** The cause is gone: the alerts of these refs close without a person. */
    static async resolve(organizationId: string, kind: AlertKind, refs: string[]): Promise<void> {
        if (refs.length === 0) return;
        await createAdminClient().rpc('resolve_alerts', { p_org: organizationId, p_kind: kind, p_refs: refs });
    }

    static async tryResolve(organizationId: string, kind: AlertKind, refs: string[]): Promise<void> {
        await AlertService.resolve(organizationId, kind, refs).catch(() => undefined);
    }

    /** A scheduled money job that failed for the organization opens an alert; its next good run closes it. */
    static async reportBillingJob(organizationId: string, job: keyof typeof BILLING_JOBS, failed: boolean): Promise<void> {
        if (failed) await AlertService.tryRaise(organizationId, 'billing_job_failed', { ref: job, href: BILLING_JOBS[job] });
        else await AlertService.tryResolve(organizationId, 'billing_job_failed', [job]);
    }

    // ── Conversations ───────────────────────────────────────────────────

    /**
     * Brings the alert of one conversation in line with the conversation: opens it when the team has
     * to answer, closes it when it does not (answered, closed, or back with the assistant).
     * Best effort: the callers never fail because of an alert.
     */
    static async syncConversation(organizationId: string, conversationId: string): Promise<void> {
        const supabase = createAdminClient();
        const { data: conversation } = await supabase.from('omnichannel_conversations')
            .select('id,lead_id,handled_by,status,queue')
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        const row = conversation as { id: string; lead_id: string | null; handled_by: string | null; status: string | null; queue: string | null } | null;
        if (!row || row.queue === INBOX_TEAM_QUEUE) return;
        const waiting = await AlertService.waitingConversations(organizationId, [row]);
        if (waiting.has(row.id)) {
            await AlertService.raise(organizationId, 'conversation_waiting', {
                ref: row.id, leadId: row.lead_id, conversationId: row.id, href: `/atendimento?conversa=${row.id}`,
            });
        } else await AlertService.resolve(organizationId, 'conversation_waiting', [row.id]);
    }

    /** Conversations among `rows` that still wait for the team (same rule as the inbox). */
    private static async waitingConversations(
        organizationId: string, rows: { id: string; handled_by: string | null; status: string | null }[],
    ): Promise<Set<string>> {
        const waiting = new Set<string>();
        const candidates = rows.filter((row) => row.handled_by === 'human' && normalizeInboxStatus(row.status) !== 'closed');
        if (candidates.length === 0) return waiting;
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_messages').select('conversation_id,sender_type,created_at')
            .eq('organization_id', organizationId).in('conversation_id', candidates.map((row) => row.id))
            .order('created_at', { ascending: false }).limit(candidates.length * MESSAGES_PER_CONVERSATION);
        const byConversation = new Map<string, { senderType: string; createdAt: string }[]>();
        for (const message of (data || []) as { conversation_id: string; sender_type: string; created_at: string }[]) {
            const list = byConversation.get(message.conversation_id) || [];
            if (list.length < MESSAGES_PER_CONVERSATION) list.push({ senderType: message.sender_type, createdAt: message.created_at });
            byConversation.set(message.conversation_id, list);
        }
        for (const row of candidates) {
            if (waitingSinceFrom(byConversation.get(row.id) || [], { handledBy: 'human', status: normalizeInboxStatus(row.status) })) waiting.add(row.id);
        }
        return waiting;
    }

    // ── Risk ────────────────────────────────────────────────────────────

    /**
     * A message of the patient shows signs of crisis: urgent alert to the Recepção, the Administrador and the
     * professional who attends the patient. Nothing of the message goes into the alert.
     */
    static async checkRisk(organizationId: string, conversation: { id: string; leadId: string | null }, text: string): Promise<void> {
        if (!hasCrisisSigns([{ senderType: 'contact', content: text }])) return;
        const userIds = conversation.leadId ? await AlertService.professionalUsersOf(organizationId, conversation.leadId).catch(() => []) : [];
        await AlertService.raise(organizationId, 'patient_risk', {
            ref: conversation.id, leadId: conversation.leadId, conversationId: conversation.id, href: `/atendimento?conversa=${conversation.id}`, userIds,
        });
    }

    /** Users linked to the professional of the patient's latest appointment (Configurações → Agenda → Anotações por áudio). */
    private static async professionalUsersOf(organizationId: string, leadId: string): Promise<string[]> {
        const { data } = await createAdminClient().from('appointments').select('professional_id')
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('status', 'confirmed').not('professional_id', 'is', null)
            .order('starts_at', { ascending: false }).limit(1).maybeSingle();
        const professional = (data as { professional_id: string | null } | null)?.professional_id;
        if (!professional) return [];
        // Loaded on demand: the note service reaches the scheduling service, which raises alerts too.
        const { SessionNoteService } = await import('./SessionNoteService');
        const links = (await SessionNoteService.settings(organizationId)).professionalUsers;
        const user = links[professional];
        return typeof user === 'string' && UUID.test(user) ? [user] : [];
    }

    // ── Reading ─────────────────────────────────────────────────────────

    /** What of each kind is still true, so a handled cause closes its alert without a person. */
    private static readonly STILL_OPEN: Partial<Record<AlertKind, StillOpen>> = {
        conversation_waiting: async (organizationId, refs) => {
            const { data, error } = await createAdminClient().from('omnichannel_conversations').select('id,handled_by,status')
                .eq('organization_id', organizationId).in('id', refs.filter((ref) => UUID.test(ref)));
            if (error) return new Set(refs);
            return AlertService.waitingConversations(organizationId, (data || []) as { id: string; handled_by: string | null; status: string | null }[]);
        },
        pix_receipt: (organizationId, refs) => AlertService.proofsStillWaiting(organizationId, refs),
        pix_proof_not_found: (organizationId, refs) => AlertService.proofsStillWaiting(organizationId, refs),
        appointment_missed: (organizationId, refs) => stillOpenWhere<{ id: string; attendance: string | null }>(
            organizationId, 'appointments', 'id,attendance', refs, (row) => row.attendance === 'no_show'),
        reminder_failed: (organizationId, refs) => stillOpenWhere<{ id: string; status: string; reminder_status: string | null; starts_at: string }>(
            organizationId, 'appointments', 'id,status,reminder_status,starts_at', refs,
            (row) => row.status === 'confirmed' && row.reminder_status === 'failed' && Date.parse(row.starts_at) > Date.now()),
        survey_failed: (organizationId, refs) => stillOpenWhere<{ id: string; status: string }>(
            organizationId, 'patient_surveys', 'id,status', refs, (row) => row.status === 'waiting'),
        charge_send_failed: (organizationId, refs) => stillOpenWhere<{ id: string; status: string; whatsapp_notification_status: string | null }>(
            organizationId, 'monthly_billing_charges', 'id,status,whatsapp_notification_status', refs,
            (row) => row.status === 'open' && row.whatsapp_notification_status === 'needs_review'),
        survey_low_score: (organizationId, refs) => stillOpenWhere<{ id: string; alert_status: string | null }>(
            organizationId, 'patient_surveys', 'id,alert_status', refs, (row) => row.alert_status === 'open'),
        agenda_closed: (organizationId, refs) => stillOpenWhere<{ id: string; conflicts: unknown; conflicts_resolved_at: string | null }>(
            organizationId, 'agenda_blocks', 'id,conflicts,conflicts_resolved_at', refs,
            (row) => !row.conflicts_resolved_at && Array.isArray(row.conflicts) && row.conflicts.length > 0),
        waitlist_slot_open: (organizationId, refs) => stillOpenWhere<{ id: string; status: string; starts_at: string }>(
            organizationId, 'waitlist_open_slots', 'id,status,starts_at', refs,
            (row) => row.status === 'open' && Date.parse(row.starts_at) > Date.now()),
        payout_unpriced: async (organizationId, refs) => {
            const alive = new Set<string>();
            for (const ref of refs) {
                if (!/^\d{4}-\d{2}$/.test(ref)) continue;
                // A failed read keeps the alert open rather than hiding a problem.
                const total = await PayoutUnpricedService.count(organizationId, `${ref}-01`).catch(() => 1);
                if (total > 0) alive.add(ref);
            }
            return alive;
        },
        payout_send_failed: (organizationId, refs) => stillOpenWhere<{ id: string; status: string; alert_status: string | null }>(
            organizationId, 'professional_payouts', 'id,status,alert_status', refs,
            (row) => row.status === 'waiting_invoice' && (row.alert_status === 'failed' || row.alert_status === 'no_phone')),
    };

    /** A proof alert stays while no payment has answered the proof. */
    private static async proofsStillWaiting(organizationId: string, refs: string[]): Promise<Set<string>> {
        const ids = refs.filter((ref) => UUID.test(ref));
        const waiting = new Set<string>();
        try {
            for (let index = 0; index < ids.length; index += 200) {
                for (const proof of await PixProofService.awaiting(organizationId, { ids: ids.slice(index, index + 200) })) waiting.add(proof.id);
            }
        } catch {
            return new Set(refs);
        }
        return waiting;
    }

    /** Closes the open alerts whose cause is gone and returns the ones that are still true. */
    static async reconcile(organizationId: string, open: AlertRow[]): Promise<AlertRow[]> {
        const gone = new Set<string>();
        for (const kind of Object.keys(AlertService.STILL_OPEN) as AlertKind[]) {
            const refs = open.filter((alert) => alert.kind === kind).map((alert) => alert.ref);
            if (refs.length === 0) continue;
            const alive = await AlertService.STILL_OPEN[kind]!(organizationId, refs);
            const closed = refs.filter((ref) => !alive.has(ref));
            if (closed.length === 0) continue;
            await AlertService.tryResolve(organizationId, kind, closed);
            for (const ref of closed) gone.add(`${kind}:${ref}`);
        }
        // Alerts raised by a rule of the clinic: true while the rule is on and its situation still holds.
        const ruleRefs = open.filter((alert) => alert.kind === RULE_ALERT_KIND).map((alert) => alert.ref);
        if (ruleRefs.length > 0) {
            const { AlertRuleService } = await import('./AlertRuleService');
            const alive = await AlertRuleService.stillOpen(organizationId, ruleRefs).catch(() => new Set(ruleRefs));
            const closed = ruleRefs.filter((ref) => !alive.has(ref));
            if (closed.length > 0) {
                await createAdminClient().rpc('resolve_alerts', { p_org: organizationId, p_kind: RULE_ALERT_KIND, p_refs: closed });
                for (const ref of closed) gone.add(`${RULE_ALERT_KIND}:${ref}`);
            }
        }
        return open.filter((alert) => !gone.has(`${alert.kind}:${alert.ref}`));
    }

    /** Names by the clinic's agenda-alert privacy setting ("Paciente" when hidden). */
    static async patientLabels(organizationId: string, alerts: AlertRow[]): Promise<Map<string, string>> {
        const labels = new Map<string, string>();
        const leadIds = [...new Set(alerts.filter((alert) => alert.lead_id && alertShowsPatient(alert.kind)).map((alert) => alert.lead_id as string))];
        if (leadIds.length === 0) return labels;
        const supabase = createAdminClient();
        const [settings, leads] = await Promise.all([
            supabase.from('app_settings').select('value').eq('key', AGENDA_ALERT_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle(),
            supabase.from('leads').select('id,contact_name').eq('organization_id', organizationId).in('id', leadIds),
        ]);
        const mode = sanitizeAgendaAlertSettings(settings.error || !settings.data ? null : (settings.data as { value: unknown }).value).patientName;
        for (const lead of (leads.data || []) as { id: string; contact_name: string | null }[]) labels.set(lead.id, patientLabel(lead.contact_name, mode));
        return labels;
    }

    /** What the person sees in the bell: their alerts, urgent and oldest first, and how many are new. */
    static async mine(organizationId: string, userId: string, role: string | null): Promise<MyAlerts> {
        const supabase = createAdminClient();
        await supabase.rpc('escalate_due_alerts', { p_org: organizationId });
        // Someone opening the system also moves the alerts that escalated since the last check to the phones.
        queueAlertDispatch(organizationId);
        // ...and looks at the clinic's own rules, so what depends on time passing does not wait for the daily check.
        queueAlertRuleSweep(organizationId);
        const { data, error } = await supabase.from('alerts').select(ALERT_COLUMNS)
            .eq('organization_id', organizationId).is('handled_at', null)
            .order('created_at', { ascending: false }).limit(200);
        if (error) throw new Error('Não foi possível carregar os alertas.');
        const visible = ((data || []) as AlertRow[]).filter((alert) => alertVisibleTo(alert, role, userId));
        const alive = sortAlerts(await AlertService.reconcile(organizationId, visible)).slice(0, ALERT_PANEL_LIMIT);
        const labels = await AlertService.patientLabels(organizationId, alive);
        return {
            alerts: alive.map((alert) => alertView(alert, role, alert.lead_id ? labels.get(alert.lead_id) ?? null : null)),
            unseen: alive.filter((alert) => !alert.seen_at).length,
        };
    }

    static async markSeen(organizationId: string, userId: string, ids: string[]): Promise<void> {
        if (ids.length === 0) return;
        await createAdminClient().rpc('see_alerts', { p_org: organizationId, p_ids: ids, p_user: userId });
    }

    /** One person of the target profile handles it; false when it is not theirs or was already handled. */
    static async handle(organizationId: string, userId: string, role: string | null, alertId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const { data: found } = await supabase.from('alerts').select('kind,ref').eq('organization_id', organizationId).eq('id', alertId).maybeSingle();
        const { data, error } = await supabase.rpc('handle_alert', { p_org: organizationId, p_id: alertId, p_user: userId, p_role: role || '' });
        if (error) throw new Error('Não foi possível dar baixa no alerta.');
        if (data !== true) return false;
        const alert = found as { kind: string; ref: string } | null;
        if (alert) await AlertService.settleSource(organizationId, userId, alert.kind, alert.ref).catch(() => undefined);
        return true;
    }

    /**
     * Some alerts mirror a pending item of another screen (a low survey rating, a closed agenda period). When a person
     * handles the alert, that item is settled too, so Hoje and the bell never disagree.
     */
    private static async settleSource(organizationId: string, userId: string, kind: string, ref: string): Promise<void> {
        if (!UUID.test(ref)) return;
        if (kind === 'survey_low_score') {
            const { PatientSurveyService } = await import('./PatientSurveyService');
            await PatientSurveyService.handleAlert(organizationId, ref, userId, null);
        } else if (kind === 'agenda_closed') {
            const { AgendaBlockService } = await import('./AgendaBlockService');
            await AgendaBlockService.resolveConflicts(organizationId, ref, userId);
        }
    }
}
