'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { assignPaymentPolicy, getPatientPaymentPolicy } from '@/app/(dashboard)/settings/payment-policy-actions';
import { savePlanWeekday } from '@/app/(dashboard)/leads/payment-preference-actions';
import { formatPlanDate, planDayKind, planSummary, WEEKDAY_LABELS } from '@/config/payment-plan';
import { MonthlyDueDay } from './MonthlyDueDay';
import { MonthlyWhatsAppConsent } from './MonthlyWhatsAppConsent';
import { Button } from '@/components/ui/button';

export type PatientPlanState = Awaited<ReturnType<typeof getPatientPaymentPolicy>>;

const selectClass = 'focus-ring min-w-0 flex-1 rounded-[var(--radius-control)] border border-border bg-background p-2 ds-type-body text-foreground';

/** The patient's own weekday, for plans charged by weeks. */
function PlanWeekday({ leadId, saved, planDay, canEdit, onSaved }: {
    leadId: string; saved: number | null; planDay: number; canEdit: boolean; onSaved: () => void;
}) {
    const [draft, setDraft] = useState(saved === null ? '' : String(saved));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const save = async () => {
        setSaving(true); setError('');
        const result = await savePlanWeekday(leadId, draft === '' ? null : Number(draft))
            .catch(() => ({ success: false as const, error: 'Não foi possível salvar o dia da semana.' }));
        setSaving(false);
        if (result.success) onSaved(); else setError(result.error);
    };
    return <div className="space-y-2 border-b border-border py-2.5 ds-type-label">
        <label htmlFor={`plan-weekday-${leadId}`} className="block text-muted-foreground">Dia da cobrança deste paciente</label>
        <select id={`plan-weekday-${leadId}`} value={draft} disabled={saving || !canEdit} onChange={(event) => setDraft(event.target.value)} className={`${selectClass} w-full`}>
            <option value="">Usar o do plano ({WEEKDAY_LABELS[planDay - 1]})</option>
            {WEEKDAY_LABELS.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
        </select>
        {canEdit && <Button type="button" variant="outline" size="sm" disabled={saving || draft === (saved === null ? '' : String(saved))} onClick={() => void save()}>
            {saving ? 'Salvando…' : 'Salvar dia'}
        </Button>}
        {error && <p role="alert" className="text-destructive-readable">{error}</p>}
    </div>;
}

/**
 * Everything the record says about the patient's plan; without a plan, only the choice of one.
 * Before plans are activated, every legacy payment text is treated the same way.
 */
export function PatientPlanSection({ leadId, state, showDueDay, showWhatsApp, showLegacyMethod = true, onChanged }: {
    leadId: string; state: PatientPlanState; showDueDay: boolean; showWhatsApp: boolean; showLegacyMethod?: boolean; onChanged: () => void;
}) {
    const { plan } = state;
    const [draft, setDraft] = useState(state.policyId && plan ? state.policyId : '');
    const [busy, setBusy] = useState(false);
    const canChoose = state.active && state.canAssign && state.policies.length > 0;
    if (state.active && !plan && !canChoose) return null;
    const kind = plan ? planDayKind(plan.rule) : null;
    const assign = async () => {
        setBusy(true);
        try {
            await assignPaymentPolicy(leadId, draft);
            toast.success('Plano salvo.');
            onChanged();
        } catch { toast.error('Não foi possível salvar o plano.'); } finally { setBusy(false); }
    };
    if (!state.active) return <>
        {showLegacyMethod && state.legacyMethod && <p className="border-b border-border py-2.5 ds-type-body text-muted-foreground">Forma de pagamento: {state.legacyMethod}</p>}
        {showDueDay && <MonthlyDueDay leadId={leadId} />}
        {showWhatsApp && state.canAssign && <MonthlyWhatsAppConsent leadId={leadId} />}
    </>;
    return <>
        <div className="flex flex-wrap items-center gap-2 border-b border-border py-2.5">
            <label htmlFor={`patient-policy-${leadId}`} className="w-32 shrink-0 ds-type-body text-muted-foreground">Plano de pagamento</label>
            <select id={`patient-policy-${leadId}`} disabled={busy || !state.canAssign} value={draft} className={selectClass} onChange={(event) => setDraft(event.target.value)}>
                {!plan && <option value="" disabled>Escolher plano</option>}
                {state.policies.map((policy) => <option key={policy.id} value={policy.id}>{policy.name}</option>)}
            </select>
            {state.canAssign && <Button type="button" size="sm" disabled={busy || !draft || draft === state.policyId} onClick={() => void assign()}>Salvar</Button>}
        </div>
        {plan && <div className="space-y-1 border-b border-border py-2.5 ds-type-label">
            <p><span className="text-muted-foreground">Regra: </span>{planSummary(plan.rule)}</p>
            <p><span className="text-muted-foreground">Próxima cobrança: </span>
                {plan.next ? `${formatPlanDate(plan.next.date)}${plan.next.dueDate === plan.next.date ? '' : `, vence em ${formatPlanDate(plan.next.dueDate)}`}` : plan.event}
            </p>
            {state.canAssign && <p className="text-muted-foreground">A troca de plano vale a partir da próxima cobrança. As consultas em aberto continuam em aberto.</p>}
        </div>}
        {kind === 'month' && showDueDay && <MonthlyDueDay leadId={leadId} onSaved={onChanged} />}
        {plan && kind === 'week' && showDueDay && plan.rule.weekday && <PlanWeekday key={plan.weekday ?? 'plan'} leadId={leadId} saved={plan.weekday} planDay={plan.rule.weekday} canEdit={state.canAssign} onSaved={onChanged} />}
        {plan && showWhatsApp && state.canAssign && <MonthlyWhatsAppConsent leadId={leadId} />}
    </>;
}

export function PatientPaymentPolicy({ leadId, showDueDay = false, showWhatsApp = false, showLegacyMethod }: {
    leadId: string; showDueDay?: boolean; showWhatsApp?: boolean; showLegacyMethod?: boolean;
}) {
    const router = useRouter();
    const [state, setState] = useState<PatientPlanState | null>(null);
    const [failed, setFailed] = useState(false);
    const [version, setVersion] = useState(0);
    useEffect(() => {
        let alive = true;
        getPatientPaymentPolicy(leadId)
            .then((value) => { if (alive) { setState(value); setFailed(false); } })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [leadId, version]);
    if (failed) return <p role="alert">Não foi possível carregar o plano de pagamento.</p>;
    // Nothing is shown until we know what the patient has.
    if (!state) return null;
    return <PatientPlanSection key={state.policyId ?? 'none'} leadId={leadId} state={state} showDueDay={showDueDay} showWhatsApp={showWhatsApp} showLegacyMethod={showLegacyMethod}
        onChanged={() => { setVersion((value) => value + 1); router.refresh(); }} />;
}
