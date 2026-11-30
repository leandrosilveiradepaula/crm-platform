'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Link2, Loader2, MessagesSquare, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { getTeamChat, postTeamMessage } from '@/app/(dashboard)/atendimento/team-chat-actions';
import { TEAM_CHAT_LIMITS, mentionParts, mentionsMember, type TeamChatMessage } from '@/config/team-chat';

const SEEN_KEY = (userId: string) => `team-chat-seen:${userId}`;
const readSeen = (userId: string) => { try { return window.localStorage.getItem(SEEN_KEY(userId)) || ''; } catch { return ''; } };
const writeSeen = (userId: string, value: string) => { try { window.localStorage.setItem(SEEN_KEY(userId), value); } catch { /* private mode */ } };

const time = (iso: string) => {
    const date = new Date(iso);
    const today = new Date().toDateString() === date.toDateString();
    return date.toLocaleString('pt-BR', today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

interface TeamChatProps {
    userId: string;
    userName: string | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** A service conversation the next message points to ("Pedir ajuda"). */
    attached: { id: string; contactName: string } | null;
    onClearAttached: () => void;
    onOpenConversation: (conversationId: string) => void;
}

/**
 * Internal chat of the team, in a side panel of the service inbox. It polls
 * while open (every 10 seconds) and checks for new messages every 30 seconds
 * while closed, so the button can show what is unread and who was called.
 */
export function TeamChat({ userId, userName, open, onOpenChange, attached, onClearAttached, onOpenConversation }: TeamChatProps) {
    const [messages, setMessages] = useState<TeamChatMessage[]>([]);
    const [members, setMembers] = useState<string[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [draft, setDraft] = useState('');
    const [sending, setSending] = useState(false);
    const [seen, setSeen] = useState('');
    const logRef = useRef<HTMLDivElement>(null);
    const lastRef = useRef<string | null>(null);

    useEffect(() => {
        let alive = true;
        const load = async () => {
            const result = await getTeamChat(lastRef.current);
            if (!alive || !result.success) return;
            setMembers(result.data.members);
            if (result.data.messages.length) {
                lastRef.current = result.data.messages[result.data.messages.length - 1].createdAt;
                setMessages((current) => {
                    const known = new Set(current.map((item) => item.id));
                    return [...current, ...result.data.messages.filter((item) => !known.has(item.id))].slice(-200);
                });
            }
            setLoaded(true);
        };
        void load();
        const timer = window.setInterval(load, open ? 10_000 : 30_000);
        return () => { alive = false; window.clearInterval(timer); };
    }, [open]);

    useEffect(() => {
        const sync = () => setSeen(readSeen(userId));
        sync();
        window.addEventListener('storage', sync);
        return () => window.removeEventListener('storage', sync);
    }, [userId]);

    const newest = messages[messages.length - 1]?.createdAt || '';
    useEffect(() => {
        if (!open || !newest) return;
        writeSeen(userId, newest);
        const log = logRef.current;
        if (log) log.scrollTop = log.scrollHeight;
    }, [open, newest, userId]);

    const unread = useMemo(() => messages.filter((item) => item.authorId !== userId && item.createdAt > (open ? newest : seen)), [messages, userId, seen, open, newest]);
    const calledMe = unread.some((item) => mentionsMember(item.content, userName));

    const send = async () => {
        if (!draft.trim() || sending) return;
        setSending(true);
        const result = await postTeamMessage(draft, attached?.id ?? null);
        setSending(false);
        if (!result.success) { toast.error(result.error); return; }
        setDraft('');
        onClearAttached();
        lastRef.current = result.data.createdAt;
        setMessages((current) => (current.some((item) => item.id === result.data.id) ? current : [...current, result.data]));
    };

    return (
        <>
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(true)} aria-label={unread.length ? `Chat da equipe, ${unread.length} mensagens novas${calledMe ? ', chamaram você' : ''}` : 'Chat da equipe'}>
                <MessagesSquare className="h-4 w-4" /> Chat da equipe
                {unread.length > 0 && (
                    <span aria-hidden="true" className={`flex items-center gap-0.5 rounded-full px-1.5 ds-type-label font-semibold ${calledMe ? 'bg-destructive text-destructive-foreground' : 'bg-primary text-primary-foreground'}`}>
                        {calledMe && <AtSign className="h-3 w-3" />}{unread.length}
                    </span>
                )}
            </Button>
            <Sheet open={open} onOpenChange={onOpenChange}>
                <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-md" data-qa-region="team-chat">
                    <SheetHeader className="border-b border-border p-4">
                        <SheetTitle>Chat da equipe</SheetTitle>
                        <SheetDescription>Só a equipe vê. Use @nome para chamar alguém, ou @equipe para todos. Não registre informações clínicas.</SheetDescription>
                    </SheetHeader>
                    <div ref={logRef} role="log" aria-label="Mensagens da equipe" tabIndex={0} className="focus-ring min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/30 p-4">
                        {!loaded && <p className="text-center ds-type-label text-muted-foreground">Carregando...</p>}
                        {loaded && messages.length === 0 && <p className="text-center ds-type-label text-muted-foreground">Nenhuma mensagem ainda. Combine aqui quem assume cada conversa.</p>}
                        {messages.map((message) => {
                            const mine = message.authorId === userId;
                            return (
                                <div key={message.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                                    <div className={`max-w-[85%] rounded-[var(--radius-panel)] border px-3 py-2 ${mine ? 'border-primary/30 bg-primary/10' : 'border-border bg-card'}`}>
                                        <p className="ds-type-label font-semibold text-foreground">{mine ? 'Você' : message.authorName}</p>
                                        <p className="whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">
                                            {mentionParts(message.content, members).map((part, index) => part.mention
                                                ? <strong key={index} className="font-semibold text-primary">{part.text}</strong>
                                                : <span key={index}>{part.text}</span>)}
                                        </p>
                                        {message.conversation && (
                                            <button type="button" onClick={() => { onOpenConversation(message.conversation!.id); onOpenChange(false); }}
                                                className="focus-ring mt-1 flex items-center gap-1 rounded-[var(--radius-control)] ds-type-label font-medium text-primary underline-offset-4 hover:underline">
                                                <Link2 aria-hidden="true" className="h-3.5 w-3.5" /> Conversa com {message.conversation.contactName}
                                            </button>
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
                                <Link2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                                <span className="min-w-0 flex-1 truncate">Sobre a conversa com {attached.contactName}</span>
                                <Button type="button" variant="ghost" size="icon-sm" aria-label="Tirar a conversa da mensagem" onClick={onClearAttached}><X className="h-4 w-4" /></Button>
                            </p>
                        )}
                        <label htmlFor="team-chat-input" className="sr-only">Mensagem para a equipe</label>
                        <Textarea
                            id="team-chat-input"
                            value={draft}
                            maxLength={TEAM_CHAT_LIMITS.content}
                            rows={2}
                            placeholder={attached ? 'Ex.: @equipe alguém consegue assumir esta?' : 'Escreva para a equipe'}
                            onChange={(event) => setDraft(event.target.value)}
                            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }}
                        />
                        <div className="flex items-center justify-between gap-2">
                            <span className="ds-type-label text-muted-foreground">Enter envia; Shift+Enter quebra a linha.</span>
                            <Button type="button" size="sm" onClick={send} disabled={!draft.trim() || sending}>
                                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar
                            </Button>
                        </div>
                    </div>
                </SheetContent>
            </Sheet>
        </>
    );
}
