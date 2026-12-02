'use server';

import { requirePermission } from '@/lib/server-authorization';
import { InboxService } from '@/services/InboxService';
import { TeamChatService } from '@/services/TeamChatService';
import {
    cleanChannelDescription, cleanChannelName, cleanTeamMessage, parseTeamChatRoom,
    type TeamChatChannel, type TeamChatMember, type TeamChatMessage,
} from '../../../config/team-chat';

/**
 * Internal team chat: general room, channels, direct messages and the
 * Assumir/Transferir buttons of a conversation card. Same people as the
 * service inbox (`leads:edit`), always inside the caller's organization.
 */

type Result<T> = { success: true; data: T } | { success: false; error: string };

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
const isTime = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));

export interface TeamChatSnapshot {
    messages: TeamChatMessage[];
    members: TeamChatMember[];
    channels: TeamChatChannel[];
    userId: string;
    /** False until the channels migration runs: only the general room works. */
    channelsReady: boolean;
}

export async function getTeamChat(after?: string | null): Promise<Result<TeamChatSnapshot>> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    try {
        const [list, members, channels] = await Promise.all([
            TeamChatService.list(organizationId, userId, isTime(after) ? after : null),
            TeamChatService.members(organizationId),
            TeamChatService.channels(organizationId),
        ]);
        return { success: true, data: { messages: list.messages, members, channels, userId, channelsReady: list.channelsReady } };
    } catch {
        return { success: false, error: 'Não foi possível carregar o chat da equipe.' };
    }
}

export async function postTeamMessage(content: string, conversationId?: string | null, room?: string | null): Promise<Result<TeamChatMessage>> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    const text = cleanTeamMessage(content);
    if (!text) return { success: false, error: 'Escreva a mensagem (até 2000 caracteres).' };
    if (conversationId && !isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    const place = parseTeamChatRoom(room);
    if (!place) return { success: false, error: 'Canal inválido.' };
    try {
        return {
            success: true,
            data: await TeamChatService.post(organizationId, userId, text, conversationId || null, {
                channelId: place.kind === 'channel' ? place.id : null,
                recipientId: place.kind === 'direct' ? place.memberId : null,
            }),
        };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível enviar a mensagem.' };
    }
}

export async function createTeamChannel(name: string, description?: string | null): Promise<Result<TeamChatChannel>> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    const clean = cleanChannelName(name);
    if (!clean) return { success: false, error: 'Dê um nome de 2 a 40 caracteres ao canal.' };
    try {
        return { success: true, data: await TeamChatService.createChannel(organizationId, userId, clean, cleanChannelDescription(description)) };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível criar o canal.' };
    }
}

/** "Assumir" on a conversation card: the caller becomes responsible and the assistant pauses. */
export async function takeOverConversation(conversationId: string): Promise<Result<null>> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    try {
        await InboxService.takeOver(organizationId, conversationId, userId);
        return { success: true, data: null };
    } catch {
        return { success: false, error: 'Não foi possível assumir a conversa.' };
    }
}

/**
 * "Transferir": another member becomes responsible, and gets a direct
 * message pointing to the conversation (with an optional note).
 */
export async function transferConversation(conversationId: string, memberId: string, note?: string | null): Promise<Result<{ assigneeName: string; message: TeamChatMessage | null }>> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    if (!isId(conversationId) || !isId(memberId)) return { success: false, error: 'Pedido inválido.' };
    try {
        const { assigneeName } = await InboxService.transfer(organizationId, conversationId, memberId, userId);
        let message: TeamChatMessage | null = null;
        if (memberId !== userId) {
            const text = cleanTeamMessage(note) || 'Transferi esta conversa para você.';
            message = await TeamChatService.post(organizationId, userId, text, conversationId, { channelId: null, recipientId: memberId })
                .catch(() => TeamChatService.post(organizationId, userId, `${text} (para ${assigneeName})`, conversationId).catch(() => null));
        }
        return { success: true, data: { assigneeName, message } };
    } catch (error) {
        return { success: false, error: error instanceof Error && error.message === 'Responsável inválido.' ? 'Essa pessoa não está ativa na equipe.' : 'Não foi possível transferir a conversa.' };
    }
}
