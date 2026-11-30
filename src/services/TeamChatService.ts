import { createAdminClient } from '@/lib/supabase/admin';
import { TEAM_CHAT_LIMITS, type TeamChatMessage } from '@/config/team-chat';

type Row = { id: string; author_id: string | null; content: string; created_at: string; conversation_id: string | null };

/**
 * Internal team chat of an organization. The admin client bypasses RLS, so
 * every statement is keyed by the caller's organization, and a referenced
 * conversation must belong to it.
 */
export class TeamChatService {
    static async list(organizationId: string, after?: string | null): Promise<TeamChatMessage[]> {
        const supabase = createAdminClient();
        let query = supabase.from('team_messages').select('id,author_id,content,created_at,conversation_id')
            .eq('organization_id', organizationId);
        if (after) query = query.gt('created_at', after);
        const { data, error } = await query.order('created_at', { ascending: false }).limit(TEAM_CHAT_LIMITS.page);
        if (error) throw new Error('Não foi possível carregar o chat da equipe.');
        const rows = ((data || []) as Row[]).reverse();
        return TeamChatService.decorate(organizationId, rows);
    }

    private static async decorate(organizationId: string, rows: Row[]): Promise<TeamChatMessage[]> {
        if (!rows.length) return [];
        const supabase = createAdminClient();
        const authorIds = [...new Set(rows.map((row) => row.author_id).filter(Boolean))] as string[];
        const conversationIds = [...new Set(rows.map((row) => row.conversation_id).filter(Boolean))] as string[];
        const [authors, conversations] = await Promise.all([
            authorIds.length ? supabase.from('profiles').select('id,full_name').eq('organization_id', organizationId).in('id', authorIds) : Promise.resolve({ data: [] }),
            conversationIds.length ? supabase.from('omnichannel_conversations').select('id,contact_name,contact_phone').eq('organization_id', organizationId).in('id', conversationIds) : Promise.resolve({ data: [] }),
        ]);
        const names = new Map(((authors.data || []) as { id: string; full_name: string | null }[]).map((row) => [row.id, row.full_name || 'Membro da equipe']));
        const contacts = new Map(((conversations.data || []) as { id: string; contact_name: string | null; contact_phone: string | null }[])
            .map((row) => [row.id, row.contact_name || row.contact_phone || 'Contato']));
        return rows.map((row) => ({
            id: row.id,
            authorId: row.author_id,
            authorName: row.author_id ? names.get(row.author_id) || 'Membro da equipe' : 'Ex-membro',
            content: row.content,
            createdAt: row.created_at,
            conversation: row.conversation_id && contacts.has(row.conversation_id) ? { id: row.conversation_id, contactName: contacts.get(row.conversation_id)! } : null,
        }));
    }

    static async post(organizationId: string, userId: string, content: string, conversationId: string | null): Promise<TeamChatMessage> {
        const supabase = createAdminClient();
        if (conversationId) {
            const { data } = await supabase.from('omnichannel_conversations').select('id')
                .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
            if (!data) throw new Error('Conversa não encontrada.');
        }
        const { data, error } = await supabase.from('team_messages').insert([{
            organization_id: organizationId, author_id: userId, content, conversation_id: conversationId,
        }]).select('id,author_id,content,created_at,conversation_id').single();
        if (error || !data) throw new Error('Não foi possível enviar a mensagem.');
        return (await TeamChatService.decorate(organizationId, [data as Row]))[0];
    }

    /** Names of active members, for @mentions. */
    static async memberNames(organizationId: string): Promise<string[]> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('profiles').select('full_name')
            .eq('organization_id', organizationId).eq('status', 'active').limit(500);
        return ((data || []) as { full_name: string | null }[]).map((row) => row.full_name || '').filter(Boolean);
    }
}
