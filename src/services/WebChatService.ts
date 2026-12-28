import { createHash, randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { leadCompanyFor, resolveLeadFunnel } from '@/config/lead-funnel';
import {
    DEFAULT_WEBCHAT_SETTINGS, WEBCHAT_KEY, WEBCHAT_LIMITS, WEBCHAT_SETTINGS_KEY, sanitizeWebChatSettings, webChatMessageFrom,
    type WebChatMessage, type WebChatSettings,
} from '@/config/webchat';
import { AlertService } from './AlertService';
import { LeadService } from './LeadService';
import { SettingsService } from './SettingsService';
import { WhatsAppService } from './WhatsAppService';

const CONVERSATION = 'id,lead_id,handled_by,status,unread_count';
type ConversationRow = { id: string; lead_id: string | null; handled_by: string | null; status: string | null; unread_count: number | null };

/** The conversation id of a visitor: a hash of their token, so the token itself is never stored. */
export const webChatVisitorRef = (token: string) => `web:${createHash('sha256').update(token, 'utf8').digest('hex').slice(0, 40)}`;

export class WebChatError extends Error {
    constructor(public readonly code: 'not_found' | 'rate_limited' | 'invalid' | 'failed', message: string) { super(message); }
}

/**
 * Chat do site. Public calls arrive with the chat key (which organization)
 * and the visitor token (which conversation); every statement is keyed by
 * the organization found from the key, and a visitor reads only the
 * conversation of their own token.
 */
export class WebChatService {
    static async settings(organizationId: string): Promise<WebChatSettings> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', WEBCHAT_SETTINGS_KEY).maybeSingle();
        return sanitizeWebChatSettings((data as { value: unknown } | null)?.value ?? DEFAULT_WEBCHAT_SETTINGS);
    }

    /** Saves the settings; the key is created on first save and never chosen by the browser. */
    static async saveSettings(organizationId: string, input: unknown, options: { newKey?: boolean } = {}): Promise<WebChatSettings> {
        const current = await WebChatService.settings(organizationId);
        const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
        const key = options.newKey || !current.key ? randomBytes(12).toString('hex') : current.key;
        const value = sanitizeWebChatSettings({ ...raw, key });
        const supabase = createAdminClient();
        const { error } = await supabase.from('app_settings').upsert({
            organization_id: organizationId, key: WEBCHAT_SETTINGS_KEY, value, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) throw new Error('Não foi possível salvar o chat do site.');
        return value;
    }

    /** The organization and settings behind a public key, only while the chat is on. */
    static async byKey(key: string): Promise<{ organizationId: string; settings: WebChatSettings; organizationName: string } | null> {
        if (!WEBCHAT_KEY.test(key)) return null;
        const supabase = createAdminClient();
        const { data } = await supabase.from('app_settings').select('organization_id,value')
            .eq('key', WEBCHAT_SETTINGS_KEY).eq('value->>key', key).limit(2);
        const rows = (data || []) as { organization_id: string | null; value: unknown }[];
        if (rows.length !== 1 || !rows[0].organization_id) return null;
        const settings = sanitizeWebChatSettings(rows[0].value);
        if (!settings.enabled || settings.key !== key) return null;
        const org = await SettingsService.getOrgSettings(rows[0].organization_id).catch(() => null);
        return { organizationId: rows[0].organization_id, settings, organizationName: (org as { name?: string } | null)?.name || '' };
    }

    private static async conversation(organizationId: string, token: string): Promise<ConversationRow | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_conversations').select(CONVERSATION)
            .eq('organization_id', organizationId).eq('channel', 'webchat').eq('external_id', webChatVisitorRef(token)).maybeSingle();
        return (data as ConversationRow | null) ?? null;
    }

    /** Messages of the visitor's own conversation, after an instant when given. */
    static async messages(organizationId: string, token: string, after?: string | null): Promise<WebChatMessage[]> {
        const conversation = await WebChatService.conversation(organizationId, token);
        if (!conversation) return [];
        const supabase = createAdminClient();
        let query = supabase.from('omnichannel_messages').select('id,sender_type,content,created_at')
            .eq('organization_id', organizationId).eq('conversation_id', conversation.id).in('sender_type', ['contact', 'agent', 'human']);
        if (after) query = query.gt('created_at', after);
        const { data, error } = await query.order('created_at', { ascending: true }).limit(WEBCHAT_LIMITS.page);
        if (error) throw new WebChatError('failed', 'Não foi possível carregar a conversa.');
        return ((data || []) as { id: string; sender_type: string; content: string | null; created_at: string }[])
            .map(webChatMessageFrom).filter((item): item is WebChatMessage => Boolean(item));
    }

    /** Whether the assistant may still answer this site conversation in the current hour. */
    static async agentBudgetLeft(organizationId: string, conversationId: string, now: Date): Promise<boolean> {
        const supabase = createAdminClient();
        const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
        const [conversation, organization] = await Promise.all([
            supabase.from('omnichannel_messages').select('id', { count: 'exact', head: true })
                .eq('organization_id', organizationId).eq('conversation_id', conversationId).eq('sender_type', 'agent').gt('created_at', hourAgo),
            supabase.from('omnichannel_messages').select('id', { count: 'exact', head: true })
                .eq('organization_id', organizationId).eq('sender_type', 'agent').gt('created_at', hourAgo),
        ]);
        if (conversation.error || organization.error) return false;
        return (conversation.count ?? 0) < WEBCHAT_LIMITS.agentPerConversationHour
            && (organization.count ?? 0) < WEBCHAT_LIMITS.agentPerOrganizationHour;
    }

    /**
     * A visitor writes. The first message opens a lead in the first column
     * (origin "Site") and a conversation in Conversas; the assistant answers
     * when it holds the conversation.
     */
    static async post(organizationId: string, token: string, input: { text: string; name: string | null; phone: string | null }): Promise<{ conversationId: string }> {
        const supabase = createAdminClient();
        const now = new Date();
        const nowIso = now.toISOString();
        let conversation = await WebChatService.conversation(organizationId, token);

        if (!conversation) {
            const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
            const { count } = await supabase.from('omnichannel_conversations').select('id', { count: 'exact', head: true })
                .eq('organization_id', organizationId).eq('channel', 'webchat').gt('created_at', hourAgo);
            if ((count ?? 0) >= WEBCHAT_LIMITS.newPerHour) throw new WebChatError('rate_limited', 'Muitas conversas novas agora. Tente de novo em alguns minutos.');
            const ref = webChatVisitorRef(token);
            const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
            const name = input.name || 'Visitante do site';
            await LeadService.createIntegrationLead(organizationId, {
                contact_name: name,
                company: leadCompanyFor(funnel.contactModel, { contact_name: name, company: null }) || name,
                email: '',
                phone: input.phone || '',
                status: funnel.stages[0].key,
                source: 'Site',
                utm_source: 'site',
                utm_medium: 'webchat',
            }, ref);
            const lead = await supabase.from('leads').select('id').eq('organization_id', organizationId).eq('external_ref', ref).maybeSingle();
            const { data, error } = await supabase.from('omnichannel_conversations').insert([{
                organization_id: organizationId, channel: 'webchat', external_id: ref, lead_id: (lead.data as { id: string } | null)?.id ?? null,
                contact_name: name, contact_phone: input.phone, handled_by: 'agent', status: 'active', unread_count: 0, is_simulated: false,
                last_message_at: nowIso, last_inbound_at: nowIso,
            }]).select(CONVERSATION).single();
            conversation = error ? await WebChatService.conversation(organizationId, token) : data as ConversationRow;
            if (!conversation) throw new WebChatError('failed', 'Não foi possível abrir a conversa.');
        } else {
            const minuteAgo = new Date(now.getTime() - 60_000).toISOString();
            const { count } = await supabase.from('omnichannel_messages').select('id', { count: 'exact', head: true })
                .eq('organization_id', organizationId).eq('conversation_id', conversation.id).eq('sender_type', 'contact').gt('created_at', minuteAgo);
            if ((count ?? 0) >= WEBCHAT_LIMITS.perMinute) throw new WebChatError('rate_limited', 'Você enviou muitas mensagens seguidas. Espere um minuto.');
        }

        const message = await supabase.from('omnichannel_messages').insert([{
            organization_id: organizationId, conversation_id: conversation.id, direction: 'inbound',
            sender_type: 'contact', content: input.text, created_at: nowIso,
        }]);
        if (message.error) throw new WebChatError('failed', 'Não foi possível enviar a mensagem.');
        const reopen = conversation.status === 'closed' ? { status: 'active', closed_at: null } : {};
        const unread = Math.max(0, conversation.unread_count || 0) + 1;
        await supabase.from('omnichannel_conversations').update({ last_message_at: nowIso, last_inbound_at: nowIso, unread_count: unread, ...reopen })
            .eq('id', conversation.id).eq('organization_id', organizationId);
        await WhatsAppService.reopenOnReturn(organizationId, conversation.lead_id, conversation.id).catch(() => undefined);
        if (conversation.handled_by !== 'human') {
            // A robot on the site must not turn into thousands of paid AI answers.
            if (await WebChatService.agentBudgetLeft(organizationId, conversation.id, now)) {
                await WhatsAppService.agentReply(organizationId, conversation.id).catch(() => 'skipped' as const);
            } else {
                await WhatsAppService.handToTeam(organizationId, conversation.id,
                    'Muitas mensagens do site em pouco tempo: o assistente parou de responder e a conversa passou para a equipe.').catch(() => undefined);
            }
        } else {
            await AlertService.syncConversation(organizationId, conversation.id).catch(() => undefined);
        }
        await AlertService.checkRisk(organizationId, { id: conversation.id, leadId: conversation.lead_id }, input.text).catch(() => undefined);
        return { conversationId: conversation.id };
    }
}
