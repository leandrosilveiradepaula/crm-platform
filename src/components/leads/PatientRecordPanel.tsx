'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getPatientRecord, type PatientRecord } from '@/app/(dashboard)/leads/patient-record-actions';
import { PatientPackages } from '@/components/leads/PatientPackages';
import { formatPrice } from '@/config/scheduling';
import { LEDGER_METHOD_LABEL } from '@/services/PaymentLedgerService';

const STATUS: Record<string, string> = { confirmed: 'Marcado', cancelled: 'Cancelado', completed: 'Realizado', pending: 'Pendente' };
const ATTENDANCE: Record<string, string> = { attended: 'Veio', no_show: 'Faltou' };

/** Agenda of the patient and, for the roles that may see it, the financial side. */
export function PatientRecordPanel({ leadId, part }: { leadId: string; part: 'agenda' | 'finance' }) {
    const [state, setState] = useState<{ loading: boolean; record: PatientRecord | null; error: string | null }>({ loading: true, record: null, error: null });
    useEffect(() => {
        let active = true;
        getPatientRecord(leadId).then((result) => {
            if (active) setState(result.ok ? { loading: false, record: result.record, error: null } : { loading: false, record: null, error: result.error });
        }).catch(() => { if (active) setState({ loading: false, record: null, error: 'Não foi possível carregar a ficha do paciente.' }); });
        return () => { active = false; };
    }, [leadId]);
    const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    if (state.loading) return <p className="ds-type-label text-muted-foreground">Carregando…</p>;
    if (state.error || !state.record) return <p role="alert" className="ds-type-label text-destructive-readable">{state.error}</p>;
    const { agenda, finance } = state.record;

    if (part === 'agenda') {
        return !agenda.length ? <p className="ds-type-label text-muted-foreground">Nenhuma consulta registrada para este paciente.</p>
            : <ul aria-label="Consultas do paciente" className="space-y-2">
                {agenda.map((item) => <li key={item.id} className="rounded-[var(--radius-control)] border border-border bg-card p-3 ds-type-label">
                    <p className="font-medium text-foreground">{date.format(new Date(item.startsAt))} · {item.serviceName}</p>
                    <p className="text-muted-foreground">{item.professionalName} · {STATUS[item.status] ?? item.status}{item.attendance && ` · ${ATTENDANCE[item.attendance] ?? item.attendance}`}{item.modality && ` · ${item.modality === 'online' ? 'Online' : 'Presencial'}`}</p>
                </li>)}
            </ul>;
    }
    if (!finance) return <p className="ds-type-label text-muted-foreground">Seu perfil não vê os dados financeiros.</p>;
    return <div className="space-y-3">
        <p className="ds-type-label"><Link className="text-primary underline-offset-2 hover:underline" href={`/financeiro/extrato?paciente=${leadId}`}>Abrir extrato do paciente</Link></p>
        <dl className="grid grid-cols-2 gap-2 ds-type-label">
            <div className="rounded-[var(--radius-control)] border border-border bg-card p-3"><dt className="text-muted-foreground">Crédito disponível</dt><dd className="font-semibold text-foreground">{formatPrice(finance.credit.availableCents / 100)}</dd></div>
            <div className="rounded-[var(--radius-control)] border border-border bg-card p-3"><dt className="text-muted-foreground">Cobranças em aberto</dt><dd className="font-semibold text-foreground">{finance.openCharges.length ? finance.openCharges.map((charge) => formatPrice(charge.amountCents / 100)).join(' + ') : 'Nenhuma'}</dd></div>
        </dl>
        {finance.credit.inReviewCount > 0 && <p className="ds-type-label text-warning-readable">{finance.credit.inReviewCount} crédito(s) aguardando conferência do Financeiro.</p>}
        <PatientPackages leadId={leadId} />
        <h4 className="ds-type-label font-semibold text-foreground">Últimos 12 meses</h4>
        {!finance.ledger.length ? <p className="ds-type-label text-muted-foreground">Nenhum pagamento ou devolução no período.</p>
            : <ul aria-label="Pagamentos e devoluções do paciente" className="space-y-2">
                {finance.ledger.map((row) => <li key={`${row.kind}-${row.appointmentId}-${row.occurredAt}`} className="rounded-[var(--radius-control)] border border-border bg-card p-3 ds-type-label">
                    <p className="font-medium text-foreground">{row.kind === 'refund' ? 'Devolução' : 'Pagamento'} · {row.amountCents === null ? 'Valor não registrado' : `${row.kind === 'refund' ? '−' : ''}${formatPrice(row.amountCents / 100)}`}</p>
                    <p className="text-muted-foreground">{date.format(new Date(row.occurredAt))} · {LEDGER_METHOD_LABEL[row.method]} · {row.serviceName}</p>
                </li>)}
            </ul>}
    </div>;
}
