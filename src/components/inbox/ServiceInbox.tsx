'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Bot, CheckCircle2, Hand, Inbox, Layers, MessageCircle, RotateCcw, Search, StickyNote, UserCheck, UserMinus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { addInboxNote, assignInboxConversation, getInboxMessages, setInboxHandler, setInboxStatus } from '@/app/(dashboard)/atendimento/actions';
import {
    INBOX_CHANNEL_LABELS, INBOX_HANDLER_LABELS, INBOX_STATUS_LABELS, INBOX_VIEWS, INBOX_VIEW_LABELS,
    countInboxViews, filterInboxConversations, inboxQueues,
    type InboxConversation, type InboxMessage, type InboxView,
} from '@/config/service-inbox';
import { leadStageLabel, type LeadFunnel } from '@/config/lead-funnel';

const VIEW_ICONS: Record<InboxView, typeof Inbox> = {
    all: Inbox, mine: UserCheck, unassigned: UserMinus, agent: Bot, team: Users, closed: CheckCircle2,
};

const initials = (value?: string | null) =>
    (value || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';

function formatListTime(iso: string | null) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return 'Ontem';
    return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

const formatMessageTime = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

interface ServiceInboxProps {
    initialConversations: InboxConversation[];
    userId: string;
    userName?: string | null;
    funnel: LeadFunnel;
}

export function ServiceInbox({ initialConversations, userId, userName, funnel }: ServiceInboxProps) {
    const [conversations, setConversations] = useState(initialConversations);
    const [view, setView] = useState<InboxView>('all');
    const [queue, setQueue] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [messages, setMessages] = useState<Record<string, InboxMessage[]>>({});
    const [loadingId, setLoadingId] = useState<string | null>(null);

    const counts = useMemo(() => countInboxViews(conversations, userId), [conversations, userId]);
    const queues = useMemo(() => inboxQueues(conversations), [conversations]);
    const visible = useMemo(() => filterInboxConversations(conversations, { view, queue, search, userId }), [conversations, view, queue, search, userId]);
    const selected = selectedId ? conversations.find((conversation) => conversation.id === selectedId) || null : null;

    const patch = (id: string, changes: Partial<InboxConversation>) =>
        setConversations((current) => current.map((conversation) => (conversation.id === id ? { ...conversation, ...changes } : conversation)));

    const openConversation = async (conversation: InboxConversation) => {
        setSelectedId(conversation.id);
        if (conversation.unreadCount) patch(conversation.id, { unreadCount: 0 });
        if (messages[conversation.id]) return;
        setLoadingId(conversation.id);
        const result = await getInboxMessages(conversation.id);
        setLoadingId(null);
        if (result.success) setMessages((current) => ({ ...current, [conversation.id]: result.data || [] }));
        else toast.error(result.error);
    };

    const appendMessage = (conversationId: string, message: InboxMessage) =>
        setMessages((current) => ({ ...current, [conversationId]: [...(current[conversationId] || []), message] }));

    /** Optimistic change with rollback when the server refuses it. */
    const run = async (conversation: InboxConversation, changes: Partial<InboxConversation>, action: () => Promise<{ success: boolean; error?: string }>, done: string) => {
        const previous: Partial<InboxConversation> = Object.fromEntries(Object.keys(changes).map((key) => [key, conversation[key as keyof InboxConversation]]));
        patch(conversation.id, changes);
        const result = await action();
        if (result.success) toast.success(done);
        else { patch(conversation.id, previous); toast.error(result.error || 'Não foi possível atualizar a conversa.'); }
        return result.success;
    };

    const assignToMe = (conversation: InboxConversation, mine: boolean) =>
        run(conversation, { assignedTo: mine ? userId : null, assignedName: mine ? userName || 'Você' : null },
            () => assignInboxConversation(conversation.id, mine), mine ? 'Conversa atribuída a você.' : 'Conversa sem responsável.');

    const handOver = async (conversation: InboxConversation, handler: 'agent' | 'human') => {
        const takesOwnership = handler === 'human' && !conversation.assignedTo;
        const ok = await run(conversation,
            { handledBy: handler, ...(takesOwnership ? { assignedTo: userId, assignedName: userName || 'Você' } : {}) },
            () => setInboxHandler(conversation.id, handler),
            handler === 'human' ? 'Você assumiu a conversa. O assistente está pausado.' : 'Conversa devolvida ao assistente.');
        if (ok && messages[conversation.id]) {
            appendMessage(conversation.id, {
                id: `local-${Date.now()}`, senderType: 'system', senderName: null, createdAt: new Date().toISOString(),
                content: handler === 'human' ? 'A equipe assumiu a conversa. O assistente virtual está pausado.' : 'Conversa devolvida ao assistente virtual.',
            });
        }
    };

    const changeStatus = (conversation: InboxConversation, status: 'active' | 'closed') =>
        run(conversation, { status }, () => setInboxStatus(conversation.id, status), status === 'closed' ? 'Conversa encerrada.' : 'Conversa reaberta.');

    const saveNote = async (conversation: InboxConversation, text: string) => {
        const result = await addInboxNote(conversation.id, text);
        if (!result.success) { toast.error(result.error); return false; }
        appendMessage(conversation.id, {
            id: result.data?.id || `local-${Date.now()}`, senderType: 'note', senderName: userName || 'Você',
            content: text.trim(), createdAt: result.data?.createdAt || new Date().toISOString(),
        });
        toast.success('Nota interna salva.');
        return true;
    };

    if (conversations.length === 0) {
        return (
            <section data-qa-region="service-inbox" aria-label="Central de atendimento" className="flex min-h-[var(--ds-inbox-min-height)] flex-col items-center justify-center gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
                <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><MessageCircle aria-hidden="true" className="h-6 w-6" /></span>
                <h2 className="ds-type-section-title font-semibold text-foreground">Nenhuma conversa ainda</h2>
                <p className="max-w-xl ds-type-body text-muted-foreground">
                    As conversas chegam aqui quando o WhatsApp oficial da organização estiver conectado. O assistente virtual responde primeiro e a equipe assume quando precisar.
                </p>
            </section>
        );
    }

    return (
        <section
            data-qa-region="service-inbox"
            aria-label="Central de atendimento"
            className="grid min-h-[var(--ds-inbox-min-height)] grid-cols-1 overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)] lg:h-[var(--ds-inbox-height)] lg:grid-cols-[var(--ds-inbox-filters-width)_var(--ds-inbox-list-width)_minmax(0,1fr)]"
        >
            {/* Column 1: inboxes and queues (desktop) */}
            <nav aria-label="Caixas de conversa" className="hidden min-h-0 flex-col gap-4 overflow-y-auto border-r border-border bg-muted/40 p-3 lg:flex">
                <div>
                    <p className="px-2 pb-1 ds-type-label font-semibold text-muted-foreground">Caixas</p>
                    <ul className="space-y-0.5">
                        {INBOX_VIEWS.map((item) => {
                            const Icon = VIEW_ICONS[item];
                            const active = view === item;
                            return (
                                <li key={item}>
                                    <button
                                        type="button"
                                        aria-current={active ? 'true' : undefined}
                                        onClick={() => setView(item)}
                                        className={`focus-ring flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left ds-type-body ${active ? 'bg-card font-semibold text-foreground shadow-[var(--shadow-card)]' : 'text-muted-foreground hover:bg-card/60 hover:text-foreground'}`}
                                    >
                                        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                                        <span className="min-w-0 flex-1 truncate">{INBOX_VIEW_LABELS[item]}</span>
                                        <span className="ds-type-label text-muted-foreground">{counts[item]}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </div>
                {queues.length > 0 && (
                    <div>
                        <p className="px-2 pb-1 ds-type-label font-semibold text-muted-foreground">Filas</p>
                        <ul className="space-y-0.5">
                            {[null, ...queues].map((item) => {
                                const active = queue === item;
                                return (
                                    <li key={item ?? 'all-queues'}>
                                        <button
                                            type="button"
                                            aria-current={active ? 'true' : undefined}
                                            onClick={() => setQueue(item)}
                                            className={`focus-ring flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left ds-type-body ${active ? 'bg-card font-semibold text-foreground shadow-[var(--shadow-card)]' : 'text-muted-foreground hover:bg-card/60 hover:text-foreground'}`}
                                        >
                                            <Layers aria-hidden="true" className="h-4 w-4 shrink-0" />
                                            <span className="min-w-0 flex-1 truncate">{item ?? 'Todas as filas'}</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                )}
            </nav>

            {/* Column 2: conversation list */}
            <div className={`min-h-0 flex-col border-r border-border ${selected ? 'hidden lg:flex' : 'flex'}`}>
                <div className="space-y-2 border-b border-border p-3">
                    <div className="grid grid-cols-2 gap-2 lg:hidden">
                        <ThemeSelect aria-label="Caixa de conversas" value={view} onChange={(event) => setView(event.target.value as InboxView)} className="h-10 min-w-0">
                            {INBOX_VIEWS.map((item) => <option key={item} value={item}>{`${INBOX_VIEW_LABELS[item]} (${counts[item]})`}</option>)}
                        </ThemeSelect>
                        <ThemeSelect aria-label="Fila" value={queue ?? ''} onChange={(event) => setQueue(event.target.value || null)} className="h-10 min-w-0">
                            <option value="">Todas as filas</option>
                            {queues.map((item) => <option key={item} value={item}>{item}</option>)}
                        </ThemeSelect>
                    </div>
                    <div className="relative">
                        <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <ThemeInput aria-label="Buscar conversas" placeholder="Buscar por nome, telefone ou mensagem" value={search} onChange={(event) => setSearch(event.target.value)} className="h-10 w-full pl-9" />
                    </div>
                </div>
                <ul aria-label={`${INBOX_VIEW_LABELS[view]}: ${visible.length} conversas`} className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
                    {visible.map((conversation) => (
                        <li key={conversation.id}>
                            <ConversationRow conversation={conversation} active={conversation.id === selectedId} onOpen={openConversation} />
                        </li>
                    ))}
                    {visible.length === 0 && <li className="px-4 py-10 text-center ds-type-label text-muted-foreground">Nenhuma conversa nesta caixa.</li>}
                </ul>
            </div>

            {/* Column 3: open conversation */}
            <div className={`min-h-0 flex-col ${selected ? 'flex' : 'hidden lg:flex'}`}>
                {selected ? (
                    <ConversationPane
                        key={selected.id}
                        conversation={selected}
                        messages={messages[selected.id]}
                        loading={loadingId === selected.id}
                        userId={userId}
                        funnel={funnel}
                        onBack={() => setSelectedId(null)}
                        onAssign={assignToMe}
                        onHandOver={handOver}
                        onStatus={changeStatus}
                        onNote={saveNote}
                    />
                ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                        <MessageCircle aria-hidden="true" className="h-8 w-8 text-muted-foreground" />
                        <p className="ds-type-body font-semibold text-foreground">Escolha uma conversa</p>
                        <p className="max-w-sm ds-type-label text-muted-foreground">Veja o histórico, assuma do assistente virtual quando precisar e registre notas para a equipe.</p>
                    </div>
                )}
            </div>
        </section>
    );
}

function ConversationRow({ conversation, active, onOpen }: { conversation: InboxConversation; active: boolean; onOpen: (conversation: InboxConversation) => void }) {
    const channel = INBOX_CHANNEL_LABELS[conversation.channel];
    return (
        <button
            type="button"
            data-qa-inbox-conversation={conversation.id}
            aria-current={active ? 'true' : undefined}
            onClick={() => onOpen(conversation)}
            className={`focus-ring flex w-full items-start gap-3 px-3 py-3 text-left transition-colors ${active ? 'bg-primary/10' : 'hover:bg-muted/60'}`}
        >
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted ds-type-label font-semibold text-foreground">{initials(conversation.contactName)}</span>
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                    <span className={`min-w-0 truncate ds-type-body text-foreground ${conversation.unreadCount ? 'font-semibold' : 'font-medium'}`}>{conversation.contactName}</span>
                    <span className="shrink-0 ds-type-label text-muted-foreground">{formatListTime(conversation.lastMessageAt)}</span>
                </span>
                <span className="mt-0.5 block truncate ds-type-label text-muted-foreground">{conversation.lastMessage || 'Sem mensagens'}</span>
                <span className="mt-1.5 flex flex-wrap items-center gap-1.5 ds-type-label">
                    <span className="rounded-full border border-border px-1.5 text-muted-foreground">{channel}</span>
                    <span className={`flex items-center gap-1 rounded-full px-1.5 ${conversation.handledBy === 'agent' ? 'bg-info-subtle text-foreground' : 'bg-success-subtle text-success-readable'}`}>
                        {conversation.handledBy === 'agent' ? <Bot aria-hidden="true" className="h-3 w-3" /> : <Users aria-hidden="true" className="h-3 w-3" />}
                        {conversation.handledBy === 'agent' ? 'Assistente' : 'Equipe'}
                    </span>
                    {conversation.status === 'pending' && <span className="rounded-full bg-warning-subtle px-1.5 text-warning-readable">Aguardando</span>}
                    {conversation.assignedName && <span className="truncate text-muted-foreground">{conversation.assignedName}</span>}
                    {conversation.unreadCount > 0 && (
                        <span className="ml-auto rounded-full bg-primary px-1.5 font-semibold text-primary-foreground">
                            {conversation.unreadCount}<span className="sr-only"> não lidas</span>
                        </span>
                    )}
                </span>
            </span>
        </button>
    );
}

interface ConversationPaneProps {
    conversation: InboxConversation;
    messages: InboxMessage[] | undefined;
    loading: boolean;
    userId: string;
    funnel: LeadFunnel;
    onBack: () => void;
    onAssign: (conversation: InboxConversation, mine: boolean) => void;
    onHandOver: (conversation: InboxConversation, handler: 'agent' | 'human') => void;
    onStatus: (conversation: InboxConversation, status: 'active' | 'closed') => void;
    onNote: (conversation: InboxConversation, text: string) => Promise<boolean>;
}

function ConversationPane({ conversation, messages, loading, userId, funnel, onBack, onAssign, onHandOver, onStatus, onNote }: ConversationPaneProps) {
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);
    const logRef = useRef<HTMLDivElement>(null);
    const mine = conversation.assignedTo === userId;
    const closed = conversation.status === 'closed';

    useEffect(() => {
        const log = logRef.current;
        if (log) log.scrollTop = log.scrollHeight;
    }, [messages?.length]);

    const submitNote = async () => {
        if (!note.trim() || saving) return;
        setSaving(true);
        const ok = await onNote(conversation, note);
        setSaving(false);
        if (ok) setNote('');
    };

    return (
        <>
            <header className="space-y-3 border-b border-border p-3">
                <div className="flex items-start gap-3">
                    <Button type="button" variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Voltar para a lista" onClick={onBack}>
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted ds-type-body font-semibold text-foreground">{initials(conversation.contactName)}</span>
                    <div className="min-w-0 flex-1">
                        <h2 className="truncate ds-type-section-title font-semibold text-foreground">{conversation.contactName}</h2>
                        <p className="ds-type-label text-muted-foreground [overflow-wrap:anywhere]">
                            {[INBOX_CHANNEL_LABELS[conversation.channel], conversation.contactPhone, conversation.queue].filter(Boolean).join(' · ')}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 ds-type-label text-muted-foreground">
                            <span>Responde agora: <strong className="font-semibold text-foreground">{INBOX_HANDLER_LABELS[conversation.handledBy]}</strong></span>
                            <span>Responsável: <strong className="font-semibold text-foreground">{conversation.assignedName || 'ninguém'}</strong></span>
                            <span>{INBOX_STATUS_LABELS[conversation.status]}</span>
                            {conversation.lead && (
                                <Link href={`/leads?lead=${conversation.lead.id}`} className="focus-ring rounded-[var(--radius-control)] font-medium text-primary underline-offset-4 hover:underline">
                                    Lead: {leadStageLabel(funnel, conversation.lead.status)}
                                </Link>
                            )}
                        </p>
                    </div>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant={mine ? 'outline' : 'default'} onClick={() => onAssign(conversation, !mine)}>
                        {mine ? <UserMinus className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
                        {mine ? 'Liberar' : 'Atribuir a mim'}
                    </Button>
                    {conversation.handledBy === 'agent' ? (
                        <Button type="button" size="sm" variant="outline" disabled={closed} onClick={() => onHandOver(conversation, 'human')}>
                            <Hand className="h-4 w-4" /> Assumir do assistente
                        </Button>
                    ) : (
                        <Button type="button" size="sm" variant="outline" disabled={closed} onClick={() => onHandOver(conversation, 'agent')}>
                            <Bot className="h-4 w-4" /> Devolver ao assistente
                        </Button>
                    )}
                    <Button type="button" size="sm" variant="outline" onClick={() => onStatus(conversation, closed ? 'active' : 'closed')}>
                        {closed ? <RotateCcw className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                        {closed ? 'Reabrir' : 'Encerrar'}
                    </Button>
                </div>
            </header>

            <div ref={logRef} role="log" aria-label={`Mensagens com ${conversation.contactName}`} tabIndex={0} className="focus-ring min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/30 p-4">
                {loading && <p className="text-center ds-type-label text-muted-foreground">Carregando mensagens...</p>}
                {!loading && messages?.length === 0 && <p className="text-center ds-type-label text-muted-foreground">Sem mensagens nesta conversa.</p>}
                {messages?.map((message) => <MessageBubble key={message.id} message={message} />)}
            </div>

            <div className="space-y-2 border-t border-border p-3">
                <label htmlFor="inbox-note" className="flex items-center gap-1.5 ds-type-label font-semibold text-foreground">
                    <StickyNote aria-hidden="true" className="h-3.5 w-3.5" /> Nota interna (só a equipe vê)
                </label>
                <Textarea
                    id="inbox-note"
                    value={note}
                    maxLength={2000}
                    rows={2}
                    placeholder="Registre um combinado ou um aviso para a equipe. Não registre informações clínicas."
                    onChange={(event) => setNote(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submitNote(); } }}
                />
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="ds-type-label text-muted-foreground">Responder ao contato fica disponível quando o WhatsApp oficial estiver conectado.</p>
                    <Button type="button" size="sm" disabled={!note.trim() || saving} onClick={() => void submitNote()}>
                        <StickyNote className="h-4 w-4" /> {saving ? 'Salvando...' : 'Salvar nota'}
                    </Button>
                </div>
            </div>
        </>
    );
}

function MessageBubble({ message }: { message: InboxMessage }) {
    const time = formatMessageTime(message.createdAt);
    if (message.senderType === 'system') {
        return <p className="text-center ds-type-label text-muted-foreground">{message.content} · {time}</p>;
    }
    if (message.senderType === 'note') {
        return (
            <div className="mx-auto max-w-[var(--ds-inbox-bubble-max-width)] rounded-[var(--radius-control)] border border-warning bg-warning-subtle px-3 py-2">
                <p className="flex items-center gap-1.5 ds-type-label font-semibold text-warning-readable"><StickyNote aria-hidden="true" className="h-3.5 w-3.5" /> Nota interna{message.senderName ? ` · ${message.senderName}` : ''}</p>
                <p className="mt-1 whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">{message.content}</p>
                <p className="mt-1 ds-type-label text-muted-foreground">{time}</p>
            </div>
        );
    }
    const outbound = message.senderType !== 'contact';
    const author = message.senderType === 'agent' ? 'Assistente virtual' : message.senderType === 'human' ? message.senderName || 'Equipe' : null;
    return (
        <div className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[var(--ds-inbox-bubble-max-width)] rounded-[var(--radius-control)] px-3 py-2 ${outbound ? (message.senderType === 'agent' ? 'bg-info-subtle' : 'bg-primary/10') : 'border border-border bg-card'}`}>
                {author && (
                    <p className="flex items-center gap-1.5 ds-type-label font-semibold text-foreground">
                        {message.senderType === 'agent' ? <Bot aria-hidden="true" className="h-3.5 w-3.5" /> : <Users aria-hidden="true" className="h-3.5 w-3.5" />}{author}
                    </p>
                )}
                <p className="whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">{message.content}</p>
                <p className="mt-1 text-right ds-type-label text-muted-foreground">{time}</p>
            </div>
        </div>
    );
}
