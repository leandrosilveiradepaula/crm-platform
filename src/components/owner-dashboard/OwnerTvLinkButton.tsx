'use client';

import { useState } from 'react';
import { Copy, Link2, Loader2, Power, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { createOwnerTvLink, getOwnerTvLink, removeOwnerTvLink } from '@/app/painel/actions';
import type { OwnerTvLinkView } from '@/services/OwnerTvLinkService';

/**
 * "Link da TV": a link of the panel that opens without signing in, for the
 * TV of the clinic (the sign-in ends after 12 hours). Shown once when made;
 * making a new one or turning it off stops the old one.
 */
export function OwnerTvLinkButton() {
    const [open, setOpen] = useState(false);
    const [view, setView] = useState<OwnerTvLinkView | null>(null);
    const [link, setLink] = useState<string | null>(null);
    const [busy, setBusy] = useState<'load' | 'create' | 'remove' | null>(null);

    const toggle = async () => {
        if (open) { setOpen(false); return; }
        setOpen(true);
        if (view) return;
        setBusy('load');
        try { setView(await getOwnerTvLink()); } catch { toast.error('Não foi possível abrir agora.'); } finally { setBusy(null); }
    };
    const create = async () => {
        setBusy('create');
        try {
            const result = await createOwnerTvLink();
            if (!result.success) { toast.error(result.error); return; }
            setView(result.view);
            setLink(`${window.location.origin}/tv/${result.token}`);
        } catch { toast.error('Não foi possível criar o link agora.'); } finally { setBusy(null); }
    };
    const remove = async () => {
        setBusy('remove');
        try {
            const result = await removeOwnerTvLink();
            if (!result.success) { toast.error(result.error); return; }
            setView(result.view);
            setLink(null);
            toast.success('Link da TV desligado.');
        } catch { toast.error('Não foi possível desligar agora.'); } finally { setBusy(null); }
    };
    const copy = async () => {
        if (!link) return;
        try { await navigator.clipboard.writeText(link); toast.success('Link copiado.'); } catch { toast.error('Copie o link selecionando o texto.'); }
    };

    const buttonClass = 'focus-ring inline-flex items-center gap-[0.4em] rounded-[var(--radius-control)] border border-border bg-card px-[0.8em] py-[0.4em] text-[0.8em] font-semibold disabled:opacity-60';
    return (
        <div className="relative ml-[0.6em]" onClick={(event) => event.stopPropagation()}>
            <button type="button" className={buttonClass} aria-expanded={open} onClick={() => void toggle()}>
                <Link2 className="size-[1.1em]" aria-hidden /> Link da TV
            </button>
            {open && (
                <div role="dialog" aria-label="Link da TV" className="absolute right-0 top-full z-10 mt-2 w-[26rem] max-w-[90vw] space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4 text-left ds-type-body text-foreground shadow-[var(--shadow-card)]">
                    <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold">Link da TV</p>
                        <button type="button" className="focus-ring rounded-[var(--radius-control)] p-1 text-muted-foreground hover:text-foreground" aria-label="Fechar" onClick={() => setOpen(false)}><X className="h-4 w-4" /></button>
                    </div>
                    <p className="ds-type-label text-muted-foreground">Abre este painel sem login, só para ver. Use na TV da clínica, que assim não sai do painel. Quem tiver o link vê os números da clínica (sem nomes de pacientes).</p>
                    {busy === 'load' && <p className="flex items-center gap-2 ds-type-label text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>}
                    {link && (
                        <div className="space-y-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-2">
                            <p className="ds-type-label font-semibold">Copie agora: o link aparece só desta vez.</p>
                            <input readOnly value={link} aria-label="Link da TV" onFocus={(event) => event.target.select()}
                                className="w-full rounded-[var(--radius-control)] border border-border bg-background px-2 py-1 ds-type-label" />
                            <button type="button" className="focus-ring inline-flex items-center gap-1.5 rounded-[var(--radius-control)] bg-primary px-3 py-1.5 ds-type-label font-semibold text-primary-foreground" onClick={() => void copy()}>
                                <Copy className="h-4 w-4" aria-hidden /> Copiar link
                            </button>
                        </div>
                    )}
                    {view && !link && (
                        <p className="ds-type-label text-muted-foreground">
                            {view.active
                                ? `Link ligado${view.createdAt ? ` desde ${new Date(view.createdAt).toLocaleDateString('pt-BR')}` : ''}. Para ver o link de novo, crie outro (o antigo para de funcionar).`
                                : 'Nenhum link ligado.'}
                        </p>
                    )}
                    {view && (
                        <div className="flex flex-wrap gap-2">
                            <button type="button" disabled={busy !== null} className="focus-ring inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border px-3 py-1.5 ds-type-label font-semibold disabled:opacity-60" onClick={() => void create()}>
                                {busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : view.active ? <RefreshCw className="h-4 w-4" aria-hidden /> : <Link2 className="h-4 w-4" aria-hidden />}
                                {view.active ? 'Trocar link' : 'Criar link'}
                            </button>
                            {view.active && (
                                <button type="button" disabled={busy !== null} className="focus-ring inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border px-3 py-1.5 ds-type-label font-semibold disabled:opacity-60" onClick={() => void remove()}>
                                    {busy === 'remove' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" aria-hidden />} Desligar
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
