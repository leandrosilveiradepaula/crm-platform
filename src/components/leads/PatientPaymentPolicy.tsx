'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { assignPaymentPolicy, getPatientPaymentPolicy } from '@/app/(dashboard)/settings/payment-policy-actions';
import { MonthlyDueDay } from './MonthlyDueDay';
import { MonthlyWhatsAppConsent } from './MonthlyWhatsAppConsent';
import { hasMonthlyPlan } from '@/config/payment';
import { Button } from '@/components/ui/button';

export function MonthlyPlanFields({ leadId, monthly, showDueDay, showWhatsApp }: { leadId: string; monthly: boolean; showDueDay: boolean; showWhatsApp: boolean }) {
    if (!monthly) return null;
    return <>{showDueDay && <MonthlyDueDay leadId={leadId} />}{showWhatsApp && <MonthlyWhatsAppConsent leadId={leadId} />}</>;
}

export function PatientPaymentPolicy({ leadId, legacy, showDueDay = false, showWhatsApp = false }: { leadId: string; legacy?: string | null; showDueDay?: boolean; showWhatsApp?: boolean }) {
    const router = useRouter();
    const [state, setState] = useState<Awaited<ReturnType<typeof getPatientPaymentPolicy>> | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState('');
    useEffect(() => { let alive = true; getPatientPaymentPolicy(leadId).then((value) => { if (alive) { setState(value); setDraft(value.policyId ?? ''); } }).catch(() => { if (alive) setFailed(true); }); return () => { alive = false; }; }, [leadId]);
    if (failed) return <p role="alert">Não foi possível carregar a política de pagamento.</p>;
    if (!state) return <p role="status">Carregando política…</p>;
    if (!state.active) return <>{legacy && <p className="border-b border-border py-2.5 ds-type-body text-muted-foreground">Forma de pagamento: {legacy}</p>}<MonthlyPlanFields leadId={leadId} monthly={hasMonthlyPlan({ policiesActive: false, method: legacy })} showDueDay={showDueDay} showWhatsApp={showWhatsApp} /></>;
    const selected = state.policies.find((policy) => policy.id === state.policyId && policy.active);
    return <><div className="flex flex-wrap items-center gap-2 border-b border-border py-2.5">
        <label htmlFor={`patient-policy-${leadId}`} className="w-32 shrink-0 ds-type-body text-muted-foreground">Política de pagamento</label>
        <select id={`patient-policy-${leadId}`} disabled={busy || !state.canAssign} value={draft} className="focus-ring min-w-0 flex-1 rounded-[var(--radius-control)] border border-border bg-background p-2 ds-type-body"
            onChange={(event) => setDraft(event.target.value)}>
            {!state.policyId && <option value="" disabled>Sem política</option>}{state.policies.filter((policy) => policy.active).map((policy) => <option key={policy.id} value={policy.id}>{policy.name}</option>)}
        </select>
        {state.canAssign && <Button type="button" size="sm" disabled={busy || !draft || draft === state.policyId} onClick={async () => { setBusy(true); try { await assignPaymentPolicy(leadId, draft); setState({ ...state, policyId: draft }); router.refresh(); toast.success('Política salva.'); } catch { toast.error('Não foi possível salvar a política.'); } finally { setBusy(false); } }}>Salvar</Button>}
    </div>{state.canAssign && <p className="ds-type-label text-muted-foreground">A troca vale a partir da próxima cobrança. As consultas em aberto continuam em aberto.</p>}<MonthlyPlanFields leadId={leadId} monthly={hasMonthlyPlan({ policiesActive: true, trigger: selected?.trigger_kind })} showDueDay={showDueDay} showWhatsApp={showWhatsApp} /></>;
}
