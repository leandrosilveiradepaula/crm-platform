'use client';

import { useEffect, useId, useState } from 'react';
import { clearAppointmentParticular, confirmAppointmentParticular, getAppointmentPlan, recordAppointmentToken } from '@/app/(dashboard)/agenda/appointment-plan-actions';
import { PATIENT_PLAN_LIMITS, type AppointmentPlanView } from '@/config/patient-health-plan';
import { Button } from '@/components/ui/button';

const reasonText = { monthly_limit: 'limite de sessões do mês', waiting_period: 'carência' } as const;

/** Plan rules of one appointment: token of the session, limit of the month and carência. For patients with a registered plan. */
export function AppointmentPlanPanel({ appointmentId }: { appointmentId: string }) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [version, setVersion] = useState(0);
    const [view, setView] = useState<AppointmentPlanView | null | undefined>(undefined);
    const [token, setToken] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        if (!open) return;
        let active = true;
        getAppointmentPlan(appointmentId).then((result) => {
            if (!active) return;
            if (result.success) { setView(result.value); setToken(result.value?.token ?? ''); setError(''); } else setError(result.error);
        }).catch(() => { if (active) setError('Não foi possível carregar o plano desta consulta.'); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [appointmentId, open, version]);

    const reload = () => { setLoading(true); setVersion((current) => current + 1); };
    const run = async (action: () => Promise<{ success: true } | { success: false; error: string }>) => {
        setBusy(true); setError('');
        try {
            const result = await action();
            if (!result.success) { setError(result.error); return; }
            reload();
        } catch { setError('Não foi possível concluir.'); } finally { setBusy(false); }
    };

    return (
        <div className="mt-2 border-t border-border pt-2 ds-type-label">
            <button type="button" className="focus-ring rounded-[var(--radius-control)] font-medium text-primary underline-offset-4 hover:underline"
                aria-expanded={open} onClick={() => { if (!open) reload(); setOpen((current) => !current); }}>
                {open ? 'Fechar plano de saúde' : 'Plano de saúde'}
            </button>
            {open && <div className="mt-2 space-y-2">
                {loading && <p role="status">Carregando…</p>}
                {view === null && !loading && <p className="text-muted-foreground">O paciente não tem plano cadastrado: atendimento particular.</p>}
                {view && <>
                    <p>{view.planName}{view.monthlyLimit ? ` · sessão ${view.sessionNumber} de ${view.monthlyLimit} no mês` : ''}{view.waitingUntil ? ` · carência até ${new Date(`${view.waitingUntil}T00:00:00`).toLocaleDateString('pt-BR')}` : ''}</p>
                    {view.particular && <div className="space-y-1">
                        <p className="font-medium text-foreground">Atendimento particular confirmado ({reasonText[view.particular]}). O valor e a cobrança seguem o particular.</p>
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => clearAppointmentParticular(appointmentId))}>Desfazer</Button>
                    </div>}
                    {view.pendencies.length > 0 && <ul className="space-y-1" role="alert">
                        {view.pendencies.map((item) => <li key={item.key} className="space-y-1">
                            <span className="text-warning-readable">{item.label}</span>
                            {item.decision && <Button type="button" size="sm" variant="outline" className="ml-2" disabled={busy}
                                onClick={() => { if (window.confirm('Confirmar que esta sessão será atendida como particular?')) void run(() => confirmAppointmentParticular(appointmentId, item.key)); }}>
                                Atender como particular
                            </Button>}
                        </li>)}
                    </ul>}
                    {!view.particular && view.requiresToken && <div className="space-y-1">
                        <label htmlFor={id} className="block text-muted-foreground">Token desta sessão</label>
                        <div className="flex flex-wrap gap-2">
                            <input id={id} className="h-9 w-48 rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-body" value={token} maxLength={PATIENT_PLAN_LIMITS.token}
                                disabled={busy} onChange={(event) => setToken(event.target.value)} />
                            <Button type="button" size="sm" variant="outline" disabled={busy || token.trim() === (view.token ?? '')} onClick={() => void run(() => recordAppointmentToken(appointmentId, token))}>Salvar token</Button>
                        </div>
                    </div>}
                    {view.pendencies.length === 0 && !view.particular && <p className="text-muted-foreground">Nenhuma pendência do plano nesta consulta.</p>}
                </>}
                {error && <p role="alert" className="text-destructive-readable">{error}</p>}
            </div>}
        </div>
    );
}
