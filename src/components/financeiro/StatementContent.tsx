import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { calendarDate } from '@/lib/finance/statement';
import { LEDGER_METHOD_LABEL } from '@/services/PaymentLedgerService';
import { STATEMENT_MONTHS, type PatientStatement } from '@/services/PatientReceivableService';
import { SendStatementButton } from './SendStatementButton';

const cardClass = 'rounded-[var(--radius-panel)] border border-border bg-card p-4';
const money = (cents: number) => formatPrice(cents / 100);

export function StatementContent({ statement, canSend }: { statement: PatientStatement; canSend: boolean }) {
    const { balance, patientId } = statement;
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: statement.timeZone, dateStyle: 'short', timeStyle: 'short' });
    const query = new URLSearchParams({ paciente: patientId, meses: String(statement.months) });
    const blocked = statement.inReview || !statement.complete;
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title={`Extrato de ${statement.patientName}`} description={[
            statement.planName ? `Plano: ${statement.planName}` : 'Sem plano identificado',
            statement.guardianName ? `Responsável financeiro: ${statement.guardianName}` : null,
        ].filter(Boolean).join(' · ')}>
            <Button asChild variant="outline" size="sm"><a href={`/api/financeiro/extrato?${query}`}>Baixar PDF</a></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/inadimplencia">Inadimplência</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/saldos">Cobranças</Link></Button>
        </PageHeader>
        {blocked && <p role="alert" className={`${cardClass} ds-type-body text-warning-readable`}>Há dados a revisar e o extrato pode estar incompleto. Resolva em Cobranças antes de enviar.</p>}
        {statement.proofReceived && <p role="status" className={`${cardClass} ds-type-body text-warning-readable`}>Há comprovante aguardando o extrato bancário. Confira antes de cobrar.</p>}
        {balance.unpricedSessions > 0 && <p className="ds-type-label text-warning-readable">{balance.unpricedSessions} consulta(s) sem preço confirmado não entram no extrato.</p>}

        <section className={cardClass} aria-labelledby="statement-open">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="statement-open" className="ds-type-body font-semibold text-foreground">Em aberto</h2>
                <strong className="ds-type-body text-foreground">{money(balance.totalCents)}</strong>
            </div>
            {!balance.sessions.length ? <p className="mt-2 ds-type-label text-muted-foreground">Nenhuma consulta em aberto.</p>
                : <ul aria-label="Consultas em aberto" className="mt-2 divide-y divide-border">
                    {balance.sessions.map((session) => <li key={session.appointmentId} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 ds-type-label">
                        <span className="text-foreground">{date.format(new Date(session.startsAt))} · {session.serviceName} · {session.professionalName}{session.outcome && ` · ${session.outcome}`}</span>
                        <span className={session.dueOn < statement.today ? 'text-destructive-readable' : 'text-muted-foreground'}>
                            {money(session.amountCents)} · {session.dueOn < statement.today ? 'venceu' : 'vence'} em {calendarDate(session.dueOn)} · {session.chargeId ? 'com Pix' : 'sem Pix emitido'}
                        </span>
                    </li>)}
                </ul>}
            {balance.abatedCents > 0 && <p className="mt-2 ds-type-label text-muted-foreground">Já pago ou abatido nas cobranças abertas: {money(balance.abatedCents)}.</p>}
            {statement.creditCents > 0 && <p className="mt-1 ds-type-label text-muted-foreground">Crédito disponível, ainda não aplicado: {money(statement.creditCents)}.</p>}
        </section>

        {canSend && !blocked && balance.totalCents > 0
            && <SendStatementButton patientId={patientId} recipient={statement.guardianName ?? statement.patientName} />}

        <section className={cardClass} aria-labelledby="statement-paid">
            <h2 id="statement-paid" className="ds-type-body font-semibold text-foreground">Pagamentos e devoluções</h2>
            <form method="get" className="mt-2 flex flex-wrap items-end gap-2">
                <input type="hidden" name="paciente" value={patientId} />
                <label className="ds-type-label">Período
                    <select name="meses" defaultValue={statement.months} className="mt-1 block rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground">
                        {STATEMENT_MONTHS.map((months) => <option key={months} value={months}>Últimos {months} meses</option>)}
                    </select>
                </label>
                <Button type="submit" variant="outline" size="sm">Ver</Button>
            </form>
            {!statement.paid.length ? <p className="mt-2 ds-type-label text-muted-foreground">Nenhum pagamento no período.</p>
                : <ul aria-label="Pagamentos do período" className="mt-2 divide-y divide-border">
                    {statement.paid.map((row) => <li key={`${row.kind}-${row.appointmentId}-${row.occurredAt}`} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 ds-type-label">
                        <span className="text-foreground">{date.format(new Date(row.startsAt))} · {row.serviceName} · {row.professionalName}</span>
                        <span className="text-muted-foreground">
                            {row.kind === 'refund' ? 'Devolvido' : 'Pago'} em {date.format(new Date(row.occurredAt))} · {LEDGER_METHOD_LABEL[row.method]} · {row.amountCents === null ? 'valor não registrado' : money(row.amountCents)}
                        </span>
                    </li>)}
                </ul>}
        </section>
    </div>;
}
