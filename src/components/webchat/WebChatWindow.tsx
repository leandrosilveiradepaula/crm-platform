'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { WEBCHAT_LIMITS, type WebChatMessage } from '@/config/webchat';

const storageKey = (chatKey: string) => `webchat:${chatKey}`;

function newToken(): string {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The visitor's token for this chat, kept in this browser so the conversation survives a reload. */
function visitorToken(chatKey: string): string {
    try {
        const saved = window.localStorage.getItem(storageKey(chatKey));
        if (saved && /^[A-Za-z0-9_-]{32,128}$/.test(saved)) return saved;
        const token = newToken();
        window.localStorage.setItem(storageKey(chatKey), token);
        return token;
    } catch {
        return newToken();
    }
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

interface WebChatWindowProps {
    chatKey: string;
    title: string;
    greeting: string;
    organizationName: string;
    askPhone: boolean;
}

/** Chat do site, as the visitor sees it. Polls for answers every 4 seconds while open. */
export function WebChatWindow({ chatKey, title, greeting, organizationName, askPhone }: WebChatWindowProps) {
    const [token, setToken] = useState<string | null>(null);
    const [messages, setMessages] = useState<WebChatMessage[]>([]);
    const [draft, setDraft] = useState('');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [website, setWebsite] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const logRef = useRef<HTMLDivElement>(null);
    const lastRef = useRef<string | null>(null);

    // The token comes from this browser's storage, which only exists after mounting.
    useEffect(() => { queueMicrotask(() => setToken(visitorToken(chatKey))); }, [chatKey]);

    const merge = useCallback((incoming: WebChatMessage[]) => {
        if (!incoming.length) return;
        lastRef.current = incoming[incoming.length - 1].at;
        setMessages((current) => {
            const known = new Set(current.map((item) => item.id));
            return [...current, ...incoming.filter((item) => !known.has(item.id))];
        });
    }, []);

    useEffect(() => {
        if (!token) return;
        let alive = true;
        const load = async () => {
            const query = lastRef.current ? `?after=${encodeURIComponent(lastRef.current)}` : '';
            const response = await fetch(`/api/webchat/${chatKey}${query}`, { headers: { 'x-webchat-token': token }, cache: 'no-store' }).catch(() => null);
            if (!alive || !response?.ok) return;
            const body = await response.json().catch(() => null) as { messages?: WebChatMessage[] } | null;
            if (body?.messages) merge(body.messages);
        };
        void load();
        const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 4_000);
        return () => { alive = false; window.clearInterval(timer); };
    }, [token, chatKey, merge]);

    useEffect(() => {
        const log = logRef.current;
        if (log) log.scrollTop = log.scrollHeight;
    }, [messages.length, sending]);

    const started = messages.length > 0;
    const send = async () => {
        const text = draft.trim();
        if (!text || !token || sending) return;
        setSending(true);
        setError(null);
        const response = await fetch(`/api/webchat/${chatKey}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-webchat-token': token },
            body: JSON.stringify({ text, name: started ? undefined : name, phone: started ? undefined : phone, website, after: lastRef.current }),
        }).catch(() => null);
        setSending(false);
        const body = await response?.json().catch(() => null) as { messages?: WebChatMessage[]; error?: string } | null;
        if (!response?.ok) { setError(body?.error && body.error.length > 12 ? body.error : 'Não foi possível enviar. Tente de novo.'); return; }
        setDraft('');
        if (body?.messages) merge(body.messages);
    };

    return (
        <main className="flex h-dvh flex-col bg-background text-foreground" data-qa-region="webchat">
            <header className="border-b border-border bg-primary px-4 py-3 text-primary-foreground">
                <h1 className="ds-type-body font-semibold">{title}</h1>
                {organizationName && <p className="ds-type-label">{organizationName}</p>}
            </header>
            <div ref={logRef} role="log" aria-label="Mensagens" aria-live="polite" tabIndex={0} className="focus-ring min-h-0 flex-1 space-y-2 overflow-y-auto bg-muted/30 p-3">
                <div className="max-w-[85%] rounded-[var(--radius-panel)] border border-border bg-card px-3 py-2">
                    <p className="whitespace-pre-wrap ds-type-body text-foreground">{greeting}</p>
                </div>
                {messages.map((message) => {
                    const mine = message.from === 'visitor';
                    return (
                        <div key={message.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                            <div className={`max-w-[85%] rounded-[var(--radius-panel)] border px-3 py-2 ${mine ? 'border-primary/30 bg-primary/10' : 'border-border bg-card'}`}>
                                {!mine && <p className="ds-type-label font-semibold text-foreground">{message.from === 'team' ? 'Equipe' : 'Assistente virtual'}</p>}
                                <p className="whitespace-pre-wrap ds-type-body text-foreground [overflow-wrap:anywhere]">{message.text}</p>
                            </div>
                            <span className="mt-0.5 ds-type-label text-muted-foreground">{time(message.at)}</span>
                        </div>
                    );
                })}
                {sending && <p className="flex items-center gap-1 ds-type-label text-muted-foreground"><Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> Enviando…</p>}
            </div>
            <form className="space-y-2 border-t border-border bg-card p-3" onSubmit={(event) => { event.preventDefault(); void send(); }}>
                {!started && (
                    <div className={`grid gap-2 ${askPhone ? 'sm:grid-cols-2' : ''}`}>
                        <div>
                            <label htmlFor="webchat-name" className="ds-type-label font-medium text-foreground">Seu nome</label>
                            <Input id="webchat-name" value={name} maxLength={WEBCHAT_LIMITS.name} autoComplete="name" onChange={(event) => setName(event.target.value)} />
                        </div>
                        {askPhone && (
                            <div>
                                <label htmlFor="webchat-phone" className="ds-type-label font-medium text-foreground">WhatsApp (opcional)</label>
                                <Input id="webchat-phone" value={phone} maxLength={WEBCHAT_LIMITS.phone} inputMode="tel" autoComplete="tel" onChange={(event) => setPhone(event.target.value)} />
                            </div>
                        )}
                    </div>
                )}
                <div aria-hidden="true" className="hidden">
                    <label htmlFor="webchat-website">Site</label>
                    <input id="webchat-website" tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
                </div>
                <label htmlFor="webchat-text" className="sr-only">Sua mensagem</label>
                <Textarea id="webchat-text" value={draft} rows={2} maxLength={WEBCHAT_LIMITS.text} placeholder="Escreva sua mensagem"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} />
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <div className="flex items-center justify-between gap-2">
                    <p className="ds-type-label text-muted-foreground">Não envie informações de saúde por aqui.</p>
                    <Button type="submit" size="sm" disabled={!draft.trim() || !token || sending}><Send /> Enviar</Button>
                </div>
            </form>
        </main>
    );
}
