'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';
import { clearPlanSession, settlePlanSession } from '@/app/(dashboard)/financeiro/convenios/actions';
import { RECEIVABLE_STATUS_LABELS, type PlanReceivableRow } from '@/config/plan-receivables';
import { formatPrice } from '@/config/scheduling';
import type { PlanReceivableReport } from '@/services/PlanReceivableService';

const money = (cents: number | null) => cents === null ? '—' : formatPrice(cents / 100);
const day = (iso: string) => iso.split('-').reverse().join('/');
const input = 'rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';

/** What each health plan owes the clinic for performed sessions, by period; the team records paid and refused (glosa) sessions. */
export function PlanReceivablesContent({ report, error, range }: { report: PlanReceivableReport | null; error: string | null; range: { from: string; to: string } }) {
    const { can } = usePermissions();
    const canSettle = can('billing:confirm');
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Convênios" description="O que cada plano de saúde deve à clínica pelas sessões realizadas, no valor registrado em cada consulta.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/recebimentos">Recebimentos</Link></Button>
        </PageHeader>
        <form method="get" className="flex flex-wrap items-end gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <label className="ds-type-label">Início<input type="date" name="inicio" defaultValue={range.from} required className={`mt-1 block ${input}`} /></label>
            <label className="ds-type-label">Fim<input type="date" name="fim" defaultValue={range.to} required className={`mt-1 block ${input}`} /></label>
            <label className="ds-type-label">Plano<select name="plano" defaultValue={report?.planId ?? ''} className={`mt-1 block ${input}`}>
                <option value="">Todos</option>
                {report?.plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
            </select></label>
            <Button type="submit" size="sm">Filtrar</Button>
        </form>
        <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
            Cada linha é uma sessão realizada com o valor do plano registrado em “Valor da consulta”. Nada é enviado ao plano: aqui a clínica acompanha o que ainda falta receber. Marque como paga ou glosada
            depois de conferir o pagamento que o plano mandou. Não é extrato bancário e não confirma o depósito. “Sem valor do plano” são sessões de pacientes com plano cujo valor ainda não foi registrado ou cadastrado.
        </p>
        {error && <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">{error}</p>}
        {report && report.totals.length === 0 && !error && <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">Nenhuma sessão de plano no período.</p>}
        {report && report.totals.length > 0 && <>
            <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
                <table className="w-full ds-type-label">
                    <caption className="p-3 text-left ds-type-body font-semibold">Resumo por plano</caption>
                    <thead><tr className="border-t border-border text-left text-muted-foreground">
                        <th scope="col" className="p-2">Plano</th><th scope="col" className="p-2 text-right">Sessões</th><th scope="col" className="p-2 text-right">Esperado</th>
                        <th scope="col" className="p-2 text-right">Recebido</th><th scope="col" className="p-2 text-right">A receber</th><th scope="col" className="p-2 text-right">Em atraso</th>
                        <th scope="col" className="p-2 text-right">Glosado</th><th scope="col" className="p-2 text-right">Sem valor</th>
                    </tr></thead>
                    <tbody>{report.totals.map((total) => <tr key={total.planId ?? total.planName} className="border-t border-border">
                        <th scope="row" className="p-2 text-left font-medium">{total.planName}</th><td className="p-2 text-right">{total.sessions}</td><td className="p-2 text-right">{money(total.expectedCents)}</td>
                        <td className="p-2 text-right">{money(total.receivedCents)}</td><td className="p-2 text-right">{money(total.openCents)}</td><td className="p-2 text-right">{money(total.overdueCents)}</td>
                        <td className="p-2 text-right">{money(total.deniedCents)}</td><td className="p-2 text-right">{total.unpriced}</td>
                    </tr>)}</tbody>
                </table>
            </div>
            <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
                <table className="w-full ds-type-label">
                    <caption className="p-3 text-left ds-type-body font-semibold">Sessões</caption>
                    <thead><tr className="border-t border-border text-left text-muted-foreground">
                        <th scope="col" className="p-2">Data</th><th scope="col" className="p-2">Paciente</th><th scope="col" className="p-2">Plano · serviço</th>
                        <th scope="col" className="p-2 text-right">Esperado</th><th scope="col" className="p-2">Situação</th>{canSettle && <th scope="col" className="p-2">Ação</th>}
                    </tr></thead>
                    <tbody>{report.rows.map((row) => <Row key={row.appointmentId} row={row} canSettle={canSettle} today={new Intl.DateTimeFormat('en-CA', { timeZone: report.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())} />)}</tbody>
                </table>
            </div>
        </>}
    </div>;
}

function Row({ row, canSettle, today }: { row: PlanReceivableRow; canSettle: boolean; today: string }) {
    const [mode, setMode] = useState<'paid' | 'denied' | null>(null);
    const [amount, setAmount] = useState(row.expectedCents === null ? '' : (row.expectedCents / 100).toFixed(2).replace('.', ','));
    const [reason, setReason] = useState('');
    const [date, setDate] = useState(today);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const settled = row.status === 'paid' || row.status === 'denied';

    const run = async (action: () => Promise<{ success: true } | { success: false; error: string }>) => {
        setBusy(true); setError('');
        try {
            const result = await action();
            if (!result.success) { setError(result.error); return; }
            window.location.reload();
        } catch { setError('Não foi possível registrar.'); } finally { setBusy(false); }
    };
    const cents = Math.round(Number(amount.replace(/\./g, '').replace(',', '.')) * 100);
    return <tr className="border-t border-border align-top">
        <td className="p-2">{day(row.date)}</td>
        <td className="p-2"><Link className="underline-offset-4 hover:underline" href={`/leads?lead=${row.patientId}`}>{row.patientName}</Link></td>
        <td className="p-2">{row.planName} · {row.serviceName}{row.tokenMissing && <span className="block text-warning-readable">Sem token registrado: o plano pode recusar.</span>}</td>
        <td className="p-2 text-right">{money(row.expectedCents)}</td>
        <td className="p-2">
            <span className={row.status === 'overdue' || row.status === 'denied' ? 'font-medium text-warning-readable' : ''}>{RECEIVABLE_STATUS_LABELS[row.status]}</span>
            {row.status === 'paid' && <span className="block text-muted-foreground">{money(row.receivedCents)} em {row.settledOn ? day(row.settledOn) : ''}{row.receivedCents !== null && row.expectedCents !== null && row.receivedCents !== row.expectedCents ? ` (esperado ${money(row.expectedCents)})` : ''}</span>}
            {row.status === 'denied' && <span className="block text-muted-foreground">{row.reason}</span>}
        </td>
        {canSettle && <td className="space-y-1 p-2">
            {settled
                ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => clearPlanSession(row.appointmentId))}>Desfazer</Button>
                : row.expectedCents !== null && !mode && <div className="flex flex-wrap gap-1">
                    <Button type="button" size="sm" variant="outline" onClick={() => setMode('paid')}>Marcar paga</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setMode('denied')}>Glosada</Button>
                </div>}
            {mode && <div className="space-y-1">
                <label className="block">Data<input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={`ml-1 ${input}`} /></label>
                {mode === 'paid'
                    ? <label className="block">Valor recebido (R$)<input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className={`ml-1 w-28 ${input}`} /></label>
                    : <label className="block">Motivo da glosa<input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} className={`ml-1 ${input}`} /></label>}
                <div className="flex gap-1">
                    <Button type="button" size="sm" disabled={busy || (mode === 'paid' ? !Number.isFinite(cents) || cents < 0 : !reason.trim())}
                        onClick={() => void run(() => settlePlanSession(row.appointmentId, mode === 'paid' ? { status: 'paid', receivedCents: cents, settledOn: date } : { status: 'denied', reason, settledOn: date }))}>Salvar</Button>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setMode(null)}>Cancelar</Button>
                </div>
            </div>}
            {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        </td>}
    </tr>;
}
