'use server';

import { requirePermission } from '@/lib/server-authorization';
import type { Lead } from '@/types/lead';
import { InboxService } from '@/services/InboxService';
import { LeadService } from '@/services/LeadService';
import { SchedulingService } from '@/services/SchedulingService';
import { PaymentService } from '@/services/PaymentService';
import { leadInterestOptions, leadOwnerName, leadSourceOf } from '../../../config/lead-journey';
import { nextAppointments, type UpcomingAppointment } from '../../../config/journey-board';
import { WhatsAppService } from '@/services/WhatsAppService';
import { ServiceFlowService } from '@/services/ServiceFlowService';
import { ReceptionAiService } from '@/services/ReceptionAiService';
import { TranscriptionService } from '@/services/TranscriptionService';
import { serviceFlowSummary, type ServiceFlowSummary } from '../../../config/service-flow-runtime';
import { SettingsService } from '@/services/SettingsService';
import { quickRepliesFrom, type QuickReply } from '../../../config/quick-replies';
import { cleanOutgoingText } from '../../../config/whatsapp';
import { cleanInboxNote, isInboxStatus, type InboxConversation, type InboxHandler, type InboxMessage } from '../../../config/service-inbox';

/**
 * Service inbox server actions. Everything requires `leads:edit` (the people
 * who serve leads) and stays inside the caller's organization.
 */

type Result<T = undefined> = { success: true; data?: T } | { success: false; error: string };

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

export async function getInboxConversations(): Promise<{ conversations: InboxConversation[]; userId: string; userName: string | null; slaMinutes: number; serverNow: string }> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const [conversations, userName, sla] = await Promise.all([
        InboxService.listConversations(organizationId),
        InboxService.memberName(organizationId, userId),
        InboxService.slaSettings(organizationId),
    ]);
    return { conversations, userId, userName, slaMinutes: sla.responseMinutes, serverNow: new Date().toISOString() };
}

export async function getInboxMessages(conversationId: string): Promise<Result<InboxMessage[]>> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    try {
        return { success: true, data: await InboxService.getMessages(organizationId, conversationId) };
    } catch {
        return { success: false, error: 'Não foi possível carregar as mensagens.' };
    }
}

/** "Atribuir a mim" (assign = true) or release the conversation. */
export async function assignInboxConversation(conversationId: string, assignToMe: boolean): Promise<Result> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    try {
        await InboxService.assign(organizationId, conversationId, assignToMe ? userId : null);
        return { success: true };
    } catch {
        return { success: false, error: 'Não foi possível atualizar o responsável.' };
    }
}

export async function setInboxHandler(conversationId: string, handler: InboxHandler): Promise<Result<{ assignedTo: string | null; agent: 'replied' | 'handed_over' | 'skipped' }>> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId) || (handler !== 'agent' && handler !== 'human')) return { success: false, error: 'Pedido inválido.' };
    try {
        const result = await InboxService.setHandler(organizationId, conversationId, handler, userId);
        // Back with the assistant: it answers what the contact left unanswered.
        const agent = handler === 'agent' ? await WhatsAppService.answerPending(organizationId, conversationId).catch(() => 'skipped' as const) : 'skipped';
        return { success: true, data: { ...result, agent } };
    } catch {
        return { success: false, error: 'Não foi possível passar a conversa.' };
    }
}

export async function setInboxStatus(conversationId: string, status: string): Promise<Result> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId) || !isInboxStatus(status)) return { success: false, error: 'Situação inválida.' };
    try {
        await InboxService.setStatus(organizationId, conversationId, status);
        return { success: true };
    } catch {
        return { success: false, error: 'Não foi possível atualizar a conversa.' };
    }
}

export async function addInboxNote(conversationId: string, note: string): Promise<Result<{ id: string; createdAt: string }>> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const content = cleanInboxNote(note);
    if (!isId(conversationId) || !content) return { success: false, error: 'Escreva a nota (até 2000 caracteres).' };
    try {
        return { success: true, data: await InboxService.addNote(organizationId, conversationId, userId, content) };
    } catch {
        return { success: false, error: 'Não foi possível salvar a nota.' };
    }
}

/** Reply to the contact on WhatsApp (team member). */
export async function sendInboxReply(conversationId: string, text: string): Promise<Result<{ id: string; createdAt: string }>> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const content = cleanOutgoingText(text);
    if (!isId(conversationId) || !content) return { success: false, error: 'Escreva a mensagem.' };
    try {
        const result = await WhatsAppService.sendTeamReply(organizationId, conversationId, userId, content);
        return result.ok ? { success: true, data: { id: result.id, createdAt: result.createdAt } } : { success: false, error: result.message };
    } catch {
        return { success: false, error: 'Não foi possível enviar a mensagem.' };
    }
}

/**
 * After 24 hours without a message from the contact: sends the approved
 * template (Configurações → Canais, Primeira mensagem) and the team takes the
 * conversation.
 */
export async function resumeInboxConversation(conversationId: string): Promise<Result<{ id: string; createdAt: string; text: string }>> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    try {
        const result = await WhatsAppService.resumeConversation(organizationId, conversationId, userId);
        return result.ok ? { success: true, data: { id: result.id, createdAt: result.createdAt, text: result.text } } : { success: false, error: result.message };
    } catch {
        return { success: false, error: 'Não foi possível retomar a conversa.' };
    }
}

/**
 * Simulator only: write as the contact in a simulated conversation, so the
 * team can test the assistant end to end. Real conversations refuse it.
 */
export async function simulateContactMessage(conversationId: string, text: string): Promise<Result<{ agent: 'replied' | 'handed_over' | 'skipped' }>> {
    const { organizationId } = await requirePermission('leads:edit');
    const content = cleanOutgoingText(text);
    if (!isId(conversationId) || !content) return { success: false, error: 'Escreva a mensagem do contato.' };
    try {
        const conversation = await InboxService.simulatedRecipient(organizationId, conversationId);
        if (!conversation) return { success: false, error: 'Só conversas simuladas aceitam mensagens do contato por aqui.' };
        const result = await WhatsAppService.receive(organizationId, {
            waId: conversation.waId, name: conversation.name, messageId: `sim.in.${Date.now()}.${Math.floor(Math.random() * 10000)}`,
            timestamp: new Date().toISOString(), text: content, referral: null,
        }, { simulated: true });
        const agent = result.handledBy === 'agent' ? await WhatsAppService.agentReply(organizationId, result.conversationId) : 'skipped';
        return { success: true, data: { agent } };
    } catch {
        return { success: false, error: 'Não foi possível simular a mensagem.' };
    }
}

export interface InboxLeadProfile {
    source: string | null;
    campaign: string | null;
    unit: string | null;
    interest: string | null;
    ownerName: string | null;
    nextAppointment: UpcomingAppointment | null;
    timeZone: string;
    /** Choices for editing in the panel: services and units of the organization. */
    interestOptions: string[];
    unitOptions: string[];
    /** Forma de pagamento of the patient and the clinic's options (Configurações → Agenda → Pagamento). */
    paymentMethod: string | null;
    paymentOptions: string[];
    paymentPoliciesActive: boolean | null;
}

/** The side panel of a conversation: where the person came from, who owns them and what is booked. */
export async function getInboxLeadProfile(leadId: string): Promise<Result<InboxLeadProfile>> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
    try {
        const [lead, members, scheduling, agent, payment, paymentMethod, policyNames] = await Promise.all([
            LeadService.getLeadProfile(organizationId, leadId),
            LeadService.getMembers(organizationId).catch(() => []),
            SchedulingService.settings(organizationId).catch(() => null),
            SettingsService.getServiceAgentSettings(organizationId).catch(() => null),
            PaymentService.settings(organizationId).catch(() => null),
            PaymentService.leadMethod(organizationId, leadId).catch(() => undefined),
            PaymentService.policyNames(organizationId).catch(() => undefined),
        ]);
        if (!lead) return { success: false, error: 'Ficha não encontrada.' };
        const appointments = scheduling && scheduling.provider !== 'none'
            ? await SchedulingService.forLead(organizationId, leadId).catch(() => []) : [];
        const next = nextAppointments(appointments.map((item) => ({ ...item, leadId })), Date.now());
        return {
            success: true,
            data: {
                source: leadSourceOf(lead) || null,
                campaign: lead.utm_campaign?.trim() || null,
                unit: lead.unit?.trim() || null,
                interest: lead.interest?.trim() || null,
                ownerName: leadOwnerName(lead, members),
                nextAppointment: next[leadId] ?? null,
                timeZone: scheduling?.timeZone || 'America/Sao_Paulo',
                interestOptions: leadInterestOptions(scheduling?.services ?? [], agent?.services ?? []),
                unitOptions: leadInterestOptions(agent?.units ?? []),
                paymentMethod: paymentMethod ?? null,
                paymentOptions: policyNames === undefined ? [] : policyNames ?? payment?.methods ?? [],
                paymentPoliciesActive: policyNames === undefined || paymentMethod === undefined ? null : policyNames !== null,
            },
        };
    } catch {
        return { success: false, error: 'Não foi possível carregar a ficha.' };
    }
}

/**
 * Ready answers for the composer, built from the assistant's configuration
 * (Configurações → Assistente), so the team and the assistant answer alike.
 */
export async function getQuickReplies(): Promise<QuickReply[]> {
    const { organizationId } = await requirePermission('leads:edit');
    const settings = await SettingsService.getServiceAgentSettings(organizationId).catch(() => null);
    return settings ? quickRepliesFrom(settings) : [];
}

/** The side panel edits the lead's interest, unit and payment method without opening the lead sheet. */
export async function updateInboxLeadDetails(leadId: string, details: { interest?: string | null; unit?: string | null; payment_method?: string | null }): Promise<Result> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
    const clean = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 120) : '') || null;
    const has = (key: string) => Boolean(details) && Object.prototype.hasOwnProperty.call(details, key);
    const updates: { interest?: string | null; unit?: string | null } = {};
    if (has('interest')) updates.interest = clean(details.interest);
    if (has('unit')) updates.unit = clean(details.unit);
    if (!Object.keys(updates).length && !has('payment_method')) return { success: false, error: 'Nada para salvar.' };
    try {
        const lead = await LeadService.getLeadProfile(organizationId, leadId);
        if (!lead) return { success: false, error: 'Ficha não encontrada.' };
        if (has('payment_method') && (await PaymentService.policyNames(organizationId)) !== null) await requirePermission('billing:confirm');
        if (Object.keys(updates).length) await LeadService.updateLead(userId, leadId, organizationId, updates as Partial<Lead>);
        if (has('payment_method') && !(await PaymentService.setLeadMethod(organizationId, leadId, details.payment_method, userId))) {
            return { success: false, error: 'Não foi possível salvar a forma de pagamento.' };
        }
        return { success: true };
    } catch {
        return { success: false, error: 'Não foi possível salvar.' };
    }
}

/** Where the conversation is in the Fluxo de atendimento, and the answers recorded so far. */
export async function getConversationFlow(conversationId: string): Promise<ServiceFlowSummary | null> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return null;
    const [settings, state] = await Promise.all([
        SettingsService.getServiceFlowsSettings(organizationId),
        ServiceFlowService.readState(organizationId, conversationId),
    ]);
    return serviceFlowSummary(settings, state);
}

/** The flow answers of the lead's latest conversation, for the record. */
export async function getLeadFlow(leadId: string): Promise<ServiceFlowSummary | null> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId)) return null;
    const [settings, state] = await Promise.all([
        SettingsService.getServiceFlowsSettings(organizationId),
        ServiceFlowService.answersForLead(organizationId, leadId),
    ]);
    return serviceFlowSummary(settings, state);
}

// ─── AI help for the reception (summary, suggestion, "Arrumar meu texto") ────
// Nothing here sends a message: the answer goes back to the screen and the
// reception decides. Only the conversation's messages go to the model.

export async function summarizeInboxConversation(conversationId: string): Promise<Result<{ text: string; crisis: boolean }>> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    const result = await ReceptionAiService.summary(organizationId, conversationId).catch(() => ({ ok: false as const, message: 'Não foi possível resumir agora.' }));
    return result.ok ? { success: true, data: { text: result.text, crisis: result.crisis } } : { success: false, error: result.message };
}

export async function suggestInboxReply(conversationId: string): Promise<Result<{ text: string }>> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    const result = await ReceptionAiService.suggestion(organizationId, conversationId).catch(() => ({ ok: false as const, message: 'Não foi possível sugerir agora.' }));
    return result.ok ? { success: true, data: { text: result.text } } : { success: false, error: result.message };
}

export async function polishInboxText(text: string): Promise<Result<{ text: string; changed: string[] }>> {
    const { organizationId } = await requirePermission('leads:edit');
    if (typeof text !== 'string') return { success: false, error: 'Texto inválido.' };
    const result = await ReceptionAiService.polish(organizationId, text).catch(() => ({ ok: false as const, message: 'Não foi possível arrumar o texto agora.' }));
    return result.ok ? { success: true, data: { text: result.text, changed: result.changed } } : { success: false, error: result.message };
}

const DICTATION_MAX_BYTES = 4 * 1024 * 1024;

/**
 * "Falar em vez de digitar": the reception's own voice becomes text in the
 * message box. The audio goes only to the organization's OpenAI key and is
 * not stored; nothing is sent until the reception presses Enviar.
 */
export async function dictateInboxText(form: FormData): Promise<{ success: true; data: { text: string } } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('leads:edit');
    const audio = form.get('audio');
    if (!(audio instanceof Blob) || audio.size === 0) return { success: false, error: 'Não recebi o áudio. Tente de novo.' };
    if (audio.size > DICTATION_MAX_BYTES) return { success: false, error: 'Áudio longo demais. Fale até 1 minuto.' };
    if (audio.type && !audio.type.startsWith('audio/')) return { success: false, error: 'Formato de áudio não aceito.' };
    const result = await TranscriptionService.transcribe(organizationId, new Uint8Array(await audio.arrayBuffer()), audio.type || null, fetch, 'message');
    if (!result.ok) {
        if (result.reason === 'limit') return { success: false, error: result.message };
        return { success: false, error: result.reason === 'failed' ? 'Não consegui entender o áudio. Tente de novo.' : 'Falar em vez de digitar precisa da chave da OpenAI em Agente de IA, Conexão.' };
    }
    return { success: true, data: { text: result.text.slice(0, 2000) } };
}
