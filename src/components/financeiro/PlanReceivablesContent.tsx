'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';
import { clearPlanSession, createPlanBatch, deletePlanBatch, settlePlanSession } from '@/app/(dashboard)/financeiro/convenios/actions';
import { canSendToPlan, RECEIVABLE_STATUS_LABELS, type PlanBatch, type PlanReceivableRow } from '@/config/plan-receivables';
import { formatPrice } from '@/config/scheduling';
import type { PlanReceivableReport } from '@/services/PlanReceivableService';

const money = (cents: number | null) => cents === null ? '—' : formatPrice(cents / 100);
const day = (iso: string) => iso.split('-').reverse().join('/');
const input = 'rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';

/** What each health plan owes the clinic for performed sessions, by period; the team records paid and refused (glosa) sessions. */
export function PlanReceivablesContent({ report, error, range, batches = [] }: {
    report: PlanReceivableReport | null; error: string | null; range: { from: string; to: string }; batches?: PlanBatch[] | null;
}) {
    const { can } = usePermissions();
    const canSettle = can('billing:confirm');
    const [chosen, setChosen] = useState<string[]>([]);
    const today = report ? new Intl.DateTimeFormat('en-CA', { timeZone: report.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) : '';
    const selected = report?.rows.filter((row) => chosen.includes(row.appointmentId) && canSendToPlan(row)) ?? [];
    // A batch goes to one plan: after the first choice, sessions of other plans are locked.
    const plan = selected[0] ?? null;
    const toggle = (ids: string[], checked: boolean) => setChosen((current) => checked
        ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)));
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
            Cada linha é uma sessão realizada com o valor do plano registrado em “Valor da consulta”. Marque as sessões de um plano e monte o malote; o CRM não envia nada ao plano, gera a planilha para você enviar. Só uma sessão de um malote pode ser marcada como paga ou glosada,
            conforme o retorno do plano. Não é extrato bancário e não confirma o depósito. “Sem valor do plano” são sessões de pacientes com plano cujo valor ainda não foi registrado ou cadastrado.
        </p>
        {error && <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">{error}</p>}
        {batches === null && <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">Não foi possível carregar os malotes.</p>}
        {batches && batches.length > 0 && <Batches batches={batches} canSettle={canSettle} />}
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
            {canSettle && selected.length > 0 && plan && <NewBatch key={plan.planId} planId={plan.planId!} planName={plan.planName} rows={selected} today={today} />}
            <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
                {canSettle && report.planId && report.rows.some(canSendToPlan) && <label className="flex items-center gap-2 p-3 pb-0 ds-type-label">
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={report.rows.filter(canSendToPlan).every((row) => chosen.includes(row.appointmentId))}
                        onChange={(event) => toggle(report.rows.filter(canSendToPlan).map((row) => row.appointmentId), event.target.checked)} />
                    Marcar todas as sessões ainda não enviadas
                </label>}
                <table className="w-full ds-type-label">
                    <caption className="p-3 text-left ds-type-body font-semibold">Sessões</caption>
                    <thead><tr className="border-t border-border text-left text-muted-foreground">
                        <th scope="col" className="p-2">Data</th><th scope="col" className="p-2">Paciente</th><th scope="col" className="p-2">Plano · serviço</th>
                        <th scope="col" className="p-2 text-right">Esperado</th><th scope="col" className="p-2">Situação</th>{canSettle && <th scope="col" className="p-2">Ação</th>}
                    </tr></thead>
                    <tbody>{report.rows.map((row) => <Row key={row.appointmentId} row={row} canSettle={canSettle} today={today}
                        checked={chosen.includes(row.appointmentId)} locked={Boolean(plan && plan.planId !== row.planId)}
                        onCheck={(checked) => toggle([row.appointmentId], checked)} />)}</tbody>
                </table>
            </div>
        </>}
    </div>;
}

/** The sessions marked on the list, sent together to their plan. */
function NewBatch({ planId, planName, rows, today }: { planId: string; planName: string; rows: PlanReceivableRow[]; today: string }) {
    const [sentOn, setSentOn] = useState(today);
    const [protocol, setProtocol] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const total = rows.reduce((sum, row) => sum + (row.expectedCents ?? 0), 0);
    const create = async () => {
        setBusy(true); setError('');
        try {
            const result = await createPlanBatch({ planId, sentOn, protocol, appointmentIds: rows.map((row) => row.appointmentId) });
            if (!result.success) { setError(result.error); return; }
            window.location.reload();
        } catch { setError('Não foi possível montar o malote.'); } finally { setBusy(false); }
    };
    return <section aria-label="Novo malote" className="flex flex-wrap items-end gap-3 rounded-[var(--radius-panel)] border border-primary/30 bg-primary/5 p-4">
        <p className="w-full ds-type-body font-semibold">Malote {planName}: {rows.length} {rows.length === 1 ? 'sessão' : 'sessões'} · {money(total)}</p>
        <label className="ds-type-label">Data de envio<input type="date" value={sentOn} required onChange={(event) => setSentOn(event.target.value)} className={`mt-1 block ${input}`} /></label>
        <label className="ds-type-label">Protocolo (opcional)<input value={protocol} maxLength={80} onChange={(event) => setProtocol(event.target.value)} className={`mt-1 block ${input}`} /></label>
        <Button type="button" size="sm" disabled={busy || !sentOn} onClick={() => void create()}>{busy ? 'Montando…' : 'Montar malote'}</Button>
        {error && <p role="alert" className="w-full ds-type-label text-destructive-readable">{error}</p>}
    </section>;
}

/** Batches already sent: sent x paid x refused. */
function Batches({ batches, canSettle }: { batches: PlanBatch[]; canSettle: boolean }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const remove = async (id: string) => {
        setBusy(true); setError('');
        try {
            const result = await deletePlanBatch(id);
            if (!result.success) { setError(result.error); return; }
            window.location.reload();
        } catch { setError('Não foi possível excluir o malote.'); } finally { setBusy(false); }
    };
    return <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
        <table className="w-full ds-type-label">
            <caption className="p-3 text-left ds-type-body font-semibold">Malotes enviados</caption>
            <thead><tr className="border-t border-border text-left text-muted-foreground">
                <th scope="col" className="p-2">Malote</th><th scope="col" className="p-2">Envio · protocolo</th><th scope="col" className="p-2 text-right">Sessões</th>
                <th scope="col" className="p-2 text-right">Enviado</th><th scope="col" className="p-2 text-right">Pago</th><th scope="col" className="p-2 text-right">Glosado</th>
                <th scope="col" className="p-2 text-right">Sem retorno</th>{canSettle && <th scope="col" className="p-2">Ação</th>}
            </tr></thead>
            <tbody>{batches.map((batch) => <tr key={batch.id} className="border-t border-border">
                <th scope="row" className="p-2 text-left font-medium">{batch.number} · {batch.planName}</th>
                <td className="p-2">{day(batch.sentOn)}{batch.protocol && ` · ${batch.protocol}`}</td>
                <td className="p-2 text-right">{batch.sessions}</td><td className="p-2 text-right">{money(batch.sentCents)}</td>
                <td className="p-2 text-right">{money(batch.paidCents)}</td><td className="p-2 text-right">{money(batch.deniedCents)}</td>
                <td className="p-2 text-right">{batch.pendingSessions}</td>
                {canSettle && <td className="flex flex-wrap gap-1 p-2">
                    <Button asChild size="sm" variant="outline"><a href={`/api/financeiro/convenios?malote=${batch.id}`} aria-label={`Baixar planilha do malote ${batch.number}`}>Planilha</a></Button>
                    {batch.pendingSessions === batch.sessions && <Button type="button" size="sm" variant="ghost" disabled={busy}
                        aria-label={`Excluir malote ${batch.number}`} onClick={() => void remove(batch.id)}>Excluir</Button>}
                </td>}
            </tr>)}</tbody>
        </table>
        {error && <p role="alert" className="p-3 ds-type-label text-destructive-readable">{error}</p>}
    </div>;
}

function Row({ row, canSettle, today, checked, locked, onCheck }: {
    row: PlanReceivableRow; canSettle: boolean; today: string; checked: boolean; locked: boolean; onCheck: (checked: boolean) => void;
}) {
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
        <td className="p-2 whitespace-nowrap">
            {canSettle && canSendToPlan(row) && <input type="checkbox" className="mr-2 h-4 w-4 align-middle accent-primary" checked={checked} disabled={locked}
                aria-label={`Incluir no malote: ${row.patientName}, ${day(row.date)}`} onChange={(event) => onCheck(event.target.checked)} />}
            {day(row.date)}
        </td>
        <td className="p-2"><Link className="underline-offset-4 hover:underline" href={`/leads?lead=${row.patientId}`}>{row.patientName}</Link></td>
        <td className="p-2">{row.planName} · {row.serviceName}{row.tokenMissing && <span className="block text-warning-readable">Sem token registrado: o plano pode recusar.</span>}</td>
        <td className="p-2 text-right">{money(row.expectedCents)}</td>
        <td className="p-2">
            <span className={row.status === 'overdue' || row.status === 'denied' ? 'font-medium text-warning-readable' : ''}>{RECEIVABLE_STATUS_LABELS[row.status]}</span>
            {row.status === 'paid' && <span className="block text-muted-foreground">{money(row.receivedCents)} em {row.settledOn ? day(row.settledOn) : ''}{row.receivedCents !== null && row.expectedCents !== null && row.receivedCents !== row.expectedCents ? ` (esperado ${money(row.expectedCents)})` : ''}</span>}
            {row.status === 'denied' && <span className="block text-muted-foreground">{row.reason}</span>}
            {row.batch && <span className="block text-muted-foreground">Malote {row.batch.number}, enviado em {day(row.batch.sentOn)}</span>}
        </td>
        {canSettle && <td className="space-y-1 p-2">
            {settled
                ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => clearPlanSession(row.appointmentId))}>Desfazer</Button>
                : !row.batch ? <span className="text-muted-foreground">{row.expectedCents === null ? '—' : 'Ainda não enviada'}</span>
                : !mode && <div className="flex flex-wrap gap-1">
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
