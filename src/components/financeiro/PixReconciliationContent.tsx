'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatPrice } from '@/config/scheduling';
import type { PixReconciliationReport, PixReconciliationRow } from '@/services/PixReconciliationService';
import type { PixOfxSnapshot } from '@/services/PixBankStatementService';
import { usePermissions } from '@/hooks/usePermissions';
import { ConfirmPixReconciliationButton } from './ConfirmPixReconciliationButton';
import { PixOfxStatementAssistant } from './PixOfxStatementAssistant';

const PAGE_SIZE = 50;

function csvHref(report: PixReconciliationReport) {
    const query = new URLSearchParams({
        inicio: report.filters.from,
        fim: report.filters.to,
        situacao: report.filters.status,
    });
    return `/api/financeiro/conciliacao?${query.toString()}`;
}

function ReconciliationTable({ report }: { report: PixReconciliationReport }) {
    const [page, setPage] = useState(1);
    const pageCount = Math.max(1, Math.ceil(report.rows.length / PAGE_SIZE));
    const visibleRows = report.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const dates = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'short' });
    const times = new Intl.DateTimeFormat('pt-BR', { timeZone: report.timeZone, dateStyle: 'short', timeStyle: 'short' });

    return <>
        <div className="rounded-[var(--radius-panel)] border border-border bg-card">
            <Table>
                <caption className="px-3 py-3 text-left ds-type-label text-muted-foreground">
                    {report.rows.length.toLocaleString('pt-BR')} cobrança(s) na seleção. Os totais do período acima incluem todos os status.
                </caption>
                <TableHeader>
                    <TableRow>
                        <TableHead>Paciente</TableHead>
                        <TableHead>Vencimento</TableHead>
                        <TableHead>Valor</TableHead>
                        <TableHead>TxID Pix</TableHead>
                        <TableHead>Consultas</TableHead>
                        <TableHead>Criada em</TableHead>
                        <TableHead>Situação no CRM</TableHead>
                        <TableHead>Conferida em / por</TableHead>
                        <TableHead>Origem</TableHead>
                        <TableHead>Ação</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {visibleRows.map((row: PixReconciliationRow) => <TableRow key={row.id}>
                        <TableCell className="max-w-56 truncate font-medium">{row.patientName}</TableCell>
                        <TableCell>{dates.format(new Date(`${row.dueOn}T12:00:00Z`))}</TableCell>
                        <TableCell className="font-medium">{formatPrice(row.amountCents / 100)}</TableCell>
                        <TableCell className="font-mono">{row.txid}</TableCell>
                        <TableCell>{row.appointmentCount.toLocaleString('pt-BR')}</TableCell>
                        <TableCell>{times.format(new Date(row.createdAt))}</TableCell>
                        <TableCell>
                            {row.status === 'open'
                                ? <Badge variant="outline" className="border-warning bg-warning-subtle text-warning-readable">Aguardando conferência</Badge>
                                : row.status === 'replaced'
                                    ? <Badge variant="outline" className="border-border bg-muted text-muted-foreground">Substituída</Badge>
                                    : <Badge variant="outline" className="border-primary bg-primary/10 text-primary">Confirmada no CRM</Badge>}
                        </TableCell>
                        <TableCell>
                            {row.confirmedAt
                                ? <span className="block">{times.format(new Date(row.confirmedAt))}<span className="block text-muted-foreground">{row.confirmedBy}</span></span>
                                : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell>{row.createdVia === 'automatic' ? 'Automática' : row.createdVia === 'bank' ? 'Pix bancário' : 'Manual'}</TableCell>
                        <TableCell>
                            {row.status !== 'paid'
                                ? <ConfirmPixReconciliationButton chargeId={row.id} patientName={row.patientName}
                                    amountCents={row.amountCents} txid={row.txid} dueOn={dates.format(new Date(`${row.dueOn}T12:00:00Z`))} />
                                : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                    </TableRow>)}
                </TableBody>
            </Table>
        </div>
        {pageCount > 1 && <nav aria-label="Paginação do relatório Pix" className="flex flex-wrap items-center justify-between gap-3">
            <p aria-live="polite" className="ds-type-label text-muted-foreground">
                Página {page} de {pageCount} · {PAGE_SIZE} cobranças por página
            </p>
            <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Anterior</Button>
                <Button type="button" variant="outline" size="sm" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Próxima</Button>
            </div>
        </nav>}
    </>;
}

export function PixReconciliationContent({ report, error, ofx, ofxError }: {
    report: PixReconciliationReport | null;
    error: string | null;
    ofx: PixOfxSnapshot | null;
    ofxError: string | null;
}) {
    const { can } = usePermissions();
    const filters = report?.filters;
    const download = report ? csvHref(report) : null;
    const number = (value: number) => value.toLocaleString('pt-BR');
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Conciliação Pix" description="Cobranças Pix para conferir com o extrato bancário.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/revisao">Revisão financeira</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/saldos">Cobranças</Link></Button>
            {can('billing:confirm') && <Button asChild variant="outline" size="sm"><Link href="/financeiro/comprovantes">Comprovantes Pix</Link></Button>}
            {download && <Button asChild size="sm"><a href={download}>Baixar CSV</a></Button>}
        </PageHeader>

        <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
            Compare paciente, valor, vencimento e TxID com o extrato. “Confirmada no CRM” registra a conferência manual da equipe; não é uma confirmação recebida do banco. Este relatório cobre somente cobranças Pix emitidas pelo CRM.
        </p>

        <form method="get" action="/financeiro/conciliacao" className="flex flex-wrap items-end gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <div className="grid min-w-36 gap-1.5">
                <label htmlFor="reconciliation-from" className="ds-type-label font-medium text-foreground">Vencimento de</label>
                <input id="reconciliation-from" name="inicio" type="date" required defaultValue={filters?.from ?? ''}
                    className="h-[var(--ds-control-height-default)] rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            </div>
            <div className="grid min-w-36 gap-1.5">
                <label htmlFor="reconciliation-to" className="ds-type-label font-medium text-foreground">Vencimento até</label>
                <input id="reconciliation-to" name="fim" type="date" required defaultValue={filters?.to ?? ''}
                    className="h-[var(--ds-control-height-default)] rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            </div>
            <div className="grid min-w-48 gap-1.5">
                <label htmlFor="reconciliation-status" className="ds-type-label font-medium text-foreground">Situação</label>
                <select id="reconciliation-status" name="situacao" defaultValue={filters?.status ?? 'all'}
                    className="h-[var(--ds-control-height-default)] rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <option value="all">Todas</option>
                    <option value="open">Aguardando conferência</option>
                    <option value="paid">Confirmadas no CRM</option>
                </select>
            </div>
            <Button type="submit" variant="secondary">Filtrar</Button>
            <Button asChild variant="ghost"><Link href="/financeiro/conciliacao">Limpar filtros</Link></Button>
        </form>

        {error && <p role="alert" className="rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4 ds-type-body text-warning-readable">{error}</p>}
        {!error && report && <>
            <section aria-label="Resumo do período" className="space-y-2">
                <h2 className="ds-type-section-title font-semibold text-foreground">Resumo do período · todos os status</h2>
                <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <dt className="ds-type-label text-muted-foreground">Cobranças</dt>
                        <dd className="mt-1 ds-type-section-title font-semibold text-foreground">{number(report.summary.count)}</dd>
                    </div>
                    <div className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <dt className="ds-type-label text-muted-foreground">Valor total emitido</dt>
                        <dd className="mt-1 ds-type-section-title font-semibold text-foreground">{formatPrice(report.summary.amountCents / 100)}</dd>
                    </div>
                    <div className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <dt className="ds-type-label text-muted-foreground">Aguardando conferência</dt>
                        <dd className="mt-1 ds-type-body font-semibold text-foreground">{number(report.summary.openCount)} · {formatPrice(report.summary.openAmountCents / 100)}</dd>
                    </div>
                    <div className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <dt className="ds-type-label text-muted-foreground">Confirmado no CRM</dt>
                        <dd className="mt-1 ds-type-body font-semibold text-foreground">{number(report.summary.confirmedCount)} · {formatPrice(report.summary.confirmedAmountCents / 100)}</dd>
                    </div>
                </dl>
            </section>
            {can('billing:confirm') && <PixOfxStatementAssistant report={report} ofx={ofx} loadError={ofxError} />}
            {report.rows.length
                ? <ReconciliationTable key={`${report.filters.from}-${report.filters.to}-${report.filters.status}`} report={report} />
                : <p className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">Nenhuma cobrança Pix encontrada para esta seleção.</p>}
            <p className="ds-type-label text-muted-foreground">Período por vencimento: {report.filters.from} a {report.filters.to}. O CSV exporta a seleção atual, sem o código Pix nem dados bancários.</p>
        </>}
    </div>;
}
