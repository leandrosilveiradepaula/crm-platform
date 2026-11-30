'use server';

import { requirePermission } from '@/lib/server-authorization';
import { TeamChatService } from '@/services/TeamChatService';
import { cleanTeamMessage, type TeamChatMessage } from '../../../config/team-chat';

/**
 * Internal team chat. Same people as the service inbox (`leads:edit`),
 * always inside the caller's organization.
 */

type Result<T> = { success: true; data: T } | { success: false; error: string };

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
const isTime = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));

export async function getTeamChat(after?: string | null): Promise<Result<{ messages: TeamChatMessage[]; members: string[]; userId: string }>> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    try {
        const [messages, members] = await Promise.all([
            TeamChatService.list(organizationId, isTime(after) ? after : null),
            TeamChatService.memberNames(organizationId),
        ]);
        return { success: true, data: { messages, members, userId } };
    } catch {
        return { success: false, error: 'Não foi possível carregar o chat da equipe.' };
    }
}

export async function postTeamMessage(content: string, conversationId?: string | null): Promise<Result<TeamChatMessage>> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    const text = cleanTeamMessage(content);
    if (!text) return { success: false, error: 'Escreva a mensagem (até 2000 caracteres).' };
    if (conversationId && !isId(conversationId)) return { success: false, error: 'Conversa inválida.' };
    try {
        return { success: true, data: await TeamChatService.post(organizationId, userId, text, conversationId || null) };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível enviar a mensagem.' };
    }
}
