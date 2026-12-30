'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { AlarmClock, AlertTriangle, Archive, ArrowLeft, Bell, BellOff, Mic, Square, Bot, CalendarPlus, Check, Sparkles, WandSparkles, CheckCheck, CheckCircle2, FlaskConical, Globe, Hand, IdCard, Inbox, Info, Instagram, Layers, Mail, MessageCircle, MessagesSquare, Phone, RotateCcw, Search, Send, StickyNote, User, UserCheck, UserMinus, UserX, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import {
    addInboxNote, assignInboxConversation, getInboxConversations, getInboxMessages, polishInboxText, resumeInboxConversation, sendInboxReply, setInboxHandler, setInboxStatus, simulateContactMessage,
    suggestInboxReply, summarizeInboxConversation,
} from '@/app/(dashboard)/atendimento/actions';
import { isInsideCustomerWindow } from '@/config/whatsapp';
import { SchedulingSheet } from '@/components/inbox/SchedulingSheet';
import { TeamChat } from '@/components/inbox/TeamChat';
import { ContactPanel } from '@/components/inbox/ContactPanel';
import { QuickReplyPicker } from '@/components/inbox/QuickReplyPicker';
import { insertQuickReply } from '@/config/quick-replies';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
    INBOX_CHANNEL_LABELS, INBOX_HANDLER_LABELS, INBOX_LIST_TABS, INBOX_LIST_TAB_LABELS, INBOX_STATUS_LABELS, INBOX_VIEWS, INBOX_VIEW_GROUPS, INBOX_VIEW_LABELS,
    DEFAULT_INBOX_SLA_MINUTES, countInboxViews, latestHandoffNote, filterInboxConversations, formatWaiting, inboxQueues, inboxSlaState, matchesInboxListTab,
    RECEPTION_INBOX_TABS, RECEPTION_INBOX_TAB_LABELS, RECEPTION_INBOX_WORDS, matchesReceptionTab,
    type InboxChannel, type InboxConversation, type InboxListTab, type InboxMessage, type InboxView, type ReceptionInboxTab,
} from '@/config/service-inbox';
import { useReceptionMode } from '@/components/providers/WorkspaceLayoutProvider';
import { useWaitingAlert } from './useWaitingAlert';
import { useDictation } from './useDictation';
import { leadStageLabel, type LeadFunnel } from '@/config/lead-funnel';
import { saveMessageAsPixReceipt } from '@/app/(dashboard)/leads/pix-proof-actions';
import { saveMessageAsReferral } from '@/app/(dashboard)/leads/health-plan-actions';
import { usePermissions } from '@/hooks/usePermissions';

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

/** False while rendering on the server: times follow the viewer's clock and time zone, which the server does not know. */
const noopSubscribe = () => () => {};
const useOnClient = () => useSyncExternalStore(noopSubscribe, () => true, () => false);

const formatMessageTime = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

interface ServiceInboxProps {
    initialConversations: InboxConversation[];
    userId: string;
    userName?: string | null;
    funnel: LeadFunnel;
    /** Minutes a contact may wait for the team before the conversation is late. */
    slaMinutes?: number;
    /** Server time of the first render; the clock ticks on from it. */
    serverNow?: string;
    /** Conversation to open on arrival, from a link such as /atendimento?conversa=<id>. */
    initialConversationId?: string | null;
    /** A ready message for the conversation opened from a link, to read, edit and send. */
    initialDraft?: string | null;
}

type SlaState = { minutes: number; late: boolean; soon: boolean } | null;

const VIEW_ICONS: Record<InboxView, LucideIcon> = { all: Inbox, mine: User, unassigned: UserX, agent: Bot, team: Users, closed: Archive };
const CHANNEL_ICONS: Record<InboxChannel, LucideIcon> = { whatsapp: MessageCircle, instagram: Instagram, webchat: Globe, email: Mail, linkedin: Globe, phone: Phone };

export function ServiceInbox({ initialConversations, userId, userName, funnel, slaMinutes = DEFAULT_INBOX_SLA_MINUTES, serverNow, initialConversationId = null, initialDraft = null }: ServiceInboxProps) {
    const [conversations, setConversations] = useState(initialConversations);
    const [view, setView] = useState<InboxView>('all');
    const [queue, setQueue] = useState<string | null>(null);
    const [tab, setTab] = useState<InboxListTab>('all');
    const [search, setSearch] = useState('');
    const [listUnavailable, setListUnavailable] = useState(false);
    const [refreshingList, setRefreshingList] = useState(false);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [messages, setMessages] = useState<Record<string, InboxMessage[]>>({});
    const [loadingId, setLoadingId] = useState<string | null>(null);
    const [now, setNow] = useState(() => (serverNow ? Date.parse(serverNow) : 0));
    const [onlyLate, setOnlyLate] = useState(false);
    const [chatOpen, setChatOpen] = useState(false);
    const [chatAttached, setChatAttached] = useState<{ id: string; contactName: string } | null>(null);
    const [schedulingId, setSchedulingId] = useState<string | null>(null);
    const [panelOpen, setPanelOpen] = useState(false);
    // Reception: three big tabs; "Mais filtros" brings back boxes, queues and list tabs.
    const simple = useReceptionMode();
    const [receptionTab, setReceptionTab] = useState<ReceptionInboxTab>('waiting');
    const [advanced, setAdvanced] = useState(false);
    const reception = simple && !advanced;
    const waitingAlert = useWaitingAlert(conversations, userId, simple);

    // Waiting times tick every 30 seconds; the list itself refreshes every minute.
    useEffect(() => {
        let ticks = 0;
        const timer = window.setInterval(() => {
            setNow(Date.now());
            ticks++;
            if (ticks % 2 === 0) {
                getInboxConversations().then((list) => {
                    setConversations(list.conversations.map((item) => (item.id === selectedRef.current ? { ...item, unreadCount: 0 } : item)));
                    setListUnavailable(false);
                }).catch(() => setListUnavailable(true));
            }
        }, 30_000);
        return () => window.clearInterval(timer);
    }, []);

    const counts = useMemo(() => countInboxViews(conversations, userId), [conversations, userId]);
    const queues = useMemo(() => inboxQueues(conversations), [conversations]);
    const sla = useMemo(() => new Map(conversations.map((conversation) => [conversation.id, now ? inboxSlaState(conversation, now, slaMinutes) : null])), [conversations, now, slaMinutes]);
    const lateCount = useMemo(() => [...sla.values()].filter((state) => state?.late).length, [sla]);
    const inBox = useMemo(() => filterInboxConversations(conversations, { view, queue, search, userId })
        .filter((conversation) => !onlyLate || sla.get(conversation.id)?.late), [conversations, view, queue, search, userId, onlyLate, sla]);
    const openNow = useMemo(() => filterInboxConversations(conversations, { view: 'all', queue: null, search, userId }), [conversations, search, userId]);
    const receptionCounts = useMemo(() => Object.fromEntries(RECEPTION_INBOX_TABS.map((item) => [item, openNow.filter((conversation) => matchesReceptionTab(conversation, item, userId)).length])) as Record<ReceptionInboxTab, number>, [openNow, userId]);
    const visible = useMemo(() => reception
        ? openNow.filter((conversation) => matchesReceptionTab(conversation, receptionTab, userId) && (!onlyLate || sla.get(conversation.id)?.late))
        : inBox.filter((conversation) => matchesInboxListTab(conversation, tab)), [reception, openNow, receptionTab, userId, onlyLate, sla, inBox, tab]);
    const tabCounts = useMemo(() => Object.fromEntries(INBOX_LIST_TABS.map((item) => [item, inBox.filter((conversation) => matchesInboxListTab(conversation, item)).length])) as Record<InboxListTab, number>, [inBox]);
    const queueCounts = useMemo(() => new Map(queues.map((item) => [item, conversations.filter((conversation) => conversation.status !== 'closed' && conversation.queue === item).length])), [conversations, queues]);
    const selected = selectedId ? conversations.find((conversation) => conversation.id === selectedId) || null : null;
    const selectedRef = useRef<string | null>(null);
    useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);

    const retryList = async () => {
        setRefreshingList(true);
        try {
            const list = await getInboxConversations();
            setConversations(list.conversations.map((item) => item.id === selectedRef.current ? { ...item, unreadCount: 0 } : item));
            setListUnavailable(false);
        } catch {
            setListUnavailable(true);
        } finally {
            setRefreshingList(false);
        }
    };
    const clearListFilters = () => {
        setSearch('');
        setQueue(null);
        setOnlyLate(false);
        setView('all');
        setTab('all');
    };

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

    // Opened from a link (e.g. the day overview): show that conversation once.
    const openedFromLink = useRef(false);
    useEffect(() => {
        if (openedFromLink.current || !initialConversationId) return;
        openedFromLink.current = true;
        const target = initialConversations.find((conversation) => conversation.id === initialConversationId);
        if (target) void openConversation(target);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialConversationId]);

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
        if (ok && handler === 'agent') {
            // The assistant may have answered a pending message: show it and the new state.
            await refresh(conversation);
        } else if (ok && messages[conversation.id]) {
            appendMessage(conversation.id, {
                id: `local-${Date.now()}`, senderType: 'system', senderName: null, createdAt: new Date().toISOString(),
                content: 'A equipe assumiu a conversa. O assistente virtual está pausado.',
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

    /** Team reply on WhatsApp. Writing while the assistant holds the conversation takes it over first. */
    const sendReply = async (conversation: InboxConversation, text: string) => {
        if (conversation.handledBy === 'agent') {
            const taken = await setInboxHandler(conversation.id, 'human');
            if (!taken.success) { toast.error(taken.error); return false; }
            patch(conversation.id, { handledBy: 'human', ...(conversation.assignedTo ? {} : { assignedTo: userId, assignedName: userName || 'Você' }) });
            if (messages[conversation.id]) appendMessage(conversation.id, {
                id: `local-${Date.now()}`, senderType: 'system', senderName: null, createdAt: new Date().toISOString(),
                content: 'A equipe assumiu a conversa. O assistente virtual está pausado.',
            });
        }
        const result = await sendInboxReply(conversation.id, text);
        if (!result.success) { toast.error(result.error); return false; }
        appendMessage(conversation.id, {
            id: result.data?.id || `local-${Date.now()}`, senderType: 'human', senderName: userName || 'Você',
            content: text.trim(), createdAt: result.data?.createdAt || new Date().toISOString(), delivery: 'sent',
        });
        patch(conversation.id, { lastMessage: text.trim(), lastMessageAt: new Date().toISOString() });
        // The first reply moves the lead on and stops the waiting clock: reload both.
        void getInboxConversations().then((list) => {
            if (list) setConversations(list.conversations.map((item) => (item.id === conversation.id ? { ...item, unreadCount: 0 } : item)));
        }).catch(() => undefined);
        return true;
    };

    /** Outside the 24-hour window: the approved template, and the team takes the conversation. */
    const resumeConversation = async (conversation: InboxConversation) => {
        const result = await resumeInboxConversation(conversation.id);
        if (!result.success) { toast.error(result.error); return false; }
        await refresh(conversation);
        toast.success('Modelo enviado. Quando a pessoa responder, a conversa segue normal.');
        return true;
    };

    /** Simulator: write as the contact, then show what the assistant did. */
    const simulateContact = async (conversation: InboxConversation, text: string) => {
        const result = await simulateContactMessage(conversation.id, text);
        if (!result.success) { toast.error(result.error); return false; }
        const [fresh, list] = await Promise.all([getInboxMessages(conversation.id), getInboxConversations().catch(() => null)]);
        if (fresh.success) setMessages((current) => ({ ...current, [conversation.id]: fresh.data || [] }));
        if (list) setConversations(list.conversations.map((item) => (item.id === conversation.id ? { ...item, unreadCount: 0 } : item)));
        if (result.data?.agent === 'handed_over') toast.info('O assistente passou a conversa para a equipe.');
        return true;
    };

    /** After a booking or cancellation: the system line and the lead's new stage. */
    const refresh = async (conversation: InboxConversation) => {
        const [fresh, list] = await Promise.all([getInboxMessages(conversation.id), getInboxConversations().catch(() => null)]);
        if (fresh.success) setMessages((current) => ({ ...current, [conversation.id]: fresh.data || [] }));
        if (list) setConversations(list.conversations.map((item) => (item.id === conversation.id ? { ...item, unreadCount: 0 } : item)));
    };

    const teamChat = (
        <TeamChat
            userId={userId}
            userName={userName ?? null}
            open={chatOpen}
            onOpenChange={setChatOpen}
            attached={chatAttached}
            onClearAttached={() => setChatAttached(null)}
            onOpenConversation={(id) => { const target = conversations.find((item) => item.id === id); if (target) void openConversation(target); else toast.error('Esta conversa não está mais na lista.'); }}
            onConversationChanged={() => {
                void getInboxConversations().then((list) => {
                    setConversations(list.conversations.map((item) => (item.id === selectedRef.current ? { ...item, unreadCount: 0 } : item)));
                }).catch(() => undefined);
            }}
        />
    );
    const askTeam = (conversation: InboxConversation) => { setChatAttached({ id: conversation.id, contactName: conversation.contactName }); setChatOpen(true); };
    const chooseView = (next: InboxView) => { setView(next); setQueue(null); };
    const chooseQueue = (next: string | null) => { setQueue(next); if (next) setView('all'); };

    if (conversations.length === 0) {
        return (
            <>
            <div className="mb-3 flex justify-end">{teamChat}</div>
            <section data-qa-region="service-inbox" aria-label="Central de atendimento" className="flex min-h-[var(--ds-inbox-min-height)] flex-col items-center justify-center gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
                <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><MessageCircle aria-hidden="true" className="h-6 w-6" /></span>
                <h2 className="ds-type-section-title font-semibold text-foreground">Nenhuma conversa ainda</h2>
                <p className="max-w-xl ds-type-body text-muted-foreground">
                    As conversas chegam aqui quando o WhatsApp oficial da organização estiver conectado. O assistente virtual responde primeiro e a equipe assume quando precisar.
                </p>
                <p className="max-w-xl ds-type-label text-muted-foreground">
                    Para testar antes de conectar, use o simulador em <Link href="/settings?tab=channels" className="font-medium text-primary underline-offset-4 hover:underline">Configurações, Canais</Link>.
                </p>
            </section>
            </>
        );
    }

    return (
        <>
        <section
            data-qa-region="service-inbox"
            aria-label="Central de atendimento"
            data-inbox-mode={simple ? 'reception' : 'full'}
            className={simple
                ? 'grid min-h-[var(--ds-inbox-min-height)] grid-cols-1 overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)] lg:h-[var(--ds-inbox-height)] lg:grid-cols-[var(--ds-inbox-list-width)_minmax(0,1fr)] 2xl:grid-cols-[var(--ds-inbox-list-width)_minmax(0,1fr)_var(--ds-inbox-panel-width)]'
                : 'grid min-h-[var(--ds-inbox-min-height)] grid-cols-1 overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)] lg:h-[var(--ds-inbox-height)] lg:grid-cols-[var(--ds-inbox-list-width)_minmax(0,1fr)] xl:grid-cols-[var(--ds-inbox-filters-width)_var(--ds-inbox-list-width)_minmax(0,1fr)] 2xl:grid-cols-[var(--ds-inbox-filters-width)_var(--ds-inbox-list-width)_minmax(0,1fr)_var(--ds-inbox-panel-width)]'}
        >
            {/* Column 1 (wide screens): boxes, the assistant and queues */}
            {!simple && <nav aria-label="Caixas de conversa" data-qa-region="inbox-boxes" className="hidden min-h-0 flex-col overflow-y-auto border-r border-border bg-surface-subtle p-2 xl:flex">
                {INBOX_VIEW_GROUPS.map((group) => (
                    <div key={group.label} className="mb-3">
                        <p className="px-2 pb-1 pt-1 ds-type-label font-semibold text-muted-foreground">{group.label}</p>
                        <ul className="space-y-0.5">
                            {group.views.map((item) => {
                                const Icon = VIEW_ICONS[item];
                                const active = view === item && !queue;
                                return (
                                    <li key={item}>
                                        <button type="button" aria-pressed={active} onClick={() => chooseView(item)}
                                            className={`focus-ring flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left ds-type-body transition-colors ${active ? 'bg-card font-semibold text-foreground shadow-[var(--shadow-panel)]' : 'text-muted-foreground hover:bg-card/70 hover:text-foreground'}`}>
                                            <Icon aria-hidden="true" className={`size-4 shrink-0 ${active ? 'text-primary' : ''}`} />
                                            <span className="min-w-0 flex-1 truncate">{INBOX_VIEW_LABELS[item]}</span>
                                            <span className="shrink-0 ds-type-label tabular-nums">{counts[item]}</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}
                {queues.length > 0 && (
                    <div className="mb-3">
                        <p className="px-2 pb-1 pt-1 ds-type-label font-semibold text-muted-foreground">Filas</p>
                        <ul className="space-y-0.5">
                            {queues.map((item) => (
                                <li key={item}>
                                    <button type="button" aria-pressed={queue === item} onClick={() => chooseQueue(queue === item ? null : item)}
                                        className={`focus-ring flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left ds-type-body transition-colors ${queue === item ? 'bg-card font-semibold text-foreground shadow-[var(--shadow-panel)]' : 'text-muted-foreground hover:bg-card/70 hover:text-foreground'}`}>
                                        <Layers aria-hidden="true" className={`size-4 shrink-0 ${queue === item ? 'text-primary' : ''}`} />
                                        <span className="min-w-0 flex-1 truncate">{item}</span>
                                        <span className="shrink-0 ds-type-label tabular-nums">{queueCounts.get(item) ?? 0}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                <div className="mt-auto px-1 pt-2">{teamChat}</div>
            </nav>}

            {/* Column 2: conversation list */}
            <div className={`min-h-0 flex-col border-r border-border ${selected ? 'hidden lg:flex' : 'flex'} ${!selected && visible.length === 0 ? 'lg:col-span-2 2xl:col-span-3' : ''}`}>
                <div className="space-y-2 border-b border-border p-3">
                    <div className="flex items-center gap-2">
                        <div className="relative min-w-0 flex-1">
                            <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <ThemeInput aria-label="Buscar conversas" placeholder="Buscar nome, telefone ou mensagem" value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 w-full pl-9" />
                        </div>
                        <span className={simple ? 'shrink-0' : 'shrink-0 xl:hidden'}>{teamChat}</span>
                    </div>
                    {reception && (
                        <div role="tablist" aria-label="Conversas" data-qa-region="reception-inbox-tabs" className="grid grid-cols-3 gap-1 rounded-[var(--radius-control)] bg-muted p-1">
                            {RECEPTION_INBOX_TABS.map((item) => (
                                <button key={item} type="button" role="tab" aria-selected={receptionTab === item} onClick={() => setReceptionTab(item)}
                                    className={`focus-ring flex min-h-11 flex-col items-center justify-center rounded-[calc(var(--radius-control)-2px)] px-1 py-1 text-center ds-type-body font-semibold leading-tight transition-colors ${receptionTab === item ? 'bg-card text-foreground shadow-[var(--shadow-panel)]' : 'text-muted-foreground hover:text-foreground'}`}>
                                    <span>{RECEPTION_INBOX_TAB_LABELS[item]}</span>
                                    <span className={`tabular-nums ds-type-label ${item === 'waiting' && receptionCounts.waiting > 0 ? 'text-destructive-readable' : ''}`}>{receptionCounts[item]}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    {simple && (
                        <button type="button" aria-pressed={waitingAlert.enabled} onClick={waitingAlert.toggle} data-qa-control="waiting-alert"
                            className="focus-ring inline-flex items-center gap-1.5 self-start rounded-[var(--radius-control)] ds-type-label font-medium text-muted-foreground hover:text-foreground">
                            {waitingAlert.enabled ? <Bell className="size-4" aria-hidden="true" /> : <BellOff className="size-4" aria-hidden="true" />}
                            {waitingAlert.enabled ? 'Aviso com som ligado' : 'Aviso com som desligado'}
                        </button>
                    )}
                    {simple && (
                        <button type="button" aria-expanded={advanced} onClick={() => { setAdvanced((value) => !value); setView('all'); setQueue(null); setTab('all'); }}
                            className="focus-ring rounded-[var(--radius-control)] ds-type-label font-medium text-primary underline-offset-4 hover:underline">
                            {advanced ? 'Voltar para as 3 abas' : 'Mais filtros (encerradas, filas, não lidas)'}
                        </button>
                    )}
                    {!reception && <>
                    {/* Narrower screens: the boxes as chips and the queue as a list. */}
                    <div role="group" aria-label="Caixas de conversa" className={`-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:thin] ${simple ? '' : 'xl:hidden'}`}>
                        {INBOX_VIEWS.map((item) => (
                            <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}
                                className={`focus-ring shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 ds-type-label font-semibold transition-colors ${view === item ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-muted-foreground hover:text-foreground'}`}>
                                {INBOX_VIEW_LABELS[item]} <span className="tabular-nums">{counts[item]}</span>
                            </button>
                        ))}
                    </div>
                    {queues.length > 0 && (
                        <ThemeSelect aria-label="Fila" value={queue ?? ''} onChange={(event) => setQueue(event.target.value || null)} className={`h-9 w-full min-w-0 ${simple ? '' : 'xl:hidden'}`}>
                            <option value="">Todas as filas</option>
                            {queues.map((item) => <option key={item} value={item}>{item}</option>)}
                        </ThemeSelect>
                    )}
                    <div role="tablist" aria-label="Mostrar" className="grid grid-cols-3 gap-1 rounded-[var(--radius-control)] bg-muted p-1">
                        {INBOX_LIST_TABS.map((item) => (
                            <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)}
                                className={`focus-ring flex items-center justify-center gap-1 rounded-[calc(var(--radius-control)-2px)] px-2 py-1 ds-type-label font-semibold transition-colors ${tab === item ? 'bg-card text-foreground shadow-[var(--shadow-panel)]' : 'text-muted-foreground hover:text-foreground'}`}>
                                {INBOX_LIST_TAB_LABELS[item]}
                                {tabCounts[item] > 0 && item !== 'all' && <span className="tabular-nums">{tabCounts[item]}</span>}
                            </button>
                        ))}
                    </div>
                    </>}
                    {(lateCount > 0 || onlyLate) && (
                        <button
                            type="button"
                            aria-pressed={onlyLate}
                            onClick={() => setOnlyLate((value) => !value)}
                            className={`focus-ring flex w-full items-center gap-2 rounded-[var(--radius-control)] border px-3 py-1.5 text-left ds-type-label ${onlyLate ? 'border-destructive bg-destructive-subtle text-destructive-readable' : 'border-transparent bg-destructive-subtle text-destructive-readable hover:border-destructive'}`}
                        >
                            <AlarmClock aria-hidden="true" className="h-4 w-4 shrink-0" />
                            <span className="min-w-0 flex-1">
                                <strong className="font-semibold">{lateCount === 1 ? '1 conversa atrasada' : `${lateCount} conversas atrasadas`}</strong>
                                {` · mais de ${slaMinutes} min`}
                            </span>
                            <span className="shrink-0 font-medium underline underline-offset-4">{onlyLate ? 'Ver todas' : 'Ver só estas'}</span>
                        </button>
                    )}
                </div>
                {listUnavailable && <div role="status" className="flex flex-wrap items-center gap-2 px-4 py-2 ds-type-label text-destructive-readable">
                    <span>Não foi possível atualizar as conversas. A lista pode estar desatualizada.</span>
                    <Button type="button" variant="outline" size="sm" disabled={refreshingList} onClick={() => void retryList()}>{refreshingList ? 'Atualizando…' : 'Tentar novamente'}</Button>
                </div>}
                <ul aria-label={`${reception ? RECEPTION_INBOX_TAB_LABELS[receptionTab] : queue ? `Fila ${queue}` : INBOX_VIEW_LABELS[view]}: ${visible.length} conversas`} className="min-h-0 flex-1 overflow-y-auto p-1.5">
                    {visible.map((conversation) => (
                        <li key={conversation.id}>
                            <ConversationRow conversation={conversation} active={conversation.id === selectedId} onOpen={openConversation} sla={sla.get(conversation.id) ?? null} />
                        </li>
                    ))}
                    {visible.length === 0 && (
                        <li className="px-4 py-10 text-center ds-type-label text-muted-foreground">
                            {listUnavailable ? 'Não foi possível atualizar a lista.' : search.trim() || onlyLate || queue || (!reception && (view !== 'all' || tab !== 'all')) ? 'Nenhuma conversa encontrada com esta busca ou filtros.' : reception && receptionTab === 'waiting' ? 'Ninguém esperando você agora.' : 'Nenhuma conversa aqui.'}
                            {!listUnavailable && Boolean(search.trim() || onlyLate || queue || (!reception && (view !== 'all' || tab !== 'all'))) && (
                                <div className="mt-2"><Button type="button" variant="outline" size="sm" onClick={clearListFilters}>Limpar busca e filtros</Button></div>
                            )}
                        </li>
                    )}
                </ul>
            </div>

            {/* Column 3: open conversation */}
            <div className={`min-h-0 flex-col ${selected ? 'flex' : visible.length === 0 ? 'hidden' : 'hidden lg:flex'}`}>
                {selected ? (
                    <ConversationPane
                        key={selected.id}
                        conversation={selected}
                        draft={selected.id === initialConversationId ? initialDraft : null}
                        messages={messages[selected.id]}
                        loading={loadingId === selected.id}
                        userId={userId}
                        funnel={funnel}
                        onBack={() => setSelectedId(null)}
                        onAssign={assignToMe}
                        onHandOver={handOver}
                        onStatus={changeStatus}
                        onNote={saveNote}
                        onReply={sendReply}
                        onSimulate={simulateContact}
                        onResume={resumeConversation}
                        onShowPanel={() => setPanelOpen(true)}
                        onAskTeam={askTeam}
                        onSchedule={selected.lead ? () => setSchedulingId(selected.id) : null}
                        simple={simple}
                        sla={sla.get(selected.id) ?? null}
                    />
                ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                        <MessageCircle aria-hidden="true" className="h-8 w-8 text-muted-foreground" />
                        <p className="ds-type-body font-semibold text-foreground">Escolha uma conversa</p>
                        <p className="max-w-sm ds-type-label text-muted-foreground">Veja o histórico, assuma do assistente virtual quando precisar e registre notas para a equipe.</p>
                    </div>
                )}
            </div>

            {/* Column 3: the person's card (wide screens); a sheet on smaller ones */}
            <aside aria-label="Ficha da pessoa" className={`hidden min-h-0 flex-col border-l border-border bg-muted/30 ${selected || visible.length > 0 ? '2xl:flex' : ''}`}>
                {selected ? (
                    <ContactPanel key={selected.id} conversation={selected} funnel={funnel} onSchedule={() => setSchedulingId(selected.id)} />
                ) : (
                    <p className="p-6 text-center ds-type-label text-muted-foreground">A ficha da pessoa aparece aqui quando você abre uma conversa.</p>
                )}
            </aside>
        </section>
        {selected && (
            <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
                <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-sm">
                    <SheetHeader className="sr-only">
                        <SheetTitle>Ficha de {selected.contactName}</SheetTitle>
                        <SheetDescription>Etapa da jornada, próximo passo e dados de contato.</SheetDescription>
                    </SheetHeader>
                    {panelOpen && <ContactPanel conversation={selected} funnel={funnel} onSchedule={() => { setPanelOpen(false); setSchedulingId(selected.id); }} />}
                </SheetContent>
            </Sheet>
        )}
        {selected?.lead && (
            <SchedulingSheet
                open={schedulingId === selected.id}
                onOpenChange={(open) => setSchedulingId(open ? selected.id : null)}
                target={{ conversationId: selected.id }}
                contactName={selected.contactName}
                onChanged={() => void refresh(selected)}
            />
        )}
        </>
    );
}

function WaitingBadge({ state }: { state: SlaState }) {
    if (!state) return null;
    const tone = state.late ? 'bg-destructive-subtle font-semibold text-destructive-readable' : state.soon ? 'bg-warning-subtle font-semibold text-warning-readable' : 'bg-muted text-muted-foreground';
    const label = state.late ? `Atrasada · ${formatWaiting(state.minutes)}` : state.soon ? `Prazo acabando · ${formatWaiting(state.minutes)}` : `Esperando ${formatWaiting(state.minutes)}`;
    return (
        <span className={`inline-flex items-center gap-1 rounded-full px-1.5 ${tone}`}>
            <AlarmClock aria-hidden="true" className="h-3 w-3" />
            {label}
        </span>
    );
}

function ConversationRow({ conversation, active, onOpen, sla }: { conversation: InboxConversation; active: boolean; onOpen: (conversation: InboxConversation) => void; sla: SlaState }) {
    const channel = INBOX_CHANNEL_LABELS[conversation.channel];
    const ChannelIcon = CHANNEL_ICONS[conversation.channel] ?? MessageCircle;
    const onClient = useOnClient();
    const agent = conversation.handledBy === 'agent';
    return (
        <button
            type="button"
            data-qa-inbox-conversation={conversation.id}
            aria-current={active ? 'true' : undefined}
            onClick={() => onOpen(conversation)}
            className={`focus-ring relative flex w-full items-start gap-3 rounded-[var(--radius-control)] px-2.5 py-2.5 text-left transition-colors ${active ? 'bg-primary/10' : 'hover:bg-muted/60'}`}
        >
            {sla?.late && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-destructive" />}
            <span aria-hidden="true" className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-muted ds-type-label font-semibold text-foreground">
                {initials(conversation.contactName)}
                <span className="absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full border-2 border-card bg-card text-primary">
                    <ChannelIcon className="size-3" />
                </span>
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                        <span className={`min-w-0 truncate ds-type-body text-foreground ${conversation.unreadCount ? 'font-semibold' : 'font-medium'}`}>{conversation.contactName}</span>
                        {agent && <Bot aria-label="Com o assistente" className="size-3.5 shrink-0 text-info" />}
                        {conversation.isSimulated && <FlaskConical aria-label="Conversa simulada" className="size-3.5 shrink-0 text-warning-readable" />}
                    </span>
                    <span className="shrink-0 ds-type-label text-muted-foreground">{onClient ? formatListTime(conversation.lastMessageAt) : ''}</span>
                </span>
                <span className="mt-0.5 flex items-center gap-2">
                    <span className={`min-w-0 flex-1 truncate ds-type-label ${conversation.unreadCount ? 'text-foreground' : 'text-muted-foreground'}`}>{conversation.lastMessage || 'Sem mensagens'}</span>
                    {conversation.unreadCount > 0 && (
                        <span className="shrink-0 rounded-full bg-primary px-1.5 ds-type-label font-semibold text-primary-foreground">
                            {conversation.unreadCount}<span className="sr-only"> não lidas</span>
                        </span>
                    )}
                </span>
                {(sla || conversation.assignedName || conversation.status === 'pending' || conversation.queue) && (
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 ds-type-label text-muted-foreground">
                        <span className="sr-only">{channel}. </span>
                        {sla ? <WaitingBadge state={sla} /> : conversation.status === 'pending' && <span className="rounded-full bg-warning-subtle px-1.5 text-warning-readable">Aguardando</span>}
                        {conversation.assignedName && <span className="inline-flex min-w-0 items-center gap-1 truncate"><User aria-hidden="true" className="size-3" />{conversation.assignedName}</span>}
                        {conversation.queue && <span className="inline-flex min-w-0 items-center gap-1 truncate"><Layers aria-hidden="true" className="size-3" />{conversation.queue}</span>}
                    </span>
                )}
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
    onReply: (conversation: InboxConversation, text: string) => Promise<boolean>;
    onSimulate: (conversation: InboxConversation, text: string) => Promise<boolean>;
    onResume: (conversation: InboxConversation) => Promise<boolean>;
    onShowPanel: () => void;
    onAskTeam: (conversation: InboxConversation) => void;
    /** Opens the booking sheet; null when the conversation has no person yet. */
    onSchedule?: (() => void) | null;
    /** Reception view: every button named, everyday words, no simulator. */
    simple?: boolean;
    sla: SlaState;
    /** Ready message put in the box when the conversation opens (from "Hoje"). */
    draft?: string | null;
}

type ComposerMode = 'reply' | 'note' | 'contact';

function ConversationPane({ conversation, messages, loading, userId, funnel, onBack, onAssign, onHandOver, onStatus, onNote, onReply, onSimulate, onResume, onShowPanel, onAskTeam, onSchedule = null, simple = false, sla, draft = null }: ConversationPaneProps) {
    const words = RECEPTION_INBOX_WORDS;
    const canReply = conversation.channel === 'whatsapp' || conversation.channel === 'webchat';
    // The site chat has no 24-hour rule: the reply waits for the visitor on the page.
    const webchat = conversation.channel === 'webchat';
    const [mode, setMode] = useState<ComposerMode>(canReply ? 'reply' : 'note');
    const [note, setNote] = useState(draft ?? '');
    const [saving, setSaving] = useState(false);
    const insideWindow = webchat || isInsideCustomerWindow(conversation.lastInboundAt);
    const logRef = useRef<HTMLDivElement>(null);
    const composerRef = useRef<HTMLTextAreaElement>(null);
    const mine = conversation.assignedTo === userId;
    const closed = conversation.status === 'closed';
    const handoff = useMemo(() => latestHandoffNote(messages), [messages]);

    // AI help: summary of what the person wants, a suggested reply and "Arrumar meu texto".
    // Nothing is sent by the AI: the reception reads, edits and presses Enviar.
    const [summary, setSummary] = useState<{ text: string; crisis: boolean } | null>(null);
    const [summaryState, setSummaryState] = useState<'idle' | 'loading' | 'error'>('idle');
    const [aiBusy, setAiBusy] = useState<'suggest' | 'polish' | null>(null);
    const [suggested, setSuggested] = useState(Boolean(draft));
    const dictation = useDictation((text) => {
        setNote((current) => (current.trim() ? `${current.trimEnd()} ${text}` : text));
        setPolished(null);
        requestAnimationFrame(() => composerRef.current?.focus());
    });
    const [polished, setPolished] = useState<{ text: string; changed: string[] } | null>(null);
    const loadSummary = async () => {
        setSummaryState('loading');
        const result = await summarizeInboxConversation(conversation.id);
        if (result.success && result.data) { setSummary(result.data); setSummaryState('idle'); }
        else { setSummaryState('error'); toast.error(result.success ? 'Não foi possível resumir agora.' : result.error); }
    };
    // The reception gets the summary as soon as it opens a conversation the IA handed over.
    const autoSummary = simple && conversation.handledBy === 'human' && conversation.status !== 'closed' && Boolean(handoff);
    useEffect(() => {
        if (!autoSummary || summary || summaryState !== 'idle') return;
        const timer = window.setTimeout(() => void loadSummary(), 0);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened conversation
    }, [autoSummary]);
    const suggest = async () => {
        if (aiBusy) return;
        setAiBusy('suggest'); setPolished(null);
        const result = await suggestInboxReply(conversation.id);
        setAiBusy(null);
        if (!result.success || !result.data) { toast.error(result.success ? 'A IA não sugeriu nada desta vez.' : result.error); return; }
        setNote(result.data.text); setSuggested(true);
        requestAnimationFrame(() => composerRef.current?.focus());
    };
    const polish = async () => {
        if (aiBusy || !note.trim()) return;
        setAiBusy('polish');
        const result = await polishInboxText(note);
        setAiBusy(null);
        if (!result.success || !result.data) { toast.error(result.success ? 'Não foi possível arrumar o texto agora.' : result.error); return; }
        if (result.data.text.trim() === note.trim()) { toast.success('Seu texto já está bom.'); return; }
        setPolished(result.data);
    };

    useEffect(() => {
        const log = logRef.current;
        if (log) log.scrollTop = log.scrollHeight;
    }, [messages?.length]);

    const [resuming, setResuming] = useState(false);
    // The team already wrote (for example, the template) after the contact's last message.
    const lastTeamMessage = messages?.filter((message) => message.senderType === 'human').at(-1)?.createdAt ?? null;
    const awaitingContact = Boolean(lastTeamMessage && (!conversation.lastInboundAt || Date.parse(lastTeamMessage) > Date.parse(conversation.lastInboundAt)));
    const resume = async () => {
        if (resuming) return;
        setResuming(true);
        await onResume(conversation);
        setResuming(false);
    };

    const submitNote = async () => {
        if (!note.trim() || saving) return;
        if (mode === 'reply' && !insideWindow) return;
        setSaving(true);
        const action = mode === 'reply' ? onReply : mode === 'contact' ? onSimulate : onNote;
        const ok = await action(conversation, note);
        setSaving(false);
        if (ok) { setNote(''); setSuggested(false); setPolished(null); }
    };
    const modes: Array<{ key: ComposerMode; label: string; icon: typeof Send }> = [
        ...(canReply ? [{ key: 'reply' as const, label: 'Responder', icon: Send }] : []),
        { key: 'note', label: simple ? words.note : 'Nota interna', icon: StickyNote },
        // The simulator is a test tool: administrators keep it, the reception does not see it.
        ...(conversation.isSimulated && !simple ? [{ key: 'contact' as const, label: 'Como o contato', icon: FlaskConical }] : []),
    ];
    const composer = {
        reply: {
            label: 'Mensagem para o contato',
            placeholder: conversation.handledBy === 'agent'
                ? (simple ? 'Ao enviar, você passa a atender e a IA para de responder.' : 'Ao enviar, você assume a conversa e o assistente pausa.')
                : (simple ? 'Escreva a resposta para a pessoa.' : 'Escreva a resposta para o contato.'),
            help: webchat ? 'Aparece no chat do site para a pessoa.' : conversation.isSimulated ? 'Conversa simulada: a mensagem não sai do CRM.' : 'Vai pelo WhatsApp oficial da organização.',
            button: 'Enviar',
        },
        note: {
            label: simple ? words.noteLabel : 'Nota interna (só a equipe vê)',
            placeholder: 'Registre um combinado ou um aviso para a equipe. Não registre informações clínicas.',
            help: 'Não é enviada ao contato.',
            button: 'Salvar nota',
        },
        contact: {
            label: 'Mensagem do contato (simulação)',
            placeholder: 'Escreva como se fosse o paciente. O assistente responde se estiver com a conversa.',
            help: 'Só existe em conversas simuladas, para testar o atendimento sem o WhatsApp.',
            button: 'Simular mensagem',
        },
    }[mode];

    return (
        <>
            <header className="border-b border-border p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Button type="button" variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Voltar para a lista" onClick={onBack}>
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <span aria-hidden="true" className="hidden size-10 shrink-0 items-center justify-center rounded-full bg-muted ds-type-body font-semibold text-foreground sm:flex">{initials(conversation.contactName)}</span>
                    <div className="min-w-0 flex-1 basis-[12rem]">
                        <h2 className="truncate ds-type-section-title font-semibold text-foreground">{conversation.contactName}</h2>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 ds-type-label text-muted-foreground">
                            <span className="[overflow-wrap:anywhere]">{[INBOX_CHANNEL_LABELS[conversation.channel], conversation.contactPhone].filter(Boolean).join(' · ')}</span>
                            <span>· {simple && conversation.handledBy === 'agent' ? words.agent : INBOX_HANDLER_LABELS[conversation.handledBy]}{conversation.assignedName ? `, com ${conversation.assignedName}` : ''}</span>
                            {closed && <span>· {INBOX_STATUS_LABELS[conversation.status]}</span>}
                            <WaitingBadge state={sla} />
                            {conversation.lead && (
                                <Link href={`/leads?lead=${conversation.lead.id}`} className="focus-ring rounded-[var(--radius-control)] font-medium text-primary underline-offset-4 hover:underline 2xl:hidden">
                                    {leadStageLabel(funnel, conversation.lead.status)}
                                </Link>
                            )}
                        </p>
                    </div>
                    {simple ? (
                        <div data-qa-region="reception-conversation-actions" className="flex w-full flex-wrap items-center gap-1.5">
                            {conversation.handledBy === 'agent' ? (
                                <Button type="button" size="sm" disabled={closed} onClick={() => onHandOver(conversation, 'human')}>
                                    <Hand className="h-4 w-4" /> {words.takeOver}
                                </Button>
                            ) : (
                                <Button type="button" size="sm" variant="outline" disabled={closed} onClick={() => onHandOver(conversation, 'agent')}>
                                    <Bot className="h-4 w-4" /> {words.handBack}
                                </Button>
                            )}
                            {onSchedule && !closed && (
                                <Button type="button" size="sm" variant="outline" onClick={onSchedule}>
                                    <CalendarPlus className="h-4 w-4" /> {words.schedule}
                                </Button>
                            )}
                            <Button type="button" size="sm" variant="outline" onClick={() => onAskTeam(conversation)}>
                                <MessagesSquare className="h-4 w-4" /> {words.askTeam}
                            </Button>
                            <Button type="button" size="sm" variant="outline" className="2xl:hidden" onClick={onShowPanel}>
                                <IdCard className="h-4 w-4" /> {words.card}
                            </Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => onStatus(conversation, closed ? 'active' : 'closed')}>
                                {closed ? <RotateCcw className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />} {closed ? words.reopen : words.close}
                            </Button>
                            {mine && !closed && (
                                <Button type="button" size="sm" variant="ghost" onClick={() => onAssign(conversation, false)}>
                                    <UserMinus className="h-4 w-4" /> {words.release}
                                </Button>
                            )}
                        </div>
                    ) : (
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                        {conversation.handledBy === 'agent' ? (
                            <Button type="button" size="sm" disabled={closed} onClick={() => onHandOver(conversation, 'human')}>
                                <Hand className="h-4 w-4" /> <span className="sr-only sm:not-sr-only">Assumir</span>
                            </Button>
                        ) : (
                            <Button type="button" size="sm" variant="outline" disabled={closed} onClick={() => onHandOver(conversation, 'agent')}>
                                <Bot className="h-4 w-4" /> <span className="sr-only sm:not-sr-only">Devolver ao assistente</span>
                            </Button>
                        )}
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={mine ? 'Liberar a conversa' : 'Atribuir a mim'} title={mine ? 'Liberar a conversa' : 'Atribuir a mim'} onClick={() => onAssign(conversation, !mine)}>
                            {mine ? <UserMinus className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Pedir ajuda à equipe" title="Pedir ajuda à equipe" onClick={() => onAskTeam(conversation)}>
                            <MessagesSquare className="h-4 w-4" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={closed ? 'Reabrir a conversa' : 'Encerrar a conversa'} title={closed ? 'Reabrir a conversa' : 'Encerrar a conversa'} onClick={() => onStatus(conversation, closed ? 'active' : 'closed')}>
                            {closed ? <RotateCcw className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" className="2xl:hidden" aria-label="Ver ficha da pessoa" title="Ver ficha da pessoa" onClick={onShowPanel}>
                            <IdCard className="h-4 w-4" />
                        </Button>
                    </div>
                    )}
                </div>
                {conversation.handledBy === 'human' && handoff && (
                    <p className="mt-2 flex items-start gap-2 rounded-[var(--radius-control)] bg-info-subtle px-2.5 py-1.5 ds-type-label text-foreground">
                        <Bot aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {handoff}
                    </p>
                )}
                {summary ? (
                    <div data-qa-region="inbox-ai-summary" role={summary.crisis ? 'alert' : undefined}
                        className={`mt-2 rounded-[var(--radius-control)] border px-3 py-2 ${summary.crisis ? 'border-destructive bg-destructive-subtle' : 'border-border bg-surface-subtle'}`}>
                        <p className="flex items-center gap-1.5 ds-type-label font-semibold text-foreground">
                            {summary.crisis ? <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 text-destructive-readable" /> : <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-primary" />}
                            Resumo da IA <span className="font-normal text-muted-foreground">· confira na conversa antes de agir</span>
                        </p>
                        <p className="mt-1 whitespace-pre-line ds-type-body text-foreground">{summary.text}</p>
                    </div>
                ) : !closed && (messages?.length ?? 0) > 0 && (
                    <button type="button" onClick={() => void loadSummary()} disabled={summaryState === 'loading'}
                        className="focus-ring mt-2 inline-flex items-center gap-1.5 rounded-[var(--radius-control)] ds-type-label font-medium text-primary underline-offset-4 hover:underline disabled:opacity-60">
                        <Sparkles aria-hidden="true" className="h-3.5 w-3.5" /> {summaryState === 'loading' ? 'A IA está resumindo...' : 'Resumo da conversa pela IA'}
                    </button>
                )}
            </header>

            <div ref={logRef} role="log" aria-label={`Mensagens com ${conversation.contactName}`} tabIndex={0} className="focus-ring min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/30 p-4">
                {loading && <p className="text-center ds-type-label text-muted-foreground">Carregando mensagens...</p>}
                {!loading && messages?.length === 0 && <p className="text-center ds-type-label text-muted-foreground">Sem mensagens nesta conversa.</p>}
                {messages?.map((message) => <MessageBubble key={message.id} message={message} simple={simple} conversationId={conversation.id} leadId={conversation.lead?.id ?? null} />)}
            </div>

            {!closed && !conversation.assignedTo && conversation.handledBy === 'human' && (
                <div data-qa-region="inbox-assign-bar" className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-subtle px-3 py-2">
                    <p className="flex items-center gap-2 ds-type-label text-muted-foreground"><Info aria-hidden="true" className="size-4 shrink-0" />{simple ? 'A IA passou esta conversa para a recepção. Ninguém pegou ainda.' : 'Ninguém da equipe está com esta conversa.'}</p>
                    <Button type="button" size="sm" onClick={() => onAssign(conversation, true)}>
                        <UserCheck className="h-4 w-4" /> {simple ? words.takeOver : 'Atribuir a mim'}
                    </Button>
                </div>
            )}
            <div className={`space-y-2 border-t border-border p-3 ${mode === 'note' ? 'bg-warning-subtle/40' : ''}`}>
                <div className="flex flex-wrap items-center gap-1">
                    <div role="radiogroup" aria-label="Tipo de mensagem" className="flex flex-wrap gap-1">
                        {modes.map((item) => (
                            <button key={item.key} type="button" role="radio" aria-checked={mode === item.key} onClick={() => setMode(item.key)}
                                className={`focus-ring flex items-center gap-1.5 rounded-full px-2.5 py-1 ds-type-label font-semibold ${mode === item.key ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted'}`}>
                                <item.icon aria-hidden="true" className="h-3.5 w-3.5" /> {item.label}
                            </button>
                        ))}
                    </div>
                    {mode === 'reply' && !closed && insideWindow && (
                        <div className="flex flex-wrap gap-1" data-qa-region="inbox-ai-tools">
                            <Button type="button" size="sm" variant="ghost" disabled={Boolean(aiBusy)} onClick={() => void suggest()}>
                                <Sparkles className="h-4 w-4" /> {aiBusy === 'suggest' ? 'Pensando...' : 'Sugerir resposta'}
                            </Button>
                            <Button type="button" size="sm" variant="ghost" disabled={Boolean(aiBusy) || !note.trim()} onClick={() => void polish()}>
                                <WandSparkles className="h-4 w-4" /> {aiBusy === 'polish' ? 'Arrumando...' : 'Arrumar meu texto'}
                            </Button>
                            {dictation.supported && (
                                <Button type="button" size="sm" variant={dictation.state === 'recording' ? 'destructive' : 'ghost'} data-qa-control="inbox-dictation"
                                    disabled={dictation.state === 'working'} onClick={() => (dictation.state === 'recording' ? dictation.stop() : void dictation.start())}>
                                    {dictation.state === 'recording' ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                                    {dictation.state === 'recording' ? 'Parar e escrever' : dictation.state === 'working' ? 'Escrevendo...' : 'Falar'}
                                </Button>
                            )}
                        </div>
                    )}
                    {mode === 'reply' && (
                        <QuickReplyPicker
                            disabled={!insideWindow || closed}
                            onPick={(text) => { setNote((current) => insertQuickReply(current, text)); requestAnimationFrame(() => composerRef.current?.focus()); }}
                        />
                    )}
                </div>
                {mode === 'reply' && !insideWindow && (
                    <div role="status" className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-2 ds-type-label text-foreground sm:flex-row sm:items-center sm:justify-between">
                        <p className="flex items-start gap-2">
                            <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            {awaitingContact
                                ? 'A equipe já escreveu depois da última mensagem do contato. Quando a pessoa responder, a conversa segue normal; se precisar, dá para mandar o modelo de novo.'
                                : conversation.lastInboundAt
                                    ? 'Já passaram 24 horas da última mensagem do contato. Para retomar, o WhatsApp só aceita o modelo aprovado; depois que a pessoa responder, a conversa segue normal.'
                                    : 'O contato ainda não respondeu. Para escrever de novo, o WhatsApp só aceita o modelo aprovado.'}
                        </p>
                        {!closed && (
                            <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={resuming} onClick={() => void resume()}>
                                <RotateCcw className="h-4 w-4" /> {resuming ? 'Enviando...' : awaitingContact ? 'Mandar o modelo de novo' : 'Retomar com o modelo aprovado'}
                            </Button>
                        )}
                    </div>
                )}
                {mode === 'reply' && suggested && note.trim() && (
                    <p role="status" className="flex items-start gap-2 rounded-[var(--radius-control)] bg-info-subtle px-2.5 py-1.5 ds-type-label text-foreground">
                        <Sparkles aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        {draft && note === draft ? 'Mensagem pronta: leia, corrija o que precisar e só depois aperte Enviar.' : 'Sugestão da IA: leia, corrija o que precisar e só depois aperte Enviar.'}
                    </p>
                )}
                {mode === 'reply' && polished && (
                    <div data-qa-region="inbox-ai-polish" className="space-y-2 rounded-[var(--radius-control)] border border-primary/40 bg-primary/5 p-2.5">
                        <p className="ds-type-label font-semibold text-foreground">Texto arrumado pela IA</p>
                        <p className="whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">{polished.text}</p>
                        {polished.changed.length > 0 && (
                            <p role="alert" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle px-2 py-1 ds-type-label text-foreground">
                                <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                Confira: a IA mexeu em {polished.changed.join(', ')}. Datas, horários, valores e nomes têm que ficar iguais aos seus.
                            </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" onClick={() => { setNote(polished.text); setPolished(null); requestAnimationFrame(() => composerRef.current?.focus()); }}>
                                <Check className="h-4 w-4" /> Usar o texto arrumado
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => setPolished(null)}>Manter o meu</Button>
                        </div>
                    </div>
                )}
                <label htmlFor="inbox-note" className="sr-only">{composer.label}</label>
                <Textarea
                    ref={composerRef}
                    id="inbox-note"
                    value={note}
                    maxLength={mode === 'note' ? 2000 : 4096}
                    rows={2}
                    disabled={mode === 'reply' && (!insideWindow || closed)}
                    placeholder={composer.placeholder}
                    onChange={(event) => { setNote(event.target.value); if (polished) setPolished(null); }}
                    onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submitNote(); } }}
                />
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="ds-type-label text-muted-foreground">{composer.help}</p>
                    <Button type="button" size="sm" disabled={!note.trim() || saving || (mode === 'reply' && (!insideWindow || closed))} onClick={() => void submitNote()}>
                        {mode === 'reply' ? <Send className="h-4 w-4" /> : mode === 'contact' ? <FlaskConical className="h-4 w-4" /> : <StickyNote className="h-4 w-4" />}
                        {saving ? 'Enviando...' : composer.button}
                    </Button>
                </div>
            </div>
        </>
    );
}

function MessageBubble({ message, simple = false, conversationId, leadId }: { message: InboxMessage; simple?: boolean; conversationId: string; leadId: string | null }) {
    const time = formatMessageTime(message.createdAt);
    const { can } = usePermissions();
    const [saving, setSaving] = useState(false);
    const [savingProof, setSavingProof] = useState(false);
    const saveProof = async () => {
        setSavingProof(true);
        try {
            const result = await saveMessageAsPixReceipt(conversationId, message.id);
            if (!result.success) toast.error(result.error);
            else toast.success(result.stored ? 'Comprovante salvo para o Financeiro. O pagamento continua aguardando o extrato.' : 'Comprovante registrado, mas o arquivo não foi baixado. Peça para o paciente enviar de novo.');
        } catch { toast.error('Não foi possível salvar o comprovante.'); } finally { setSavingProof(false); }
    };
    const saveReferral = async () => {
        if (!leadId) return;
        setSaving(true);
        try {
            const result = await saveMessageAsReferral(conversationId, message.id, leadId);
            if (result.success) toast.success('Salvo como encaminhamento. Abra a ficha do paciente para conferir o CID e a assinatura.'); else toast.error(result.error);
        } catch { toast.error('Não foi possível salvar o encaminhamento.'); } finally { setSaving(false); }
    };
    if (message.senderType === 'system') {
        return (
            <p className="mx-auto flex w-fit max-w-full items-center gap-1.5 rounded-[var(--radius-control)] border border-border bg-card px-3 py-1 text-center ds-type-label text-muted-foreground">
                <Info aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{message.content}</span>
                <span className="shrink-0">· {time}</span>
            </p>
        );
    }
    if (message.senderType === 'note') {
        return (
            <div className="mx-auto max-w-[var(--ds-inbox-bubble-max-width)] rounded-[var(--radius-control)] border border-warning bg-warning-subtle px-3 py-2">
                <p className="flex items-center gap-1.5 ds-type-label font-semibold text-warning-readable"><StickyNote aria-hidden="true" className="h-3.5 w-3.5" /> {simple ? RECEPTION_INBOX_WORDS.note : 'Nota interna'}{message.senderName ? ` · ${message.senderName}` : ''}</p>
                <p className="mt-1 whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">{message.content}</p>
                <p className="mt-1 ds-type-label text-muted-foreground">{time}</p>
            </div>
        );
    }
    const outbound = message.senderType !== 'contact';
    const author = message.senderType === 'agent' ? (simple ? RECEPTION_INBOX_WORDS.agent : 'Assistente virtual') : message.senderType === 'human' ? message.senderName || 'Equipe' : null;
    return (
        <div className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[var(--ds-inbox-bubble-max-width)] rounded-[var(--radius-control)] px-3 py-2 ${outbound ? (message.senderType === 'agent' ? 'bg-info-subtle' : 'bg-primary/10') : 'border border-border bg-card'}`}>
                {author && (
                    <p className="flex items-center gap-1.5 ds-type-label font-semibold text-foreground">
                        {message.senderType === 'agent' ? <Bot aria-hidden="true" className="h-3.5 w-3.5" /> : <Users aria-hidden="true" className="h-3.5 w-3.5" />}{author}
                    </p>
                )}
                <p className="whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">{message.content}</p>
                {!outbound && message.attachment && can('leads:edit') && (leadId
                    ? <div className="mt-2 flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void saveReferral()}>{saving ? 'Salvando…' : 'Salvar como encaminhamento'}</Button>
                        <Button type="button" size="sm" variant="outline" disabled={savingProof} onClick={() => void saveProof()}>{savingProof ? 'Salvando…' : 'Salvar como comprovante'}</Button>
                    </div>
                    : <p className="mt-2 ds-type-label text-muted-foreground">Ligue a conversa a um paciente para salvar este arquivo como encaminhamento ou comprovante.</p>)}
                <p className="mt-1 flex items-center justify-end gap-1 ds-type-label text-muted-foreground">
                    {time}
                    {outbound && message.delivery && <DeliveryMark state={message.delivery} />}
                </p>
            </div>
        </div>
    );
}

const DELIVERY_LABELS = { sent: 'Enviada', delivered: 'Entregue', read: 'Lida', failed: 'Não entregue' } as const;

function DeliveryMark({ state }: { state: NonNullable<InboxMessage['delivery']> }) {
    const Icon = state === 'sent' ? Check : state === 'failed' ? AlertTriangle : CheckCheck;
    return (
        <span className={`inline-flex items-center ${state === 'read' ? 'text-primary' : state === 'failed' ? 'text-destructive-readable' : ''}`} title={DELIVERY_LABELS[state]}>
            <Icon aria-hidden="true" className="h-3.5 w-3.5" /><span className="sr-only">{DELIVERY_LABELS[state]}</span>
        </span>
    );
}
