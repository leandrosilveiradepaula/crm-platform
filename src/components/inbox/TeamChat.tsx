'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ArrowRightLeft, AtSign, Bot, Hand, Hash, Link2, Loader2, MessageSquareText, MessagesSquare, Plus, Send, User, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import {
    createTeamChannel, getTeamChat, postTeamMessage, takeOverConversation, transferConversation,
} from '@/app/(dashboard)/atendimento/team-chat-actions';
import {
    TEAM_CHAT_LIMITS, mentionParts, mentionsMember, teamChatRoomOf, unreadByRoom,
    type TeamChatChannel, type TeamChatConversation, type TeamChatMember, type TeamChatMessage, type TeamChatRoom,
} from '@/config/team-chat';

const SEEN_KEY = (userId: string) => `team-chat-seen:${userId}`;
function readSeen(userId: string): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(SEEN_KEY(userId)) || '';
        if (!raw) return {};
        if (!raw.startsWith('{')) return { geral: raw };
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {};
    } catch { return {}; }
}
const writeSeen = (userId: string, value: Record<string, string>) => {
    try { window.localStorage.setItem(SEEN_KEY(userId), JSON.stringify(value)); } catch { /* private mode */ }
};

const time = (iso: string) => {
    const date = new Date(iso);
    const today = new Date().toDateString() === date.toDateString();
    return date.toLocaleString('pt-BR', today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

const SELECT_CLASS = 'focus-ring h-9 w-full min-w-0 rounded-[var(--radius-control)] border border-input bg-background px-2 ds-type-body text-foreground';

/** Messages, members and channels of the team chat, kept fresh by polling (10 s while in view, 30 s otherwise). */
export function useTeamChat(active: boolean) {
    const [messages, setMessages] = useState<TeamChatMessage[]>([]);
    const [members, setMembers] = useState<TeamChatMember[]>([]);
    const [channels, setChannels] = useState<TeamChatChannel[]>([]);
    const [channelsReady, setChannelsReady] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const lastRef = useRef<string | null>(null);

    const merge = useCallback((incoming: TeamChatMessage[]) => {
        if (!incoming.length) return;
        const newest = incoming[incoming.length - 1].createdAt;
        if (!lastRef.current || newest > lastRef.current) lastRef.current = newest;
        setMessages((current) => {
            const fresh = new Map(incoming.map((item) => [item.id, item]));
            const kept = current.map((item) => fresh.get(item.id) ?? item);
            const known = new Set(kept.map((item) => item.id));
            return [...kept, ...incoming.filter((item) => !known.has(item.id))]
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-400);
        });
    }, []);

    useEffect(() => {
        let alive = true;
        const load = async () => {
            const result = await getTeamChat(lastRef.current);
            if (!alive || !result.success) return;
            setMembers(result.data.members);
            setChannels(result.data.channels);
            setChannelsReady(result.data.channelsReady);
            merge(result.data.messages);
            setLoaded(true);
        };
        void load();
        const timer = window.setInterval(load, active ? 10_000 : 30_000);
        return () => { alive = false; window.clearInterval(timer); };
    }, [active, merge]);

    /** Updates the card of a conversation in every message that points to it. */
    const patchConversation = useCallback((id: string, patch: Partial<TeamChatConversation>) => {
        setMessages((current) => current.map((item) => (item.conversation?.id === id ? { ...item, conversation: { ...item.conversation, ...patch } } : item)));
    }, []);

    const addChannel = useCallback((channel: TeamChatChannel) => {
        setChannels((current) => [...current.filter((item) => item.id !== channel.id), channel].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')));
    }, []);

    return { messages, members, channels, channelsReady, loaded, merge, patchConversation, addChannel };
}

export type TeamChatData = ReturnType<typeof useTeamChat>;

/** Unread messages per room and whether someone called this person, kept in this browser. */
export function useTeamChatSeen(userId: string, userName: string | null, data: TeamChatData, viewing: TeamChatRoom | null) {
    const [seen, setSeen] = useState<Record<string, string>>({});
    useEffect(() => {
        const sync = () => setSeen(readSeen(userId));
        sync();
        window.addEventListener('storage', sync);
        return () => window.removeEventListener('storage', sync);
    }, [userId]);

    const newestIn = useMemo(() => {
        const map: Record<string, string> = {};
        for (const message of data.messages) map[teamChatRoomOf(message, userId)] = message.createdAt;
        return map;
    }, [data.messages, userId]);

    // The room in view counts as read up to its newest message; it is saved in this browser.
    const viewedNewest = viewing ? newestIn[viewing] : undefined;
    useEffect(() => {
        if (!viewing || !viewedNewest) return;
        const stored = readSeen(userId);
        if ((stored[viewing] || '') < viewedNewest) writeSeen(userId, { ...stored, [viewing]: viewedNewest });
    }, [viewing, viewedNewest, userId]);
    const effective = useMemo(() => (viewing && viewedNewest && (seen[viewing] || '') < viewedNewest ? { ...seen, [viewing]: viewedNewest } : seen), [seen, viewing, viewedNewest]);
    /** Call when leaving a room or closing the chat, so what was read there stays read. */
    const refresh = useCallback(() => setSeen(readSeen(userId)), [userId]);

    const unread = useMemo(() => unreadByRoom(data.messages, userId, effective), [data.messages, userId, effective]);
    const total = Object.entries(unread).reduce((sum, [room, count]) => sum + (room === viewing ? 0 : count), 0);
    const calledMe = data.messages.some((item) => {
        const room = teamChatRoomOf(item, userId);
        return item.authorId !== userId && room !== viewing && item.createdAt > (effective[room] || '')
            && (room.startsWith('d:') || mentionsMember(item.content, userName));
    });
    return { unread, total, calledMe, refresh };
}

function roomLabel(room: TeamChatRoom, channels: TeamChatChannel[], members: TeamChatMember[]) {
    if (room === 'geral') return 'Geral';
    if (room.startsWith('c:')) return `# ${channels.find((item) => item.id === room.slice(2))?.name || 'canal'}`;
    return members.find((item) => item.id === room.slice(2))?.name || 'Mensagem direta';
}

function ConversationCard({ conversation, userId, members, onOpen, onChanged, onPosted }: {
    conversation: TeamChatConversation; userId: string; members: TeamChatMember[];
    onOpen: (id: string) => void; onChanged: (id: string, patch: Partial<TeamChatConversation>) => void; onPosted: (message: TeamChatMessage) => void;
}) {
    const [busy, setBusy] = useState(false);
    const [transferring, setTransferring] = useState(false);
    const [target, setTarget] = useState('');
    const mine = conversation.assignedTo === userId && conversation.handledBy === 'human';
    const closed = conversation.status === 'closed';
    const others = members.filter((item) => item.id !== conversation.assignedTo);
    const state = closed ? 'Conversa encerrada'
        : conversation.handledBy !== 'human' ? 'Com o assistente virtual'
            : conversation.assignedName ? `Com ${conversation.assignedTo === userId ? 'você' : conversation.assignedName}` : 'Sem responsável';

    const takeOver = async () => {
        setBusy(true);
        const result = await takeOverConversation(conversation.id);
        setBusy(false);
        if (!result.success) { toast.error(result.error); return; }
        onChanged(conversation.id, { assignedTo: userId, assignedName: members.find((item) => item.id === userId)?.name || 'Você', handledBy: 'human' });
        toast.success('Você assumiu a conversa. O assistente está pausado.');
    };
    const transfer = async () => {
        if (!target) return;
        setBusy(true);
        const result = await transferConversation(conversation.id, target);
        setBusy(false);
        if (!result.success) { toast.error(result.error); return; }
        onChanged(conversation.id, { assignedTo: target, assignedName: result.data.assigneeName, handledBy: 'human' });
        if (result.data.message) onPosted(result.data.message);
        setTransferring(false);
        setTarget('');
        toast.success(`Conversa transferida para ${result.data.assigneeName}.`);
    };

    return (
        <div data-qa-region="team-chat-card" className="mt-2 space-y-2 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-2">
            <div className="flex items-center gap-2">
                <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    {conversation.handledBy === 'human' ? <User className="size-3.5" /> : <Bot className="size-3.5" />}
                </span>
                <div className="min-w-0 flex-1">
                    <p className="truncate ds-type-label font-semibold text-foreground">{conversation.contactName}</p>
                    <p className="truncate ds-type-label text-muted-foreground">{state}</p>
                </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={() => onOpen(conversation.id)}>
                    <Link2 /> Abrir
                </Button>
                {!closed && !mine && (
                    <Button type="button" size="sm" onClick={takeOver} disabled={busy}>
                        {busy ? <Loader2 className="animate-spin" /> : <Hand />} Assumir
                    </Button>
                )}
                {!closed && others.length > 0 && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setTransferring((value) => !value)} aria-expanded={transferring}>
                        <ArrowRightLeft /> Transferir
                    </Button>
                )}
            </div>
            {transferring && (
                <div className="flex flex-wrap items-center gap-1.5">
                    <label htmlFor={`transfer-${conversation.id}`} className="sr-only">Transferir para</label>
                    <select id={`transfer-${conversation.id}`} value={target} onChange={(event) => setTarget(event.target.value)} className={`${SELECT_CLASS} flex-1`}>
                        <option value="">Transferir para…</option>
                        {others.map((member) => <option key={member.id} value={member.id}>{member.id === userId ? `${member.name} (você)` : member.name}</option>)}
                    </select>
                    <Button type="button" size="sm" onClick={transfer} disabled={!target || busy}>Confirmar</Button>
                </div>
            )}
        </div>
    );
}

function NewChannelForm({ onCreated, onCancel }: { onCreated: (channel: TeamChatChannel) => void; onCancel: () => void }) {
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [saving, setSaving] = useState(false);
    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        const result = await createTeamChannel(name, description);
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        onCreated(result.data);
    };
    return (
        <form onSubmit={submit} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-2" aria-label="Novo canal">
            <label htmlFor="team-channel-name" className="ds-type-label font-medium text-foreground">Nome do canal</label>
            <Input id="team-channel-name" value={name} maxLength={TEAM_CHAT_LIMITS.channelName} placeholder="Ex.: recepção" onChange={(event) => setName(event.target.value)} autoFocus />
            <label htmlFor="team-channel-description" className="ds-type-label font-medium text-foreground">Para que serve (opcional)</label>
            <Input id="team-channel-description" value={description} maxLength={TEAM_CHAT_LIMITS.channelDescription} onChange={(event) => setDescription(event.target.value)} />
            <div className="flex justify-end gap-1.5">
                <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancelar</Button>
                <Button type="submit" size="sm" disabled={saving || name.trim().length < 2}>{saving && <Loader2 className="animate-spin" />} Criar canal</Button>
            </div>
        </form>
    );
}

interface TeamChatPanelProps {
    userId: string;
    data: TeamChatData;
    unread: Record<string, number>;
    room: TeamChatRoom;
    onRoomChange: (room: TeamChatRoom) => void;
    /** 'page' shows the rooms as a side list on wide screens; 'sheet' always uses a picker. */
    layout: 'page' | 'sheet';
    attached?: { id: string; contactName: string } | null;
    onClearAttached?: () => void;
    onOpenConversation: (conversationId: string) => void;
    onConversationChanged?: (conversationId: string) => void;
}

/** Rooms, messages and the composer of the team chat. */
export function TeamChatPanel({ userId, data, unread, room, onRoomChange, layout, attached, onClearAttached, onOpenConversation, onConversationChanged }: TeamChatPanelProps) {
    const [draft, setDraft] = useState('');
    const [sending, setSending] = useState(false);
    const [creating, setCreating] = useState(false);
    const logRef = useRef<HTMLDivElement>(null);
    const memberNames = useMemo(() => data.members.map((item) => item.name), [data.members]);
    const people = useMemo(() => data.members.filter((item) => item.id !== userId), [data.members, userId]);
    const shown = useMemo(() => data.messages.filter((item) => teamChatRoomOf(item, userId) === room), [data.messages, room, userId]);
    const label = roomLabel(room, data.channels, data.members);
    const channel = room.startsWith('c:') ? data.channels.find((item) => item.id === room.slice(2)) : undefined;
    const newest = shown[shown.length - 1]?.id;

    useEffect(() => {
        const log = logRef.current;
        if (log) log.scrollTop = log.scrollHeight;
    }, [newest, room]);

    const send = async () => {
        if (!draft.trim() || sending) return;
        setSending(true);
        const result = await postTeamMessage(draft, attached?.id ?? null, room);
        setSending(false);
        if (!result.success) { toast.error(result.error); return; }
        setDraft('');
        onClearAttached?.();
        data.merge([result.data]);
    };
    const changed = (id: string, patch: Partial<TeamChatConversation>) => { data.patchConversation(id, patch); onConversationChanged?.(id); };

    const count = (key: TeamChatRoom) => (key === room ? 0 : unread[key] || 0);
    const roomButton = (key: TeamChatRoom, text: string, Icon: typeof Hash) => (
        <li key={key}>
            <button type="button" onClick={() => onRoomChange(key)} aria-current={key === room ? 'true' : undefined}
                className={`focus-ring flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left ds-type-body ${key === room ? 'bg-primary/10 font-semibold text-foreground' : 'text-foreground hover:bg-surface-subtle'}`}>
                <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{text}</span>
                {count(key) > 0 && <span className="rounded-full bg-primary px-1.5 ds-type-label font-semibold text-primary-foreground">{count(key)}<span className="sr-only"> novas</span></span>}
            </button>
        </li>
    );
    const picker = (
        <div className={layout === 'page' ? 'md:hidden' : ''}>
            <label htmlFor={`team-room-${layout}`} className="sr-only">Canal ou pessoa</label>
            <select id={`team-room-${layout}`} value={room} onChange={(event) => onRoomChange(event.target.value as TeamChatRoom)} className={SELECT_CLASS}>
                <option value="geral">Geral{count('geral') ? ` (${count('geral')} novas)` : ''}</option>
                {data.channelsReady && data.channels.length > 0 && (
                    <optgroup label="Canais">
                        {data.channels.map((item) => <option key={item.id} value={`c:${item.id}`}># {item.name}{count(`c:${item.id}`) ? ` (${count(`c:${item.id}`)} novas)` : ''}</option>)}
                    </optgroup>
                )}
                {data.channelsReady && people.length > 0 && (
                    <optgroup label="Mensagens diretas">
                        {people.map((item) => <option key={item.id} value={`d:${item.id}`}>{item.name}{count(`d:${item.id}`) ? ` (${count(`d:${item.id}`)} novas)` : ''}</option>)}
                    </optgroup>
                )}
            </select>
        </div>
    );

    return (
        <div className={`flex min-h-0 flex-1 ${layout === 'page' ? 'flex-col md:flex-row' : 'flex-col'}`}>
            {layout === 'page' && (
                <nav aria-label="Canais e mensagens diretas" className="hidden w-60 shrink-0 space-y-4 overflow-y-auto border-r border-border p-3 md:block">
                    <ul className="space-y-0.5">{roomButton('geral', 'Geral', MessagesSquare)}</ul>
                    {data.channelsReady && (
                        <div className="space-y-1">
                            <div className="flex items-center justify-between px-2">
                                <h2 className="ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">Canais</h2>
                                <Button type="button" variant="ghost" size="icon-sm" aria-label="Criar canal" onClick={() => setCreating(true)}><Plus /></Button>
                            </div>
                            {creating && <NewChannelForm onCancel={() => setCreating(false)} onCreated={(created) => { data.addChannel(created); setCreating(false); onRoomChange(`c:${created.id}`); }} />}
                            <ul className="space-y-0.5">{data.channels.map((item) => roomButton(`c:${item.id}`, item.name, Hash))}</ul>
                            {!data.channels.length && !creating && <p className="px-2 ds-type-label text-muted-foreground">Crie canais por assunto, como recepção ou agenda.</p>}
                        </div>
                    )}
                    {data.channelsReady && people.length > 0 && (
                        <div className="space-y-1">
                            <h2 className="px-2 ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">Mensagens diretas</h2>
                            <ul className="space-y-0.5">{people.map((item) => roomButton(`d:${item.id}`, item.name, User))}</ul>
                        </div>
                    )}
                </nav>
            )}
            <section aria-label={`Conversa: ${label}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
                <div className="space-y-2 border-b border-border p-3">
                    {picker}
                    {layout === 'page' && data.channelsReady && (
                        <div className="md:hidden">
                            {creating
                                ? <NewChannelForm onCancel={() => setCreating(false)} onCreated={(created) => { data.addChannel(created); setCreating(false); onRoomChange(`c:${created.id}`); }} />
                                : <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(true)}><Plus /> Criar canal</Button>}
                        </div>
                    )}
                    <div className={layout === 'page' ? 'hidden md:block' : 'hidden'}>
                        <h2 className="ds-type-body font-semibold text-foreground">{label}</h2>
                        <p className="ds-type-label text-muted-foreground">
                            {room === 'geral' ? 'Toda a equipe vê. Use @nome para chamar alguém, ou @equipe para todos.'
                                : room.startsWith('d:') ? 'Só vocês dois veem estas mensagens.'
                                    : channel?.description || 'Toda a equipe vê este canal.'}
                        </p>
                    </div>
                    {!data.channelsReady && data.loaded && (
                        <p className="ds-type-label text-muted-foreground">Canais e mensagens diretas aparecem assim que a atualização do banco for aplicada.</p>
                    )}
                </div>
                <div ref={logRef} role="log" aria-label={`Mensagens: ${label}`} tabIndex={0} className="focus-ring min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/30 p-4">
                    {!data.loaded && <p className="text-center ds-type-label text-muted-foreground">Carregando...</p>}
                    {data.loaded && shown.length === 0 && (
                        <p className="text-center ds-type-label text-muted-foreground">
                            {room.startsWith('d:') ? `Nenhuma mensagem com ${label} ainda.` : 'Nenhuma mensagem ainda. Combine aqui quem assume cada conversa.'}
                        </p>
                    )}
                    {shown.map((message) => {
                        const mine = message.authorId === userId;
                        return (
                            <div key={message.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                                <div className={`max-w-[85%] rounded-[var(--radius-panel)] border px-3 py-2 ${mine ? 'border-primary/30 bg-primary/10' : 'border-border bg-card'}`}>
                                    <p className="ds-type-label font-semibold text-foreground">{mine ? 'Você' : message.authorName}</p>
                                    <p className="whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">
                                        {mentionParts(message.content, memberNames).map((part, index) => part.mention
                                            ? <strong key={index} className="font-semibold text-primary">{part.text}</strong>
                                            : <span key={index}>{part.text}</span>)}
                                    </p>
                                    {message.conversation && (
                                        <ConversationCard conversation={message.conversation} userId={userId} members={data.members}
                                            onOpen={onOpenConversation} onChanged={changed} onPosted={(posted) => data.merge([posted])} />
                                    )}
                                </div>
                                <span className="mt-0.5 ds-type-label text-muted-foreground">{time(message.createdAt)}</span>
                            </div>
                        );
                    })}
                </div>
                <div className="space-y-2 border-t border-border p-3">
                    {attached && (
                        <p className="flex items-center gap-2 rounded-[var(--radius-control)] bg-muted px-2 py-1 ds-type-label text-foreground">
                            <MessageSquareText aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                            <span className="min-w-0 flex-1 truncate">Sobre a conversa com {attached.contactName}</span>
                            <Button type="button" variant="ghost" size="icon-sm" aria-label="Tirar a conversa da mensagem" onClick={onClearAttached}><X className="h-4 w-4" /></Button>
                        </p>
                    )}
                    <label htmlFor={`team-chat-input-${layout}`} className="sr-only">Mensagem para {label}</label>
                    <Textarea
                        id={`team-chat-input-${layout}`}
                        value={draft}
                        maxLength={TEAM_CHAT_LIMITS.content}
                        rows={2}
                        placeholder={attached ? 'Ex.: @equipe alguém consegue assumir esta?' : `Escreva para ${room === 'geral' ? 'a equipe' : label}`}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }}
                    />
                    <div className="flex items-center justify-between gap-2">
                        <span className="ds-type-label text-muted-foreground">Enter envia; Shift+Enter quebra a linha. Não registre informações clínicas.</span>
                        <Button type="button" size="sm" onClick={send} disabled={!draft.trim() || sending}>
                            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar
                        </Button>
                    </div>
                </div>
            </section>
        </div>
    );
}

interface TeamChatProps {
    userId: string;
    userName: string | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** A service conversation the next message points to ("Pedir ajuda"). */
    attached: { id: string; contactName: string } | null;
    onClearAttached: () => void;
    onOpenConversation: (conversationId: string) => void;
    /** A card's Assumir/Transferir changed this conversation. */
    onConversationChanged?: (conversationId: string) => void;
}

/**
 * Team chat button and side panel of the service inbox. The button shows
 * what is unread and turns red when someone called this person (an
 * @mention or a direct message).
 */
export function TeamChat({ userId, userName, open, onOpenChange, attached, onClearAttached, onOpenConversation, onConversationChanged }: TeamChatProps) {
    const data = useTeamChat(open);
    const [chosen, setChosen] = useState<TeamChatRoom>('geral');
    // "Pedir ajuda" always goes to the general room, where the whole team sees it.
    const room: TeamChatRoom = attached ? 'geral' : chosen;
    const { unread, total, calledMe, refresh } = useTeamChatSeen(userId, userName, data, open ? room : null);
    const changeRoom = (next: TeamChatRoom) => { refresh(); if (attached && next !== 'geral') onClearAttached(); setChosen(next); };
    const changeOpen = (next: boolean) => { refresh(); onOpenChange(next); };

    return (
        <>
            <Button type="button" variant="outline" size="sm" onClick={() => changeOpen(true)} aria-label={total ? `Chat da equipe, ${total} mensagens novas${calledMe ? ', chamaram você' : ''}` : 'Chat da equipe'}>
                <MessagesSquare className="h-4 w-4" /> Chat da equipe
                {total > 0 && (
                    <span aria-hidden="true" className={`flex items-center gap-0.5 rounded-full px-1.5 ds-type-label font-semibold ${calledMe ? 'bg-destructive text-destructive-foreground' : 'bg-primary text-primary-foreground'}`}>
                        {calledMe && <AtSign className="h-3 w-3" />}{total}
                    </span>
                )}
            </Button>
            <Sheet open={open} onOpenChange={changeOpen}>
                <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-md" data-qa-region="team-chat">
                    <SheetHeader className="border-b border-border p-4">
                        <SheetTitle>Chat da equipe</SheetTitle>
                        <SheetDescription>Só a equipe vê. Use @nome para chamar alguém, ou @equipe para todos. Não registre informações clínicas.</SheetDescription>
                    </SheetHeader>
                    <TeamChatPanel
                        userId={userId}
                        data={data}
                        unread={unread}
                        room={room}
                        onRoomChange={changeRoom}
                        layout="sheet"
                        attached={attached}
                        onClearAttached={onClearAttached}
                        onOpenConversation={(id) => { onOpenConversation(id); changeOpen(false); }}
                        onConversationChanged={onConversationChanged}
                    />
                </SheetContent>
            </Sheet>
        </>
    );
}
