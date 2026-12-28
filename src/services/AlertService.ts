import { createAdminClient } from '@/lib/supabase/admin';
import {
    ALERT_PANEL_LIMIT, CONVERSATION_ESCALATION_MINUTES, CONVERSATION_WAITING_ALERT, alertVisibleTo, alertView, sortAlerts,
    type AlertRow, type AlertView,
} from '@/config/alerts';
import { INBOX_TEAM_QUEUE, normalizeInboxStatus, waitingSinceFrom } from '@/config/service-inbox';

const ALERT_COLUMNS = 'id,kind,audience,audience_user_ids,severity,title,body,href,ref,seen_at,escalated_at,created_at';
const MESSAGES_PER_CONVERSATION = 20;

export interface MyAlerts {
    alerts: AlertView[];
    /** Alerts nobody of this person's view has looked at yet. */
    unseen: number;
}

/**
 * The alert center. Writes go through SECURITY DEFINER functions (the table is read-only to the
 * service role); every call is scoped by the organization of the session.
 */
export class AlertService {
    /** Opens (or refreshes) the alert of a conversation that waits for an answer from the team. */
    static async raiseConversationWaiting(organizationId: string, conversationId: string, leadId: string | null): Promise<void> {
        const supabase = createAdminClient();
        const escalateAt = new Date(Date.now() + CONVERSATION_ESCALATION_MINUTES * 60_000).toISOString();
        const { error } = await supabase.rpc('raise_alert', {
            p_org: organizationId, p_kind: CONVERSATION_WAITING_ALERT.kind, p_ref: conversationId,
            p_audience: CONVERSATION_WAITING_ALERT.audience, p_audience_user_ids: [], p_severity: CONVERSATION_WAITING_ALERT.severity,
            p_title: CONVERSATION_WAITING_ALERT.title, p_body: CONVERSATION_WAITING_ALERT.body,
            p_lead: leadId, p_conversation: conversationId, p_href: `/atendimento?conversa=${conversationId}`, p_escalate_at: escalateAt,
        });
        if (error) throw new Error('Não foi possível registrar o alerta.');
    }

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
        if (waiting.has(row.id)) await AlertService.raiseConversationWaiting(organizationId, row.id, row.lead_id);
        else await AlertService.resolve(organizationId, CONVERSATION_WAITING_ALERT.kind, [row.id]);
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

    /** The cause is gone: the alerts of these refs close without a person. */
    static async resolve(organizationId: string, kind: string, refs: string[]): Promise<void> {
        if (refs.length === 0) return;
        const supabase = createAdminClient();
        await supabase.rpc('resolve_alerts', { p_org: organizationId, p_kind: kind, p_refs: refs });
    }

    /** Open waiting-conversation alerts whose conversation was answered or closed since: close them. */
    private static async reconcileConversations(organizationId: string, open: AlertRow[]): Promise<Set<string>> {
        const closed = new Set<string>();
        const refs = open.filter((alert) => alert.kind === CONVERSATION_WAITING_ALERT.kind).map((alert) => alert.ref);
        if (refs.length === 0) return closed;
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_conversations').select('id,handled_by,status')
            .eq('organization_id', organizationId).in('id', refs);
        const rows = (data || []) as { id: string; handled_by: string | null; status: string | null }[];
        const waiting = await AlertService.waitingConversations(organizationId, rows);
        const gone = refs.filter((ref) => !waiting.has(ref));
        await AlertService.resolve(organizationId, CONVERSATION_WAITING_ALERT.kind, gone);
        for (const ref of gone) closed.add(ref);
        return closed;
    }

    /** What the person sees in the bell: their alerts, urgent and oldest first, and how many are new. */
    static async mine(organizationId: string, userId: string, role: string | null): Promise<MyAlerts> {
        const supabase = createAdminClient();
        await supabase.rpc('escalate_due_alerts', { p_org: organizationId });
        const { data, error } = await supabase.from('alerts').select(ALERT_COLUMNS)
            .eq('organization_id', organizationId).is('handled_at', null)
            .order('created_at', { ascending: false }).limit(200);
        if (error) throw new Error('Não foi possível carregar os alertas.');
        const open = ((data || []) as AlertRow[]).filter((alert) => alertVisibleTo(alert, role, userId));
        const closed = await AlertService.reconcileConversations(organizationId, open);
        const alive = sortAlerts(open.filter((alert) => !(alert.kind === CONVERSATION_WAITING_ALERT.kind && closed.has(alert.ref))))
            .slice(0, ALERT_PANEL_LIMIT);
        return { alerts: alive.map(alertView), unseen: alive.filter((alert) => !alert.seen_at).length };
    }

    static async markSeen(organizationId: string, userId: string, ids: string[]): Promise<void> {
        if (ids.length === 0) return;
        const supabase = createAdminClient();
        await supabase.rpc('see_alerts', { p_org: organizationId, p_ids: ids, p_user: userId });
    }

    /** One person of the target profile handles it; false when it is not theirs or was already handled. */
    static async handle(organizationId: string, userId: string, role: string | null, alertId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.rpc('handle_alert', { p_org: organizationId, p_id: alertId, p_user: userId, p_role: role || '' });
        if (error) throw new Error('Não foi possível dar baixa no alerta.');
        return data === true;
    }
}
