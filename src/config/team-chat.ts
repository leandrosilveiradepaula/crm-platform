/** Internal team chat: limits and the shape the browser receives. */

export const TEAM_CHAT_LIMITS = { content: 2000, page: 80, channels: 30, channelName: 40, channelDescription: 140 } as const;

/** A service conversation a message points to, with what the card needs to offer Assumir/Transferir. */
export interface TeamChatConversation {
    id: string;
    contactName: string;
    status?: string | null;
    handledBy?: 'agent' | 'human' | null;
    assignedTo?: string | null;
    assignedName?: string | null;
}

export interface TeamChatMessage {
    id: string;
    authorId: string | null;
    authorName: string;
    content: string;
    createdAt: string;
    conversation: TeamChatConversation | null;
    /** Channel of the message; null with recipientId null means the general room. */
    channelId?: string | null;
    /** Direct message: only the author and this member see it. */
    recipientId?: string | null;
}

export interface TeamChatChannel { id: string; name: string; description: string | null }
export interface TeamChatMember { id: string; name: string }

/**
 * Where a message goes, as a short key the browser keeps:
 * 'geral', 'c:<channel id>' or 'd:<member id>'.
 */
export type TeamChatRoom = 'geral' | `c:${string}` | `d:${string}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseTeamChatRoom(value: unknown): { kind: 'general' } | { kind: 'channel'; id: string } | { kind: 'direct'; memberId: string } | null {
    if (value === undefined || value === null || value === 'geral') return { kind: 'general' };
    if (typeof value !== 'string') return null;
    const id = value.slice(2);
    if (value.startsWith('c:') && UUID.test(id)) return { kind: 'channel', id };
    if (value.startsWith('d:') && UUID.test(id)) return { kind: 'direct', memberId: id };
    return null;
}

/** The room a message belongs to, seen by `userId` (a direct message is filed under the other person). */
export function teamChatRoomOf(message: Pick<TeamChatMessage, 'authorId' | 'channelId' | 'recipientId'>, userId: string): TeamChatRoom {
    if (message.channelId) return `c:${message.channelId}`;
    if (message.recipientId) {
        const other = message.authorId === userId ? message.recipientId : message.authorId;
        return other ? `d:${other}` : 'geral';
    }
    return 'geral';
}

/** A channel name: 2 to 40 characters, no line breaks, no leading '#'. */
export function cleanChannelName(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const name = value.replace(/[\u0000-\u001f]/g, ' ').trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
    return name.length >= 2 && name.length <= TEAM_CHAT_LIMITS.channelName ? name : null;
}

export function cleanChannelDescription(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, TEAM_CHAT_LIMITS.channelDescription) : null;
}

/** Unread messages per room for `userId`, given the last time each room was seen. */
export function unreadByRoom(messages: TeamChatMessage[], userId: string, seen: Record<string, string>): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const message of messages) {
        if (message.authorId === userId) continue;
        const room = teamChatRoomOf(message, userId);
        if (message.createdAt > (seen[room] || '')) counts[room] = (counts[room] || 0) + 1;
    }
    return counts;
}

export function cleanTeamMessage(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\u0000/g, '').replace(/\r\n/g, '\n').trim();
    return text && text.length <= TEAM_CHAT_LIMITS.content ? text : null;
}

/** Splits a message into plain text and @mentions of known members, for highlighting. */
export function mentionParts(text: string, names: string[]): { text: string; mention: boolean }[] {
    const firstNames = [...new Set(names.map((name) => name.trim().split(/\s+/)[0]).filter((name) => name.length >= 2))]
        .sort((a, b) => b.length - a.length)
        .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!firstNames.length) return [{ text, mention: false }];
    const pattern = new RegExp(`(@(?:${firstNames.join('|')}|equipe|todos))(?![\\p{L}\\p{N}])`, 'giu');
    const parts: { text: string; mention: boolean }[] = [];
    let last = 0;
    for (const match of text.matchAll(pattern)) {
        if (match.index! > last) parts.push({ text: text.slice(last, match.index), mention: false });
        parts.push({ text: match[0], mention: true });
        last = match.index! + match[0].length;
    }
    if (last < text.length) parts.push({ text: text.slice(last), mention: false });
    return parts;
}

/** Whether a message calls this person (@first name, @equipe or @todos). */
export function mentionsMember(text: string, memberName: string | null): boolean {
    const first = memberName?.trim().split(/\s+/)[0];
    const lower = text.toLocaleLowerCase('pt-BR');
    if (/@(equipe|todos)(?![\p{L}\p{N}])/u.test(lower)) return true;
    return Boolean(first && first.length >= 2 && new RegExp(`@${first.toLocaleLowerCase('pt-BR').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(lower));
}
