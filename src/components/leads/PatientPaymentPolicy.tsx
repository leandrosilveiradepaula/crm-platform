'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { assignPaymentPolicy, getPatientPaymentPolicy } from '@/app/(dashboard)/settings/payment-policy-actions';
import { MonthlyDueDay } from './MonthlyDueDay';

export function PatientPaymentPolicy({ leadId, legacy, showDueDay = false }: { leadId: string; legacy?: string | null; showDueDay?: boolean }) {
    const router = useRouter();
    const [state, setState] = useState<Awaited<ReturnType<typeof getPatientPaymentPolicy>> | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    useEffect(() => { let alive = true; getPatientPaymentPolicy(leadId).then((value) => { if (alive) setState(value); }).catch(() => { if (alive) setFailed(true); }); return () => { alive = false; }; }, [leadId]);
    if (failed) return <p role="alert">Não foi possível carregar a política de pagamento.</p>;
    if (!state) return <p role="status">Carregando política…</p>;
    if (!state.active) return <>{legacy && <p className="border-b border-border py-2.5 ds-type-body text-muted-foreground">Forma de pagamento: {legacy}</p>}{showDueDay && <MonthlyDueDay leadId={leadId} />}</>;
    const selected = state.policies.find((policy) => policy.id === state.policyId && policy.active);
    return <><div className="flex flex-wrap items-center gap-2 border-b border-border py-2.5">
        <label htmlFor={`patient-policy-${leadId}`} className="w-32 shrink-0 ds-type-body text-muted-foreground">Política de pagamento</label>
        <select id={`patient-policy-${leadId}`} disabled={busy} value={state.policyId ?? ''} className="focus-ring min-w-0 flex-1 rounded-[var(--radius-control)] border border-border bg-background p-2 ds-type-body"
            onChange={async (event) => { const policyId = event.target.value || null; setBusy(true); try { await assignPaymentPolicy(leadId, policyId); setState({ ...state, policyId }); router.refresh(); toast.success('Política salva.'); } catch { toast.error('Não foi possível salvar a política.'); } finally { setBusy(false); } }}>
            <option value="">Sem política</option>{state.policies.filter((policy) => policy.active).map((policy) => <option key={policy.id} value={policy.id}>{policy.name}</option>)}
        </select>
    </div>{showDueDay && selected?.trigger_kind === 'monthly' && <MonthlyDueDay leadId={leadId} defaultDay={selected.monthly_day ?? 5} />}</>;
}
