'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, MessageSquareText, Search, X } from 'lucide-react';
import { ThemeInput } from '@/components/ui/theme/ThemeComponents';
import { getQuickReplies } from '@/app/(dashboard)/atendimento/actions';
import { filterQuickReplies, type QuickReply } from '@/config/quick-replies';

/**
 * "Respostas prontas" in the composer: the answers the organization set up
 * for the assistant, searchable; picking one puts it in the message box to
 * be reviewed before sending. Loaded once, on first open.
 */
export function QuickReplyPicker({ onPick, disabled }: { onPick: (text: string) => void; disabled?: boolean }) {
    const [open, setOpen] = useState(false);
    const [replies, setReplies] = useState<QuickReply[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [query, setQuery] = useState('');
    const searchRef = useRef<HTMLInputElement>(null);
    const panelId = useId();

    useEffect(() => {
        if (!open) return;
        searchRef.current?.focus();
        if (replies !== null) return;
        let active = true;
        getQuickReplies()
            .then((list) => { if (active) setReplies(list); })
            .catch(() => { if (active) { setFailed(true); setReplies([]); } });
        return () => { active = false; };
    }, [open, replies]);

    const shown = useMemo(() => filterQuickReplies(replies ?? [], query), [replies, query]);

    const pick = (reply: QuickReply) => {
        onPick(reply.text);
        setOpen(false);
        setQuery('');
    };

    return (
        <>
            <button
                type="button"
                disabled={disabled}
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOpen((value) => !value)}
                className={`focus-ring ml-auto flex items-center gap-1.5 rounded-full px-2.5 py-1 ds-type-label font-semibold disabled:opacity-50 ${open ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
            >
                <MessageSquareText aria-hidden="true" className="h-3.5 w-3.5" /> Respostas prontas
            </button>
            {open && (
                <div id={panelId} role="region" aria-label="Respostas prontas" className="basis-full space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-2"
                    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } }}>
                    <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <label htmlFor={`${panelId}-search`} className="sr-only">Buscar resposta pronta</label>
                            <ThemeInput id={`${panelId}-search`} ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar: valor, endereço, convênio..." className="h-9 pl-8" />
                        </div>
                        <button type="button" aria-label="Fechar respostas prontas" onClick={() => setOpen(false)} className="focus-ring rounded-[var(--radius-control)] p-1.5 text-muted-foreground hover:bg-muted">
                            <X aria-hidden="true" className="h-4 w-4" />
                        </button>
                    </div>
                    {replies === null ? (
                        <p role="status" className="flex items-center gap-2 p-2 ds-type-label text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Carregando...</p>
                    ) : replies.length === 0 ? (
                        <p role="status" className="p-2 ds-type-label text-muted-foreground">
                            {failed ? 'Não foi possível carregar as respostas prontas.' : 'Nenhuma resposta pronta ainda. Elas vêm das respostas prontas, unidades, convênios, serviços e horário em '}
                            {!failed && <Link href="/assistente?area=knowledge" className="font-medium text-primary underline-offset-4 hover:underline">Agente de IA, Base de conhecimento</Link>}
                            {!failed && '.'}
                        </p>
                    ) : shown.length === 0 ? (
                        <p role="status" className="p-2 ds-type-label text-muted-foreground">Nada encontrado para &quot;{query}&quot;.</p>
                    ) : (
                        <ul className="max-h-56 space-y-1 overflow-y-auto">
                            {shown.map((reply) => (
                                <li key={reply.id}>
                                    <button type="button" onClick={() => pick(reply)} className="focus-ring w-full rounded-[var(--radius-control)] px-2 py-1.5 text-left hover:bg-muted">
                                        <span className="flex items-baseline justify-between gap-2">
                                            <span className="min-w-0 truncate ds-type-body font-medium text-foreground">{reply.title}</span>
                                            <span className="shrink-0 ds-type-label text-muted-foreground">{reply.group}</span>
                                        </span>
                                        <span className="line-clamp-2 block whitespace-pre-line ds-type-label text-muted-foreground">{reply.text}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </>
    );
}
