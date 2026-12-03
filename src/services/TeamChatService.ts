import { createAdminClient } from '@/lib/supabase/admin';
import {
    TEAM_CHAT_LIMITS, type TeamChatChannel, type TeamChatMember, type TeamChatMessage,
} from '@/config/team-chat';

type Row = {
    id: string; author_id: string | null; content: string; created_at: string; conversation_id: string | null;
    channel_id?: string | null; recipient_id?: string | null;
};

const COLUMNS = 'id,author_id,content,created_at,conversation_id,channel_id,recipient_id';
const LEGACY_COLUMNS = 'id,author_id,content,created_at,conversation_id';

/** Postgres "undefined column/table": the channels migration is not applied yet. */
const missingSchema = (error: { code?: string } | null) => error?.code === '42703' || error?.code === '42P01' || error?.code === 'PGRST204' || error?.code === 'PGRST205';

export type TeamChatPlace = { channelId: string | null; recipientId: string | null };

/**
 * Internal team chat of an organization: a general room, named channels and
 * direct messages. The admin client bypasses RLS, so every statement is keyed
 * by the caller's organization; a direct message is only read by its author
 * or its recipient, and a referenced conversation must belong to the
 * organization. Until the channels migration runs, only the general room works.
 */
export class TeamChatService {
    static async list(organizationId: string, userId: string, after?: string | null): Promise<{ messages: TeamChatMessage[]; channelsReady: boolean }> {
        const supabase = createAdminClient();
        let query = supabase.from('team_messages').select(COLUMNS)
            .eq('organization_id', organizationId)
            .or(`recipient_id.is.null,recipient_id.eq.${userId},author_id.eq.${userId}`);
        if (after) query = query.gt('created_at', after);
        const { data, error } = await query.order('created_at', { ascending: false }).limit(TEAM_CHAT_LIMITS.page * 2);
        if (missingSchema(error)) {
            let legacy = supabase.from('team_messages').select(LEGACY_COLUMNS).eq('organization_id', organizationId);
            if (after) legacy = legacy.gt('created_at', after);
            const fallback = await legacy.order('created_at', { ascending: false }).limit(TEAM_CHAT_LIMITS.page);
            if (fallback.error) throw new Error('Não foi possível carregar o chat da equipe.');
            return { messages: await TeamChatService.decorate(organizationId, ((fallback.data || []) as Row[]).reverse()), channelsReady: false };
        }
        if (error) throw new Error('Não foi possível carregar o chat da equipe.');
        const rows = ((data || []) as Row[]).reverse();
        return { messages: await TeamChatService.decorate(organizationId, rows), channelsReady: true };
    }

    private static async decorate(organizationId: string, rows: Row[]): Promise<TeamChatMessage[]> {
        if (!rows.length) return [];
        const supabase = createAdminClient();
        const conversationIds = [...new Set(rows.map((row) => row.conversation_id).filter(Boolean))] as string[];
        const conversations = conversationIds.length
            ? await supabase.from('omnichannel_conversations').select('id,contact_name,contact_phone,status,handled_by,assigned_to').eq('organization_id', organizationId).in('id', conversationIds)
            : { data: [] };
        const conversationRows = (conversations.data || []) as {
            id: string; contact_name: string | null; contact_phone: string | null; status: string | null; handled_by: string | null; assigned_to: string | null;
        }[];
        const people = [...new Set([...rows.map((row) => row.author_id), ...conversationRows.map((row) => row.assigned_to)].filter(Boolean))] as string[];
        const profiles = people.length
            ? await supabase.from('profiles').select('id,full_name').eq('organization_id', organizationId).in('id', people)
            : { data: [] };
        const names = new Map(((profiles.data || []) as { id: string; full_name: string | null }[]).map((row) => [row.id, row.full_name || 'Membro da equipe']));
        const cards = new Map(conversationRows.map((row) => [row.id, {
            id: row.id,
            contactName: row.contact_name || row.contact_phone || 'Contato',
            status: row.status,
            handledBy: row.handled_by === 'human' ? 'human' as const : 'agent' as const,
            assignedTo: row.assigned_to,
            assignedName: row.assigned_to ? names.get(row.assigned_to) || 'Membro da equipe' : null,
        }]));
        return rows.map((row) => ({
            id: row.id,
            authorId: row.author_id,
            authorName: row.author_id ? names.get(row.author_id) || 'Membro da equipe' : (row.conversation_id ? 'Aviso do CRM' : 'Ex-membro'),
            content: row.content,
            createdAt: row.created_at,
            conversation: row.conversation_id ? cards.get(row.conversation_id) ?? null : null,
            channelId: row.channel_id ?? null,
            recipientId: row.recipient_id ?? null,
        }));
    }

    static async post(organizationId: string, userId: string, content: string, conversationId: string | null, place: TeamChatPlace = { channelId: null, recipientId: null }): Promise<TeamChatMessage> {
        const supabase = createAdminClient();
        if (conversationId) {
            const { data } = await supabase.from('omnichannel_conversations').select('id')
                .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
            if (!data) throw new Error('Conversa não encontrada.');
        }
        if (place.channelId) {
            const { data } = await supabase.from('team_channels').select('id')
                .eq('id', place.channelId).eq('organization_id', organizationId).is('archived_at', null).maybeSingle();
            if (!data) throw new Error('Canal não encontrado.');
        }
        if (place.recipientId) {
            if (place.recipientId === userId) throw new Error('Escolha outra pessoa da equipe.');
            const { data } = await supabase.from('profiles').select('id')
                .eq('id', place.recipientId).eq('organization_id', organizationId).eq('status', 'active').maybeSingle();
            if (!data) throw new Error('Pessoa não encontrada na equipe.');
        }
        // The general room writes only the original columns, so it keeps working before the channels migration.
        const general = !place.channelId && !place.recipientId;
        const { data, error } = await supabase.from('team_messages').insert([{
            organization_id: organizationId, author_id: userId, content, conversation_id: conversationId,
            ...(place.channelId ? { channel_id: place.channelId } : {}),
            ...(place.recipientId ? { recipient_id: place.recipientId } : {}),
        }]).select(general ? LEGACY_COLUMNS : COLUMNS).single();
        if (error || !data) throw new Error(missingSchema(error) ? 'Canais e mensagens diretas ainda não estão ativos no banco.' : 'Não foi possível enviar a mensagem.');
        return (await TeamChatService.decorate(organizationId, [data as unknown as Row]))[0];
    }

    static async channels(organizationId: string): Promise<TeamChatChannel[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('team_channels').select('id,name,description')
            .eq('organization_id', organizationId).is('archived_at', null).order('name').limit(TEAM_CHAT_LIMITS.channels);
        if (error) return [];
        return (data || []) as TeamChatChannel[];
    }

    static async createChannel(organizationId: string, userId: string, name: string, description: string | null): Promise<TeamChatChannel> {
        const supabase = createAdminClient();
        const { count } = await supabase.from('team_channels').select('id', { count: 'exact', head: true })
            .eq('organization_id', organizationId).is('archived_at', null);
        if ((count ?? 0) >= TEAM_CHAT_LIMITS.channels) throw new Error(`A equipe já tem ${TEAM_CHAT_LIMITS.channels} canais.`);
        const { data, error } = await supabase.from('team_channels').insert([{
            organization_id: organizationId, name, description, created_by: userId,
        }]).select('id,name,description').single();
        if (error?.code === '23505') throw new Error('Já existe um canal com esse nome.');
        if (missingSchema(error)) throw new Error('Canais ainda não estão ativos no banco.');
        if (error || !data) throw new Error('Não foi possível criar o canal.');
        return data as TeamChatChannel;
    }

    /** Active members, for direct messages, @mentions and transfers. */
    static async members(organizationId: string): Promise<TeamChatMember[]> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('profiles').select('id,full_name')
            .eq('organization_id', organizationId).eq('status', 'active').order('full_name').limit(500);
        return ((data || []) as { id: string; full_name: string | null }[])
            .map((row) => ({ id: row.id, name: row.full_name || 'Membro da equipe' }));
    }
}
