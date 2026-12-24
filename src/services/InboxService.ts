import { createAdminClient } from '@/lib/supabase/admin';
import {
    INBOX_SLA_SETTINGS_KEY, normalizeInboxChannel, normalizeInboxStatus, sanitizeInboxSla, waitingSinceFrom,
    type InboxConversation, type InboxHandler, type InboxSlaSettings, type InboxMessage, type InboxSenderType, type InboxStatus,
} from '@/config/service-inbox';

const CONVERSATION_COLUMNS =
    'id,channel,status,handled_by,queue,assigned_to,contact_name,contact_phone,unread_count,last_message_at,lead_id,last_inbound_at,is_simulated';

type ConversationRow = {
    id: string; channel: string; status: string | null; handled_by: string | null; queue: string | null;
    assigned_to: string | null; contact_name: string | null; contact_phone: string | null;
    unread_count: number | null; last_message_at: string | null; lead_id: string | null;
    last_inbound_at: string | null; is_simulated: boolean | null;
};

/**
 * Service inbox over omnichannel_conversations / omnichannel_messages. The
 * admin client bypasses RLS, so every query filters by the caller's
 * organization and every write first proves the conversation belongs to it.
 */
export class InboxService {
    static async listConversations(organizationId: string): Promise<InboxConversation[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('omnichannel_conversations')
            .select(CONVERSATION_COLUMNS)
            .eq('organization_id', organizationId)
            .order('last_message_at', { ascending: false, nullsFirst: false })
            .limit(200);
        if (error) throw new Error('Não foi possível carregar as conversas.');
        const rows = (data || []) as ConversationRow[];
        if (rows.length === 0) return [];

        const leadIds = Array.from(new Set(rows.map((row) => row.lead_id).filter(Boolean))) as string[];
        const ownerIds = Array.from(new Set(rows.map((row) => row.assigned_to).filter(Boolean))) as string[];
        const [leads, owners, previews] = await Promise.all([
            leadIds.length
                ? supabase.from('leads').select('id,contact_name,company,status').eq('organization_id', organizationId).in('id', leadIds)
                : Promise.resolve({ data: [], error: null }),
            ownerIds.length
                ? supabase.from('profiles').select('id,full_name').eq('organization_id', organizationId).in('id', ownerIds)
                : Promise.resolve({ data: [], error: null }),
            supabase.from('omnichannel_messages').select('conversation_id,content,created_at,sender_type')
                .eq('organization_id', organizationId)
                .in('conversation_id', rows.map((row) => row.id))
                .neq('sender_type', 'note')
                .order('created_at', { ascending: false })
                .limit(1000),
        ]);
        const leadMap = new Map((leads.data || []).map((lead: { id: string; contact_name: string | null; company: string | null; status: string }) =>
            [lead.id, { id: lead.id, name: lead.contact_name || lead.company || 'Lead', status: lead.status }]));
        const ownerMap = new Map((owners.data || []).map((owner: { id: string; full_name: string | null }) => [owner.id, owner.full_name]));
        const previewMap = new Map<string, string>();
        const recentMap = new Map<string, { senderType: string; createdAt: string }[]>();
        for (const message of (previews.data || []) as { conversation_id: string; content: string | null; created_at: string; sender_type: string }[]) {
            if (!previewMap.has(message.conversation_id)) previewMap.set(message.conversation_id, message.content || '');
            const recent = recentMap.get(message.conversation_id) || [];
            recent.push({ senderType: message.sender_type, createdAt: message.created_at });
            recentMap.set(message.conversation_id, recent);
        }

        return rows.map((row) => {
            const lead = row.lead_id ? leadMap.get(row.lead_id) || null : null;
            const handledBy = row.handled_by === 'human' ? 'human' as const : 'agent' as const;
            const status = normalizeInboxStatus(row.status);
            return {
                id: row.id,
                channel: normalizeInboxChannel(row.channel),
                status,
                handledBy,
                queue: row.queue,
                assignedTo: row.assigned_to,
                assignedName: row.assigned_to ? ownerMap.get(row.assigned_to) || null : null,
                contactName: row.contact_name || lead?.name || row.contact_phone || 'Contato sem nome',
                contactPhone: row.contact_phone,
                unreadCount: Math.max(0, row.unread_count || 0),
                lastMessageAt: row.last_message_at,
                lastMessage: previewMap.get(row.id) ?? null,
                lead,
                lastInboundAt: row.last_inbound_at,
                isSimulated: Boolean(row.is_simulated),
                waitingSince: waitingSinceFrom(recentMap.get(row.id) || [], { handledBy, status }),
            };
        });
    }

    static async memberName(organizationId: string, userId: string): Promise<string | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('profiles').select('full_name')
            .eq('id', userId).eq('organization_id', organizationId).maybeSingle();
        return (data as { full_name: string | null } | null)?.full_name ?? null;
    }

    private static async assertConversation(organizationId: string, conversationId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('omnichannel_conversations')
            .select('id,assigned_to,handled_by')
            .eq('id', conversationId)
            .eq('organization_id', organizationId)
            .maybeSingle();
        if (error || !data) throw new Error('Conversa não encontrada.');
        return data as { id: string; assigned_to: string | null; handled_by: string | null };
    }

    /** Messages of one conversation, oldest first; opening it clears the unread count. */
    static async getMessages(organizationId: string, conversationId: string): Promise<InboxMessage[]> {
        await InboxService.assertConversation(organizationId, conversationId);
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('omnichannel_messages')
            .select('id,sender_type,sender_id,content,created_at,metadata')
            .eq('organization_id', organizationId)
            .eq('conversation_id', conversationId)
            .order('created_at', { ascending: true })
            .limit(500);
        if (error) throw new Error('Não foi possível carregar as mensagens.');
        const rows = (data || []) as { id: string; sender_type: string | null; sender_id: string | null; content: string | null; created_at: string; metadata: { status?: unknown; attachment?: { mimeType?: unknown } } | null }[];
        const senderIds = Array.from(new Set(rows.map((row) => row.sender_id).filter(Boolean))) as string[];
        const senders = senderIds.length
            ? (await supabase.from('profiles').select('id,full_name').eq('organization_id', organizationId).in('id', senderIds)).data || []
            : [];
        const senderMap = new Map(senders.map((sender: { id: string; full_name: string | null }) => [sender.id, sender.full_name]));
        await supabase.from('omnichannel_conversations').update({ unread_count: 0 })
            .eq('id', conversationId).eq('organization_id', organizationId);
        return rows.map((row) => ({
            id: row.id,
            senderType: (['contact', 'agent', 'human', 'note', 'system'].includes(row.sender_type || '') ? row.sender_type : 'contact') as InboxSenderType,
            senderName: row.sender_id ? senderMap.get(row.sender_id) || null : null,
            content: row.content || '',
            createdAt: row.created_at,
            delivery: (['sent', 'delivered', 'read', 'failed'] as const).find((state) => state === row.metadata?.status) ?? null,
            attachment: typeof row.metadata?.attachment?.mimeType === 'string' ? { mimeType: row.metadata.attachment.mimeType } : null,
        }));
    }

    private static async update(organizationId: string, conversationId: string, patch: Record<string, unknown>) {
        const supabase = createAdminClient();
        const { error } = await supabase.from('omnichannel_conversations').update(patch)
            .eq('id', conversationId).eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível atualizar a conversa.');
    }

    private static async insertMessage(organizationId: string, conversationId: string, senderType: InboxSenderType, content: string, senderId: string | null) {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('omnichannel_messages').insert([{
            organization_id: organizationId, conversation_id: conversationId,
            direction: 'outbound', sender_type: senderType, sender_id: senderId, content,
        }]).select('id,created_at').single();
        if (error || !data) throw new Error('Não foi possível registrar na conversa.');
        return data as { id: string; created_at: string };
    }

    /** Assign to a member of the same organization, or clear the assignee. */
    static async assign(organizationId: string, conversationId: string, assigneeId: string | null) {
        await InboxService.assertConversation(organizationId, conversationId);
        if (assigneeId) {
            const supabase = createAdminClient();
            const { data } = await supabase.from('profiles').select('id')
                .eq('id', assigneeId).eq('organization_id', organizationId).eq('status', 'active').maybeSingle();
            if (!data) throw new Error('Responsável inválido.');
        }
        await InboxService.update(organizationId, conversationId, { assigned_to: assigneeId });
    }

    /**
     * Hand the conversation to the team (pauses the assistant; the caller
     * becomes responsible when nobody is) or back to the assistant.
     */
    static async setHandler(organizationId: string, conversationId: string, handler: InboxHandler, userId: string) {
        const current = await InboxService.assertConversation(organizationId, conversationId);
        const patch: Record<string, unknown> = { handled_by: handler };
        if (handler === 'human' && !current.assigned_to) patch.assigned_to = userId;
        await InboxService.update(organizationId, conversationId, patch);
        await InboxService.insertMessage(organizationId, conversationId, 'system',
            handler === 'human' ? 'A equipe assumiu a conversa. O assistente virtual está pausado.' : 'Conversa devolvida ao assistente virtual.', userId);
        return { assignedTo: (patch.assigned_to as string | undefined) ?? current.assigned_to };
    }

    /**
     * "Assumir" from the team chat: the caller becomes responsible and the
     * assistant is paused, in one step.
     */
    static async takeOver(organizationId: string, conversationId: string, userId: string) {
        const current = await InboxService.assertConversation(organizationId, conversationId);
        await InboxService.update(organizationId, conversationId, { assigned_to: userId, handled_by: 'human' });
        if (current.handled_by !== 'human') {
            await InboxService.insertMessage(organizationId, conversationId, 'system', 'A equipe assumiu a conversa. O assistente virtual está pausado.', userId);
        }
    }

    /**
     * "Transferir": hands the conversation to another active member of the
     * organization, who becomes responsible; the assistant stays paused.
     */
    static async transfer(organizationId: string, conversationId: string, assigneeId: string, userId: string): Promise<{ assigneeName: string }> {
        await InboxService.assertConversation(organizationId, conversationId);
        const supabase = createAdminClient();
        const { data } = await supabase.from('profiles').select('id,full_name')
            .eq('id', assigneeId).eq('organization_id', organizationId).eq('status', 'active').maybeSingle();
        if (!data) throw new Error('Responsável inválido.');
        const assigneeName = (data as { full_name: string | null }).full_name || 'outro membro da equipe';
        await InboxService.update(organizationId, conversationId, { assigned_to: assigneeId, handled_by: 'human' });
        await InboxService.insertMessage(organizationId, conversationId, 'system', `Conversa transferida para ${assigneeName}.`, userId);
        return { assigneeName };
    }

    static async setStatus(organizationId: string, conversationId: string, status: InboxStatus) {
        await InboxService.assertConversation(organizationId, conversationId);
        await InboxService.update(organizationId, conversationId, {
            status, closed_at: status === 'closed' ? new Date().toISOString() : null,
        });
    }

    /** The simulated contact behind a simulator conversation, or null for real ones. */
    static async simulatedRecipient(organizationId: string, conversationId: string): Promise<{ waId: string; name: string | null } | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_conversations').select('external_id,contact_name,is_simulated')
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        const row = data as { external_id: string | null; contact_name: string | null; is_simulated: boolean } | null;
        if (!row?.is_simulated || !row.external_id?.startsWith('sim:')) return null;
        return { waId: row.external_id.slice(4), name: row.contact_name };
    }

    /** Internal note: visible to the team only, never sent to the contact. */
    static async addNote(organizationId: string, conversationId: string, userId: string, content: string) {
        await InboxService.assertConversation(organizationId, conversationId);
        const row = await InboxService.insertMessage(organizationId, conversationId, 'note', content, userId);
        return { id: row.id, createdAt: row.created_at };
    }

    /** How long a contact may wait for the team; never throws. */
    static async slaSettings(organizationId: string): Promise<InboxSlaSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('value')
            .eq('key', INBOX_SLA_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        return sanitizeInboxSla(error || !data ? null : (data as { value: unknown }).value);
    }
}
