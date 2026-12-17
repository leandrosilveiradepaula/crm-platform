'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { resolveClosedAgendaWarning, type ClosedAgendaWarnings as Warnings } from '@/app/(dashboard)/hoje/closed-agenda-actions';
import { blockPeriodLabel, conflictLabel } from '@/config/agenda-blocks';

/**
 * "Horário fechado com paciente marcado": a professional closed time where
 * patients were already booked. Nobody is cancelled on their own; the
 * reception reschedules or tells them, then marks it as done.
 */
export function ClosedAgendaWarnings({ warnings }: { warnings: Warnings }) {
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    if (!warnings.blocks.length) return null;

    const resolve = async (blockId: string) => {
        setBusy(blockId);
        const result = await resolveClosedAgendaWarning(blockId).catch(() => ({ success: false as const, error: 'Não foi possível salvar. Tente de novo.' }));
        setBusy(null);
        if (!result.success) { toast.error(result.error); return; }
        toast.success('Aviso resolvido.');
        router.refresh();
    };

    return (
        <section aria-labelledby="today-closed-agenda" data-qa-region="today-closed-agenda"
            className="mb-4 space-y-2 rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4">
            <h2 id="today-closed-agenda" className="flex items-center gap-2 ds-type-section-title font-semibold text-foreground">
                <AlertTriangle aria-hidden="true" className="h-5 w-5 text-warning-readable" />
                Profissional fechou horário com paciente marcado
            </h2>
            <p className="ds-type-label text-muted-foreground">Ninguém foi desmarcado. Remarque ou avise o paciente e depois toque em “Já resolvi”.</p>
            <ul className="space-y-2">
                {warnings.blocks.map((block) => (
                    <li key={block.id} className="flex flex-wrap items-start justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
                        <div className="min-w-0 space-y-1">
                            <p className="ds-type-body font-semibold text-foreground">
                                {block.professionalName} · {blockPeriodLabel(block, warnings.timeZone)}{block.reason ? ` · ${block.reason}` : ''}
                            </p>
                            <ul className="ds-type-label text-muted-foreground">
                                {block.conflicts.map((item) => (
                                    <li key={`${item.start}-${item.name}`}>
                                        {conflictLabel(item.start, warnings.timeZone)} · {item.leadId
                                            ? <Link href={`/atendimento?lead=${item.leadId}`} className="font-medium text-primary underline-offset-4 hover:underline">{item.name}</Link>
                                            : item.name}
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={busy === block.id} onClick={() => void resolve(block.id)}>
                            {busy === block.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Já resolvi
                        </Button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
