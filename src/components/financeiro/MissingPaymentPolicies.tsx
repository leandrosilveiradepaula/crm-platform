'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { assignPaymentPolicy } from '@/app/(dashboard)/settings/payment-policy-actions';
import { formatPrice } from '@/config/scheduling';
import type { PaymentPolicy } from '@/services/PaymentPolicyService';

type Patient = { lead_id: string; patient_name: string; previous_method: string | null; openCount: number | null; totalCents: number | null };
export function MissingPaymentPolicies({ patients, total, page, canEdit, policies }: { patients: Patient[]; total: number; page: number; canEdit: boolean; policies: PaymentPolicy[] }) {
    const [expanded, setExpanded] = useState(true);
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState('');
    const router = useRouter();
    if (!total) return null;
    return <section className="space-y-2 rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4">
        <h2 role="alert" className="font-semibold">{total} {total === 1 ? 'paciente sem política de pagamento' : 'pacientes sem política de pagamento'}</h2>
        <p className="ds-type-label">Esses pacientes não geram cobrança mensal até receberem uma política. O pagamento antecipado da primeira consulta continua disponível.</p>
        <Button type="button" variant="outline" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Ocultar lista' : 'Mostrar lista'}</Button>
        {error && <p role="status">{error}</p>}
        {expanded && <><ul className="space-y-2">{patients.map((patient) => <li key={patient.lead_id} className="min-w-0 rounded-[var(--radius-control)] border border-border bg-card p-3">
            <strong className="[overflow-wrap:anywhere]">{patient.patient_name}</strong>
            <p className="ds-type-label">Texto anterior: {patient.previous_method || 'não informado'} · {patient.openCount === null ? 'Sessões indisponíveis' : `${patient.openCount} sessões em aberto ou revisão`} · {patient.totalCents === null ? 'Valor indisponível para conferência' : formatPrice(patient.totalCents / 100)}</p>
            {canEdit && <div className="mt-2 flex flex-wrap gap-2"><label htmlFor={`missing-${patient.lead_id}`} className="sr-only">Política de {patient.patient_name}</label>
                <select id={`missing-${patient.lead_id}`} className="focus-ring min-w-0 rounded-[var(--radius-control)] border border-border bg-background p-2" value={drafts[patient.lead_id] ?? ''} onChange={(event) => setDrafts({ ...drafts, [patient.lead_id]: event.target.value })}>
                    <option value="" disabled>Escolher política</option>{policies.filter((policy) => policy.active).map((policy) => <option key={policy.id} value={policy.id}>{policy.name}</option>)}
                </select><Button type="button" size="sm" disabled={!!busy || !drafts[patient.lead_id]} onClick={async () => { setBusy(patient.lead_id); setError(''); try { await assignPaymentPolicy(patient.lead_id, drafts[patient.lead_id]); router.refresh(); } catch { setError(`Não foi possível salvar a política de ${patient.patient_name}.`); } finally { setBusy(null); } }}>Salvar</Button></div>}
        </li>)}</ul><nav aria-label="Páginas de pacientes sem política" className="flex flex-wrap gap-2">
            {page > 1 && <Link href={`?policyPage=${page - 1}`}>Anterior</Link>}<span>Página {page} de {Math.ceil(total / 10)}</span>{page * 10 < total && <Link href={`?policyPage=${page + 1}`}>Próxima</Link>}
        </nav></>}
    </section>;
}
