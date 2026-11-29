'use server';

import { requirePermission } from '@/lib/server-authorization';
import { InboxService } from '@/services/InboxService';
import { cleanInboxNote, isInboxStatus, type InboxConversation, type InboxHandler, type InboxMessage } from '../../../config/service-inbox';

/**
 * Service inbox server actions. Everything requires `leads:edit` (the people
 * who serve leads) and stays inside the caller's organization.
 */

type Result<T = undefined> = { success: true; data?: T } | { success: false; error: string };

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

export async function getInboxConversations(): Promise<{ conversations: InboxConversation[]; userId: string; userName: string | null }> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const [conversations, userName] = await Promise.all([
        InboxService.listConversations(organizationId),
        InboxService.memberName(organizationId, userId),
    ]);
    return { conversations, userId, userName };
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
