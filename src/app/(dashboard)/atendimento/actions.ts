'use server';

import { requirePermission } from '@/lib/server-authorization';
import { InboxService } from '@/services/InboxService';
import { LeadService } from '@/services/LeadService';
import { SchedulingService } from '@/services/SchedulingService';
import { leadOwnerName, leadSourceOf } from '../../../config/lead-journey';
import { nextAppointments, type UpcomingAppointment } from '../../../config/journey-board';
import { WhatsAppService } from '@/services/WhatsAppService';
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

export async function setInboxHandler(conversationId: string, handler: InboxHandler): Promise<Result<{ assignedTo: string | null }>> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(conversationId) || (handler !== 'agent' && handler !== 'human')) return { success: false, error: 'Pedido inválido.' };
    try {
        return { success: true, data: await InboxService.setHandler(organizationId, conversationId, handler, userId) };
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
}

/** The side panel of a conversation: where the person came from, who owns them and what is booked. */
export async function getInboxLeadProfile(leadId: string): Promise<Result<InboxLeadProfile>> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
    try {
        const [lead, members, scheduling] = await Promise.all([
            LeadService.getLeadProfile(organizationId, leadId),
            LeadService.getMembers(organizationId).catch(() => []),
            SchedulingService.settings(organizationId).catch(() => null),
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
