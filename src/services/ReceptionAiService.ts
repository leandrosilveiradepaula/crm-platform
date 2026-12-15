import { createAdminClient } from '@/lib/supabase/admin';
import { ServiceAgentLlmService } from './ServiceAgentLlmService';
import { SettingsService } from './SettingsService';
import { quickRepliesFrom } from '../config/quick-replies';
import { assistantFaq } from '../config/service-agent';
import { blocksExternalAiForOrganization, CLINICAL_AI_PRIVACY_BLOCK } from './ClinicalAiPolicy';
import {
    CRISIS_WARNING, POLISH_INSTRUCTIONS, RECEPTION_AI_LIMITS, SUMMARY_INSTRUCTIONS, changedFacts, cleanModelText, clinicFactsFrom,
    hasCrisisSigns, receptionTranscript, suggestionInstructions, type TranscriptMessage,
} from '../config/reception-ai';

type Answer<T> = { ok: true } & T | { ok: false; message: string };

/**
 * Summary, suggested reply and "Arrumar meu texto" for the reception. Uses
 * the organization's model (Agente IA → Conexão). Reads only the messages of
 * the conversation (never the clinical session notes) and stores nothing:
 * every answer goes back to the screen, and the reception decides.
 */
export class ReceptionAiService {
    /** The conversation's messages, only from the caller's organization. */
    private static async transcript(organizationId: string, conversationId: string): Promise<TranscriptMessage[] | null> {
        const supabase = createAdminClient();
        const { data: conversation } = await supabase.from('omnichannel_conversations').select('id')
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        if (!conversation) return null;
        const { data, error } = await supabase.from('omnichannel_messages').select('sender_type,content')
            .eq('organization_id', organizationId).eq('conversation_id', conversationId)
            .order('created_at', { ascending: false }).limit(RECEPTION_AI_LIMITS.messages);
        if (error) return null;
        return ((data || []) as { sender_type: string | null; content: string | null }[]).reverse()
            .map((row) => ({ senderType: row.sender_type || 'contact', content: row.content || '' }));
    }

    static async summary(organizationId: string, conversationId: string): Promise<Answer<{ text: string; crisis: boolean }>> {
        const messages = await ReceptionAiService.transcript(organizationId, conversationId);
        if (!messages) return { ok: false, message: 'Conversa não encontrada.' };
        const crisis = hasCrisisSigns(messages);
        const transcript = receptionTranscript(messages);
        if (!transcript) return { ok: false, message: 'Ainda não há mensagens para resumir.' };
        if (crisis) return { ok: true, text: CRISIS_WARNING, crisis: true };
        if (await blocksExternalAiForOrganization(organizationId)) return { ok: false, message: CLINICAL_AI_PRIVACY_BLOCK };
        const answer = await ServiceAgentLlmService.reply(organizationId, SUMMARY_INSTRUCTIONS, [{ role: 'user', content: `Conversa:\n${transcript}` }]);
        if (!answer.ok) return crisis ? { ok: true, text: CRISIS_WARNING, crisis } : { ok: false, message: answer.message };
        const text = cleanModelText(answer.text, RECEPTION_AI_LIMITS.summaryChars);
        return { ok: true, text: crisis ? `${CRISIS_WARNING}\n${text}` : text, crisis };
    }

    static async suggestion(organizationId: string, conversationId: string): Promise<Answer<{ text: string }>> {
        const messages = await ReceptionAiService.transcript(organizationId, conversationId);
        if (!messages) return { ok: false, message: 'Conversa não encontrada.' };
        if (hasCrisisSigns(messages)) return { ok: false, message: CRISIS_WARNING };
        if (await blocksExternalAiForOrganization(organizationId)) return { ok: false, message: CLINICAL_AI_PRIVACY_BLOCK };
        const transcript = receptionTranscript(messages);
        if (!transcript) return { ok: false, message: 'Ainda não há mensagens para responder.' };
        const settings = await SettingsService.getServiceAgentSettings(organizationId).catch(() => null);
        const facts = settings ? clinicFactsFrom(quickRepliesFrom({ ...settings, faq: assistantFaq(settings) })) : '';
        const answer = await ServiceAgentLlmService.reply(organizationId, suggestionInstructions(facts), [{ role: 'user', content: `Conversa:\n${transcript}\n\nEscreva a próxima mensagem da recepção.` }]);
        if (!answer.ok) return { ok: false, message: answer.message };
        const text = cleanModelText(answer.text, RECEPTION_AI_LIMITS.replyChars);
        return text ? { ok: true, text } : { ok: false, message: 'A IA não sugeriu nada desta vez. Tente de novo.' };
    }

    static async polish(organizationId: string, text: string): Promise<Answer<{ text: string; changed: string[] }>> {
        const original = text.replace(/\u0000/g, '').trim().slice(0, RECEPTION_AI_LIMITS.textChars);
        if (!original) return { ok: false, message: 'Escreva a mensagem primeiro.' };
        if (await blocksExternalAiForOrganization(organizationId)) return { ok: false, message: CLINICAL_AI_PRIVACY_BLOCK };
        const answer = await ServiceAgentLlmService.reply(organizationId, POLISH_INSTRUCTIONS, [{ role: 'user', content: original }]);
        if (!answer.ok) return { ok: false, message: answer.message };
        const polished = cleanModelText(answer.text, RECEPTION_AI_LIMITS.textChars);
        if (!polished) return { ok: false, message: 'A IA não devolveu o texto. Tente de novo.' };
        return { ok: true, text: polished, changed: changedFacts(original, polished) };
    }
}
