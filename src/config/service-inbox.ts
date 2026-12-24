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
    /** Since when the contact waits for the team; null when the team answered or does not hold it. */
    waitingSince: string | null;
}

export interface InboxMessage {
    id: string;
    senderType: InboxSenderType;
    senderName: string | null;
    content: string;
    createdAt: string;
    /** Delivery state of a message sent to the contact. */
    delivery?: 'sent' | 'delivered' | 'read' | 'failed' | null;
    /** A PDF or photo the contact sent; the Recepção may save it as the patient's referral (encaminhamento). */
    attachment?: { mimeType: string } | null;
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

/** Boxes grouped as the side column shows them: chats, the assistant, then closed ones. */
export const INBOX_VIEW_GROUPS: ReadonlyArray<{ label: string; views: readonly InboxView[] }> = [
    { label: 'Chats', views: ['all', 'mine', 'unassigned'] },
    { label: 'Assistente virtual', views: ['agent', 'team'] },
    { label: 'Arquivo', views: ['closed'] },
];

/** Quick filters on top of the list, inside the chosen box. */
export const INBOX_LIST_TABS = ['all', 'unread', 'waiting'] as const;
export type InboxListTab = typeof INBOX_LIST_TABS[number];
export const INBOX_LIST_TAB_LABELS: Record<InboxListTab, string> = { all: 'Todas', unread: 'Não lidas', waiting: 'Esperando' };

export function matchesInboxListTab(conversation: Pick<InboxConversation, 'unreadCount' | 'waitingSince'>, tab: InboxListTab): boolean {
    if (tab === 'unread') return conversation.unreadCount > 0;
    if (tab === 'waiting') return Boolean(conversation.waitingSince);
    return true;
}

/**
 * Reception view of the inbox: three big tabs instead of the boxes, queues and
 * list tabs. "Esperando você" is what the front desk must answer now: open
 * conversations the assistant handed over that nobody else took.
 */
export const RECEPTION_INBOX_TABS = ['waiting', 'agent', 'all'] as const;
export type ReceptionInboxTab = typeof RECEPTION_INBOX_TABS[number];
export const RECEPTION_INBOX_TAB_LABELS: Record<ReceptionInboxTab, string> = { waiting: 'Esperando você', agent: 'Com a IA', all: 'Todas' };

export function matchesReceptionTab(conversation: Pick<InboxConversation, 'status' | 'handledBy' | 'assignedTo'>, tab: ReceptionInboxTab, userId: string | null): boolean {
    if (conversation.status === 'closed') return false;
    if (tab === 'agent') return conversation.handledBy === 'agent';
    if (tab === 'waiting') return conversation.handledBy === 'human' && (!conversation.assignedTo || conversation.assignedTo === userId);
    return true;
}

/** Everyday words for the reception view (the full view keeps its labels). */
export const RECEPTION_INBOX_WORDS = {
    agent: 'IA',
    takeOver: 'Eu atendo',
    handBack: 'Devolver para a IA',
    release: 'Deixar para outra pessoa',
    askTeam: 'Pedir ajuda',
    close: 'Finalizar conversa',
    reopen: 'Reabrir',
    card: 'Ver ficha',
    schedule: 'Agendar',
    note: 'Recado para a equipe',
    noteLabel: 'Recado para a equipe (o paciente não vê)',
} as const;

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

/** Queue of conversations started by someone of the team (Fluxos → Equipe): kept out of the customer boxes. */
export const INBOX_TEAM_QUEUE = 'Equipe';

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
        if (queue ? conversation.queue !== queue : conversation.queue === INBOX_TEAM_QUEUE) return false;
        if (!term) return true;
        return conversation.contactName.toLowerCase().includes(term)
            || (conversation.lastMessage || '').toLowerCase().includes(term)
            || (digits.length >= 3 && (conversation.contactPhone || '').replace(/\D/g, '').includes(digits));
    });
}

export function countInboxViews(conversations: InboxConversation[], userId: string | null): Record<InboxView, number> {
    const counts = Object.fromEntries(INBOX_VIEWS.map((view) => [view, 0])) as Record<InboxView, number>;
    for (const conversation of conversations) {
        if (conversation.queue === INBOX_TEAM_QUEUE) continue;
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

// ── Response time (SLA) ─────────────────────────────────────────────────────

export const INBOX_SLA_SETTINGS_KEY = 'service_inbox';
export const INBOX_SLA_OPTIONS = [5, 10, 15, 30, 60, 120] as const;
export const DEFAULT_INBOX_SLA_MINUTES = 15;

export interface InboxSlaSettings { responseMinutes: number }

export function sanitizeInboxSla(input: unknown): InboxSlaSettings {
    const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const minutes = raw.responseMinutes;
    return { responseMinutes: INBOX_SLA_OPTIONS.includes(minutes as typeof INBOX_SLA_OPTIONS[number]) ? minutes as number : DEFAULT_INBOX_SLA_MINUTES };
}

/**
 * Since when the contact waits for the team, from the latest messages
 * (newest first, notes left out). The clock starts at the contact's first
 * message after the team's last reply, or later, at the handover line that
 * gave the conversation to the team. A team reply stops it.
 */
export function waitingSinceFrom(
    messages: { senderType: string; createdAt: string }[], conversation: { handledBy: InboxHandler; status: InboxStatus },
): string | null {
    if (conversation.handledBy !== 'human' || conversation.status === 'closed') return null;
    let oldestContact: string | null = null;
    let handover: string | null = null;
    for (const message of messages) {
        if (message.senderType === 'human') break;
        if (message.senderType === 'system' && !handover) {
            // Contact messages after the latest handover line start the clock themselves.
            if (oldestContact) return oldestContact;
            handover = message.createdAt;
        }
        if (message.senderType === 'contact') {
            if (handover) return handover;
            oldestContact = message.createdAt;
        }
    }
    return oldestContact;
}

/** Minutes the contact has waited and whether that passed the organization's limit. */
/** Share of the response time after which a waiting conversation shows "prazo acabando". */
export const INBOX_SLA_SOON_RATIO = 0.7;

export function inboxSlaState(conversation: { waitingSince: string | null }, now: number, limitMinutes: number): { minutes: number; late: boolean; soon: boolean } | null {
    if (!conversation.waitingSince) return null;
    const at = Date.parse(conversation.waitingSince);
    if (!Number.isFinite(at)) return null;
    const minutes = Math.max(0, Math.floor((now - at) / 60_000));
    const late = minutes >= limitMinutes;
    return { minutes, late, soon: !late && minutes >= Math.ceil(limitMinutes * INBOX_SLA_SOON_RATIO) };
}

export function formatWaiting(minutes: number): string {
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
    const days = Math.floor(hours / 24);
    return `${days} ${days === 1 ? 'dia' : 'dias'}`;
}

/** Why the assistant handed the conversation to the team: its latest hand-over line, with the time. */
export function latestHandoffNote(messages: readonly InboxMessage[] | undefined): string | null {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (message.senderType !== 'system') continue;
        if (/passou (a conversa )?para a equipe/i.test(message.content)) {
            const date = new Date(message.createdAt);
            const time = Number.isNaN(date.getTime()) ? '' : ` (${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})`;
            return message.content.trim() + time;
        }
    }
    return null;
}

/**
 * Conversations that started waiting for the reception since the last
 * refresh. The alert they raise never carries the message or the name: a
 * screen or a lock-screen notification can be seen by anyone nearby.
 */
export function newlyWaiting(previous: ReadonlySet<string>, conversations: readonly Pick<InboxConversation, 'id' | 'status' | 'handledBy' | 'assignedTo'>[], userId: string | null): string[] {
    return conversations.filter((conversation) => matchesReceptionTab(conversation, 'waiting', userId) && !previous.has(conversation.id)).map((conversation) => conversation.id);
}

export const WAITING_ALERT_TEXT = { title: 'Uma pessoa está esperando você', body: 'Abra Conversas no CRM para responder.' } as const;
