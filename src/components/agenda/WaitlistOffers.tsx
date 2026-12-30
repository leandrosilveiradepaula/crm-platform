'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Send, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getWaitlistOfferCandidates, sendWaitlistOffers } from '@/app/(dashboard)/agenda/actions';
import { formatSlotTime } from '@/config/scheduling';
import { OFFER_BLOCK_LABELS, WAITLIST_OFFER_MAX, type OfferCandidate, type OpenSlotView } from '@/config/waitlist';

const CHECK = 'mt-1 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Freed times that someone on the waiting list fits: the Recepção chooses who gets the offer. */
export function WaitlistOffers({ slots, timeZone, onChanged }: { slots: OpenSlotView[] | null | undefined; timeZone: string; onChanged: () => void }) {
    const [offering, setOffering] = useState<OpenSlotView | null>(null);
    if (!slots?.length) return null;
    return (
        <section id="vagas-abertas" aria-labelledby="agenda-open-slots" data-qa-region="agenda-open-slots" className="scroll-mt-20 rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)]">
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-3 pt-4">
                <h2 id="agenda-open-slots" className="ds-type-section-title font-semibold text-foreground">Vagas abertas</h2>
                <span className="ds-type-label text-muted-foreground">Horários que ficaram livres e que alguém da lista de espera aceitaria</span>
            </header>
            <ul>
                {slots.map((slot) => (
                    <li key={slot.id} className="flex flex-col gap-2 border-t border-border px-4 py-3 md:flex-row md:items-center md:justify-between">
                        <div className="min-w-0 space-y-0.5">
                            <p className="ds-type-body font-semibold text-foreground">{formatSlotTime(slot.start, timeZone)}</p>
                            <p className="ds-type-label text-muted-foreground">
                                {slot.professionalName}{slot.serviceName ? ` · ${slot.serviceName}` : ''} · {slot.fits} {slot.fits === 1 ? 'pessoa cabe' : 'pessoas cabem'}
                            </p>
                        </div>
                        <Button type="button" size="sm" className="shrink-0" onClick={() => setOffering(slot)}><Ticket className="h-4 w-4" /> Oferecer a vaga</Button>
                    </li>
                ))}
            </ul>
            {offering && <OfferDialog slot={offering} timeZone={timeZone} onClose={() => { setOffering(null); onChanged(); }} />}
        </section>
    );
}

function OfferDialog({ slot, timeZone, onClose }: { slot: OpenSlotView; timeZone: string; onClose: () => void }) {
    const [candidates, setCandidates] = useState<OfferCandidate[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [chosen, setChosen] = useState<string[]>([]);
    const [sending, setSending] = useState(false);
    const [results, setResults] = useState<Array<{ leadName: string; ok: boolean; message?: string }> | null>(null);

    useEffect(() => {
        let current = true;
        void getWaitlistOfferCandidates(slot.id).then((result) => {
            if (!current) return;
            if (!result.success) { setError(result.error); return; }
            setCandidates(result.candidates);
            // Arrival order: the first people who can receive it are already marked.
            setChosen(result.candidates.filter((item) => !item.block).slice(0, WAITLIST_OFFER_MAX).map((item) => item.entryId));
        }).catch(() => { if (current) setError('Não foi possível carregar a lista.'); });
        return () => { current = false; };
    }, [slot.id]);

    const toggle = (entryId: string) => setChosen((list) => list.includes(entryId) ? list.filter((id) => id !== entryId) : list.length >= WAITLIST_OFFER_MAX ? list : [...list, entryId]);
    const send = async () => {
        setSending(true);
        const result = await sendWaitlistOffers(slot.id, chosen).catch(() => ({ ok: false as const, message: 'Não foi possível enviar agora.' }));
        setSending(false);
        if (!result.ok) { toast.error(result.message); return; }
        setResults(result.results);
        const sent = result.results.filter((item) => item.ok).length;
        if (sent) toast.success(`${sent === 1 ? 'Oferta enviada' : `${sent} ofertas enviadas`}. Quem tocar primeiro fica com a vaga.`);
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Oferecer a vaga</DialogTitle>
                    <DialogDescription>
                        {formatSlotTime(slot.start, timeZone)} com {slot.professionalName}. A mensagem diz só o dia e o horário. O horário não fica reservado: quem aceitar primeiro é agendado.
                    </DialogDescription>
                </DialogHeader>
                {error ? <p role="alert" className="ds-type-label text-destructive">{error}</p>
                    : candidates === null ? <p role="status" className="ds-type-label text-muted-foreground">Carregando...</p>
                    : results ? (
                        <ul className="space-y-1.5" aria-label="Resultado do envio">
                            {results.map((item, index) => (
                                <li key={index} className={`ds-type-body ${item.ok ? 'text-success-readable' : 'text-destructive'}`}>
                                    {item.leadName}: {item.ok ? 'oferta enviada' : item.message}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <>
                            <p className="ds-type-label text-muted-foreground">Quem chegou antes aparece primeiro. Escolha até {WAITLIST_OFFER_MAX} pessoas.</p>
                            <ul className="max-h-80 space-y-1 overflow-y-auto">
                                {candidates.map((item) => {
                                    const checked = chosen.includes(item.entryId);
                                    const disabled = Boolean(item.block) || sending || (!checked && chosen.length >= WAITLIST_OFFER_MAX);
                                    return (
                                        <li key={item.entryId}>
                                            <label className="flex items-start gap-2 rounded-[var(--radius-control)] px-2 py-1.5 hover:bg-muted/50">
                                                <input type="checkbox" className={CHECK} checked={checked} disabled={disabled} onChange={() => toggle(item.entryId)} />
                                                <span className="min-w-0">
                                                    <span className="block ds-type-body font-medium text-foreground">{item.leadName}</span>
                                                    <span className="block ds-type-label text-muted-foreground">{item.block ? OFFER_BLOCK_LABELS[item.block] : item.preference || 'Pode receber a oferta'}</span>
                                                </span>
                                            </label>
                                        </li>
                                    );
                                })}
                            </ul>
                        </>
                    )}
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={onClose}>{results ? 'Fechar' : 'Cancelar'}</Button>
                    {!results && (
                        <Button type="button" disabled={sending || chosen.length === 0 || candidates === null} onClick={() => void send()}>
                            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar oferta{chosen.length ? ` (${chosen.length})` : ''}
                        </Button>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
