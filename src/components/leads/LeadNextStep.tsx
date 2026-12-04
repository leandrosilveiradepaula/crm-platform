'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, CalendarDays, CircleCheckBig, ListTodo } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getLeadNextStepData } from '@/app/(dashboard)/leads/actions';
import { leadNextStep, type LeadNextStep as Step } from '@/config/lead-next-step';
import { formatSlotTime } from '@/config/scheduling';

const TONE: Record<Step['tone'], string> = {
    urgent: 'border-destructive/40 bg-destructive-subtle',
    todo: 'border-primary/40 bg-primary/5',
    ok: 'border-border bg-surface-subtle',
};

/** "Próximo passo": the one thing to do now for this person, with one button. */
export function LeadNextStep({ leadId, stageKind, onSchedule, version = 0 }: { leadId: string; stageKind: 'open' | 'won' | 'lost' | 'closed' | null; onSchedule: () => void; version?: number }) {
    const [step, setStep] = useState<Step | null | undefined>(undefined);
    useEffect(() => {
        let active = true;
        getLeadNextStepData(leadId).then((data) => {
            if (!active) return;
            setStep(data ? leadNextStep({
                stageKind, appointments: data.appointments, pendingTasks: data.tasks, format: (iso) => formatSlotTime(iso, data.timeZone),
            }) : null);
        }).catch(() => { if (active) setStep(null); });
        return () => { active = false; };
    }, [leadId, stageKind, version]);
    if (!step) return null;
    const Icon = step.tone === 'ok' ? CircleCheckBig : step.action === 'tasks' ? ListTodo : CalendarDays;
    return (
        <div data-qa-region="lead-next-step" className={cn('flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border p-3', TONE[step.tone])}>
            <Icon className={cn('size-5 shrink-0', step.tone === 'urgent' ? 'text-destructive-readable' : step.tone === 'ok' ? 'text-success-readable' : 'text-primary')} aria-hidden="true" />
            <div className="min-w-[10rem] flex-1">
                <p className="ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">Próximo passo</p>
                <p className="ds-type-body font-semibold text-foreground">{step.title}</p>
                {step.detail && <p className="ds-type-label text-muted-foreground">{step.detail}</p>}
            </div>
            {step.action === 'schedule' && <Button size="sm" onClick={onSchedule}><CalendarCheck className="h-4 w-4" /> Agendar</Button>}
            {step.action === 'agenda' && <Button asChild size="sm" variant="outline"><Link href="/agenda"><CalendarDays className="h-4 w-4" /> Abrir agenda</Link></Button>}
        </div>
    );
}
