'use client';

import { Ban } from 'lucide-react';
import { blockPeriodLabel, type AgendaBlockView } from '@/config/agenda-blocks';

/**
 * Periods the professionals closed that touch one day, as a quiet line:
 * the reception sees why a professional has no free time there.
 */
export function AgendaClosedTimes({ blocks, from, to, timeZone, professional }: {
    blocks: readonly AgendaBlockView[] | undefined; from: number; to: number; timeZone: string; professional: string | null;
}) {
    const shown = (blocks ?? []).filter((block) => Date.parse(block.start) < to && Date.parse(block.end) > from && (!professional || block.professionalId === professional));
    if (!shown.length) return null;
    return (
        <ul aria-label="Horários fechados" className="flex flex-wrap gap-1.5">
            {shown.map((block) => (
                <li key={block.id} className="flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 ds-type-label text-muted-foreground">
                    <Ban aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    <span><span className="font-semibold text-foreground">{block.professionalName}</span> fechou {blockPeriodLabel(block, timeZone)}{block.reason ? ` · ${block.reason}` : ''}</span>
                </li>
            ))}
        </ul>
    );
}
