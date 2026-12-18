'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CalendarCheck2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getLeadAttendance, type LeadAttendanceSummary } from '@/app/(dashboard)/leads/actions';

/**
 * "Frequência" on the patient record: how many sessions of the last 12
 * months the person came to, cancelled and missed, and the most common
 * reason. Shown only when the CRM has sessions of the person.
 */
export function LeadFrequency({ leadId, version = 0 }: { leadId: string; version?: number }) {
    const [summary, setSummary] = useState<LeadAttendanceSummary | null>(null);
    useEffect(() => {
        let active = true;
        getLeadAttendance(leadId).then((data) => { if (active) setSummary(data); }).catch(() => { if (active) setSummary(null); });
        return () => { active = false; };
    }, [leadId, version]);
    if (!summary) return null;
    const Icon = summary.risk ? AlertTriangle : CalendarCheck2;
    return (
        <div data-qa-region="lead-frequency" className={cn('flex items-start gap-3 rounded-[var(--radius-panel)] border p-3', summary.risk ? 'border-warning/50 bg-warning-subtle' : 'border-border bg-surface-subtle')}>
            <Icon className={cn('mt-0.5 size-5 shrink-0', summary.risk ? 'text-warning-readable' : 'text-muted-foreground')} aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <p className="ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">Frequência (12 meses)</p>
                <p className="ds-type-body font-semibold text-foreground">{summary.line}</p>
                {summary.frequency.topReason && <p className="ds-type-label text-muted-foreground">Motivo mais comum: {summary.frequency.topReason}</p>}
                {summary.online && (
                    <p className="ds-type-label text-muted-foreground">
                        {`Vinha presencial · ${summary.online.line}. `}
                        {summary.online.reason ? `Motivo: ${summary.online.reason}${summary.online.note ? ` (${summary.online.note})` : ''}.` : 'Motivo ainda não registrado (registre na tela Hoje).'}
                    </p>
                )}
                {summary.risk && <p className="ds-type-label font-medium text-warning-readable">Cancelou ou faltou em metade das sessões dos últimos 2 meses. Vale conversar com a pessoa.</p>}
            </div>
        </div>
    );
}
