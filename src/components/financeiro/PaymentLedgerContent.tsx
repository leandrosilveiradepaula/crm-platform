import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { LEDGER_METHOD_LABEL, type PaymentLedger } from '@/services/PaymentLedgerService';

export function PaymentLedgerContent({ ledger, error, range }: { ledger: PaymentLedger | null; error: string | null; range: { from: string; to: string } }) {
    const date = ledger ? new Intl.DateTimeFormat('pt-BR', { timeZone: ledger.timeZone, dateStyle: 'short', timeStyle: 'short' }) : null;
    const query = new URLSearchParams({ inicio: range.from, fim: range.to, ...(ledger?.patientId ? { paciente: ledger.patientId } : {}) });
    const totals = ledger?.totals;
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Recebimentos" description="Pagamentos registrados nas consultas e devoluções concluídas, por período e por paciente.">
            {ledger && <Button asChild variant="outline" size="sm"><a href={`/api/financeiro/recebimentos?${query}`}>Baixar CSV</a></Button>}
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/convenios">Convênios</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/revisao">Revisão financeira</Link></Button>
        </PageHeader>
        <form method="get" className="flex flex-wrap items-end gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            {ledger?.patientId && <input type="hidden" name="paciente" value={ledger.patientId} />}
            <label className="ds-type-label">Início<input type="date" name="inicio" defaultValue={range.from} required className="mt-1 block rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground" /></label>
            <label className="ds-type-label">Fim<input type="date" name="fim" defaultValue={range.to} required className="mt-1 block rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground" /></label>
            <Button type="submit" size="sm">Filtrar</Button>
            {ledger?.patientId && <Button asChild variant="outline" size="sm"><Link href={`/financeiro/recebimentos?${new URLSearchParams({ inicio: range.from, fim: range.to })}`}>Todos os pacientes</Link></Button>}
        </form>
        <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
            Cada linha é uma consulta paga, na data da baixa, uma sessão paga por um convênio, na data do retorno do malote, ou uma devolução concluída. Isto não é extrato bancário: pagamentos com crédito do paciente aparecem à parte porque o dinheiro entrou quando o crédito foi criado. Confira o banco antes de fechar a contabilidade.
        </p>
        {error && <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">{error}</p>}
        {ledger && totals && <>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[['Pix das cobranças', totals.pixCents], ['Convênios', totals.planCents], ...(totals.manualCents ? [['Baixas manuais', totals.manualCents]] : []), ['Pagas com crédito', totals.creditCents], ['Devolvido', totals.refundedCents]].map(([label, cents]) =>
                    <div key={label as string} className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <dt className="ds-type-label text-muted-foreground">{label}</dt>
                        <dd className="ds-type-body font-semibold text-foreground">{formatPrice((cents as number) / 100)}</dd>
                    </div>)}
            </dl>
            {totals.unrecordedCount > 0 && <p className="ds-type-label text-warning-readable">{totals.unrecordedCount} lançamento(s) sem valor registrado não entram nos totais.</p>}
            {!ledger.rows.length ? <p className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">Nenhum pagamento ou devolução neste período.</p>
                : <ul aria-label="Recebimentos do período" className="space-y-2">
                    {ledger.rows.map((row) => <li key={`${row.kind}-${row.appointmentId}-${row.occurredAt}`} className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                            <p className="ds-type-body font-semibold text-foreground">
                                {row.patientId && !ledger.patientId ? <Link className="underline-offset-2 hover:underline" href={`/financeiro/recebimentos?${new URLSearchParams({ inicio: range.from, fim: range.to, paciente: row.patientId })}`}>{row.patientName}</Link> : row.patientName}
                                {row.guardianName && <span className="ml-2 font-normal text-muted-foreground">Responsável: {row.guardianName}</span>}
                            </p>
                            <strong className={row.kind === 'refund' ? 'text-destructive-readable' : 'text-foreground'}>
                                {row.amountCents === null ? 'Valor não registrado' : `${row.kind === 'refund' ? '−' : ''}${formatPrice(row.amountCents / 100)}`}
                            </strong>
                        </div>
                        <p className="mt-1 ds-type-label text-muted-foreground">
                            {row.kind === 'refund' ? 'Devolução' : 'Pagamento'} em {date!.format(new Date(row.occurredAt))} · {LEDGER_METHOD_LABEL[row.method]} · {row.serviceName} · {row.professionalName} · consulta de {date!.format(new Date(row.startsAt))}{row.reference && ` · ${row.reference}`}
                        </p>
                    </li>)}
                </ul>}
        </>}
    </div>;
}
