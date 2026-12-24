'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getPlanPendencies } from '@/app/(dashboard)/agenda/appointment-plan-actions';
import type { PlanPendingItem } from '@/config/patient-health-plan';
import { usePermissions } from '@/hooks/usePermissions';

const when = (iso: string) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

/** Consultations with plan pendencies (token, limit, carência, missing data). Only for those who can edit patients. */
export function PlanPendingPanel() {
    const { can } = usePermissions();
    const allowed = can('leads:edit');
    const [open, setOpen] = useState(false);
    const [items, setItems] = useState<PlanPendingItem[] | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!allowed || !open) return;
        let active = true;
        getPlanPendencies().then((result) => {
            if (!active) return;
            if (result.success) { setItems(result.value); setError(''); } else setError(result.error);
        }).catch(() => { if (active) setError('Não foi possível carregar as pendências dos planos.'); });
        return () => { active = false; };
    }, [allowed, open]);

    if (!allowed) return null;
    return (
        <section aria-label="Pendências dos planos de saúde" className="rounded-[var(--radius-panel)] border border-border bg-card p-3 ds-type-label">
            <button type="button" className="focus-ring rounded-[var(--radius-control)] font-medium text-primary underline-offset-4 hover:underline" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
                {open ? 'Fechar pendências dos planos de saúde' : 'Pendências dos planos de saúde'}
            </button>
            {open && <div className="mt-2 space-y-2">
                {!items && !error && <p role="status">Carregando…</p>}
                {items && items.length === 0 && <p className="text-muted-foreground">Nenhuma pendência nas consultas de duas semanas atrás até 30 dias à frente.</p>}
                {items && items.length > 0 && <ul className="divide-y divide-border">
                    {items.map((item) => <li key={item.appointmentId} className="space-y-1 py-2">
                        <p className="ds-type-body font-medium text-foreground">
                            <Link className="underline-offset-4 hover:underline" href={`/leads?lead=${item.patientId}`}>{item.patientName}</Link>
                            <span className="font-normal text-muted-foreground"> · {when(item.start)} · {item.serviceName} · {item.planName}</span>
                        </p>
                        <ul className="list-inside list-disc text-warning-readable">{item.pendencies.map((pendency) => <li key={pendency.key}>{pendency.label}</li>)}</ul>
                    </li>)}
                </ul>}
                {items && items.length > 0 && <p className="text-metadata-ui text-muted-foreground">Abra a consulta e o painel “Plano de saúde” para registrar o token ou confirmar o atendimento particular; os dados do paciente ficam na ficha.</p>}
                {error && <p role="alert" className="text-destructive-readable">{error}</p>}
            </div>}
        </section>
    );
}
