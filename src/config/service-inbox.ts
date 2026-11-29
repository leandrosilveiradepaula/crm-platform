/**
 * Service inbox (central de atendimento): shared types, labels and the pure
 * filtering rules used by the page and the server. No provider is wired here;
 * conversations arrive from a channel integration (e.g. the official WhatsApp
 * Business Platform) once the organization connects one.
 */

export const INBOX_CHANNELS = ['whatsapp', 'instagram', 'webchat', 'email', 'linkedin', 'phone'] as const;
export type InboxChannel = typeof INBOX_CHANNELS[number];

export const INBOX_CHANNEL_LABELS: Record<InboxChannel, string> = {
    whatsapp: 'WhatsApp',
    instagram: 'Instagram',
    webchat: 'Chat do site',
    email: 'E-mail',
    linkedin: 'LinkedIn',
    phone: 'Telefone',
};

/** active: open; pending: waiting for the team; closed: finished. */
export const INBOX_STATUSES = ['active', 'pending', 'closed'] as const;
export type InboxStatus = typeof INBOX_STATUSES[number];

export const INBOX_STATUS_LABELS: Record<InboxStatus, string> = {
    active: 'Em andamento',
    pending: 'Aguardando equipe',
    closed: 'Encerrada',
};

/** Who answers the contact now. */
export type InboxHandler = 'agent' | 'human';
export const INBOX_HANDLER_LABELS: Record<InboxHandler, string> = {
    agent: 'Assistente virtual',
    human: 'Equipe',
};

export type InboxSenderType = 'contact' | 'agent' | 'human' | 'note' | 'system';

export interface InboxConversation {
    id: string;
    channel: InboxChannel;
    status: InboxStatus;
    handledBy: InboxHandler;
    queue: string | null;
    assignedTo: string | null;
    assignedName: string | null;
    contactName: string;
    contactPhone: string | null;
    unreadCount: number;
    lastMessageAt: string | null;
    lastMessage: string | null;
    lead: { id: string; name: string; status: string } | null;
    /** The contact's last message (WhatsApp's 24-hour window). */
    lastInboundAt: string | null;
    /** Created by the WhatsApp simulator: replies are never sent out. */
    isSimulated: boolean;
}

export interface InboxMessage {
    id: string;
    senderType: InboxSenderType;
    senderName: string | null;
    content: string;
    createdAt: string;
    /** Delivery state of a message sent to the contact. */
    delivery?: 'sent' | 'delivered' | 'read' | 'failed' | null;
}

export const INBOX_VIEWS = ['all', 'mine', 'unassigned', 'agent', 'team', 'closed'] as const;
export type InboxView = typeof INBOX_VIEWS[number];

export const INBOX_VIEW_LABELS: Record<InboxView, string> = {
    all: 'Todas abertas',
    mine: 'Minhas',
    unassigned: 'Sem responsável',
    agent: 'Com o assistente',
    team: 'Com a equipe',
    closed: 'Encerradas',
};

export function isInboxView(value: unknown): value is InboxView {
    return typeof value === 'string' && (INBOX_VIEWS as readonly string[]).includes(value);
}

export function isInboxStatus(value: unknown): value is InboxStatus {
    return typeof value === 'string' && (INBOX_STATUSES as readonly string[]).includes(value);
}

export function normalizeInboxStatus(value: unknown): InboxStatus {
    return isInboxStatus(value) ? value : 'active';
}

export function normalizeInboxChannel(value: unknown): InboxChannel {
    return typeof value === 'string' && (INBOX_CHANNELS as readonly string[]).includes(value) ? value as InboxChannel : 'whatsapp';
}

export function matchesInboxView(conversation: InboxConversation, view: InboxView, userId: string | null): boolean {
    if (view === 'closed') return conversation.status === 'closed';
    if (conversation.status === 'closed') return false;
    switch (view) {
        case 'mine': return Boolean(userId) && conversation.assignedTo === userId;
        case 'unassigned': return !conversation.assignedTo;
        case 'agent': return conversation.handledBy === 'agent';
        case 'team': return conversation.handledBy === 'human';
        default: return true;
    }
}

export function filterInboxConversations(
    conversations: InboxConversation[],
    { view, queue, search, userId }: { view: InboxView; queue: string | null; search: string; userId: string | null },
): InboxConversation[] {
    const term = search.trim().toLowerCase();
    const digits = term.replace(/\D/g, '');
    return conversations.filter((conversation) => {
        if (!matchesInboxView(conversation, view, userId)) return false;
        if (queue && conversation.queue !== queue) return false;
        if (!term) return true;
        return conversation.contactName.toLowerCase().includes(term)
            || (conversation.lastMessage || '').toLowerCase().includes(term)
            || (digits.length >= 3 && (conversation.contactPhone || '').replace(/\D/g, '').includes(digits));
    });
}

export function countInboxViews(conversations: InboxConversation[], userId: string | null): Record<InboxView, number> {
    const counts = Object.fromEntries(INBOX_VIEWS.map((view) => [view, 0])) as Record<InboxView, number>;
    for (const conversation of conversations) {
        for (const view of INBOX_VIEWS) if (matchesInboxView(conversation, view, userId)) counts[view] += 1;
    }
    return counts;
}

export function inboxQueues(conversations: InboxConversation[]): string[] {
    return Array.from(new Set(conversations.map((conversation) => conversation.queue).filter((queue): queue is string => Boolean(queue))))
        .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Internal notes: trimmed, 1..2000 characters. */
export function cleanInboxNote(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    return text.length > 0 && text.length <= 2000 ? text : null;
}
