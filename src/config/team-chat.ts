/** Internal team chat: limits and the shape the browser receives. */

export const TEAM_CHAT_LIMITS = { content: 2000, page: 80 } as const;

export interface TeamChatMessage {
    id: string;
    authorId: string | null;
    authorName: string;
    content: string;
    createdAt: string;
    conversation: { id: string; contactName: string } | null;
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
