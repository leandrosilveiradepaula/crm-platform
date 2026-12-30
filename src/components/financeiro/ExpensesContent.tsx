import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { ExpenseActions } from '@/components/financeiro/ExpenseActions';
import { ExpenseForm } from '@/components/financeiro/ExpenseForm';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { EXPENSE_CATEGORY_LABELS, expenseStatus } from '@/lib/finance/expenses';
import { calendarDate } from '@/lib/finance/statement';
import type { ExpenseList, ExpenseRow } from '@/services/ClinicExpenseService';

const cardClass = 'rounded-[var(--radius-panel)] border border-border bg-card p-4';
const money = (cents: number) => formatPrice(cents / 100);
const total = (rows: ExpenseRow[]) => rows.reduce((sum, row) => sum + row.amountCents, 0);

function Rows({ label, rows, today, canChange }: { label: string; rows: ExpenseRow[]; today: string; canChange: boolean }) {
    return <ul aria-label={label} className="space-y-2">
        {rows.map((row) => {
            const status = expenseStatus(row.dueOn, row.paidOn, today);
            return <li key={row.id} className={cardClass}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="ds-type-body font-semibold text-foreground">{row.description}
                        {row.supplier && <span className="ml-2 font-normal text-muted-foreground">{row.supplier}</span>}
                    </p>
                    <strong className="ds-type-body text-foreground">{money(row.amountCents)}</strong>
                </div>
                <p className="mt-1 ds-type-label text-muted-foreground">
                    {EXPENSE_CATEGORY_LABELS[row.category]} · vence {calendarDate(row.dueOn)}
                    {row.competenceMonth !== row.dueOn.slice(0, 7) && ` · competência ${row.competenceMonth.slice(5)}/${row.competenceMonth.slice(0, 4)}`}
                    {status === 'paid' && ` · paga em ${calendarDate(row.paidOn!)}`}
                    {status === 'overdue' && <span className="text-destructive-readable"> · vencida</span>}
                </p>
                {canChange && <ExpenseActions id={row.id} description={row.description} paid={status === 'paid'} recurring={Boolean(row.seriesId)} today={today} />}
            </li>;
        })}
    </ul>;
}

export function ExpensesContent({ list, canChange }: { list: ExpenseList | null; canChange: boolean }) {
    const unpaid = list ? list.rows.filter((row) => !row.paidOn) : [];
    const overdue = list ? [...list.earlier, ...unpaid].filter((row) => row.dueOn < list.today) : [];
    const summary = list ? [
        ['A pagar neste mês', unpaid], ['Vencidas sem pagamento', overdue], ['Pagas deste mês', list.rows.filter((row) => row.paidOn)],
    ] as const : [];
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Despesas" description="Contas a pagar da clínica. Os repasses entram sozinhos no Resultado: não lance aqui.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/resultado">Resultado</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/repasses">Repasses</Link></Button>
        </PageHeader>
        {!list ? <p role="alert" className={`${cardClass} ds-type-body`}>Não foi possível carregar as despesas.</p> : <>
            {canChange && <ExpenseForm />}
            <form method="get" className={`${cardClass} flex flex-wrap items-end gap-3`}>
                <label className="ds-type-label">Vencimento no mês
                    <input type="month" name="mes" defaultValue={list.month} placeholder="AAAA-MM" className="mt-1 block rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground" />
                </label>
                <Button type="submit" size="sm">Ver</Button>
            </form>
            <dl className="grid gap-3 sm:grid-cols-3">
                {summary.map(([label, rows]) => <div key={label} className={cardClass}>
                    <dt className="ds-type-label text-muted-foreground">{label}</dt>
                    <dd className="ds-type-body font-semibold text-foreground">{money(total(rows))} <span className="ds-type-label font-normal text-muted-foreground">{rows.length} conta(s)</span></dd>
                </div>)}
            </dl>
            {!list.complete && <p role="alert" className={`${cardClass} ds-type-body text-warning-readable`}>Há mais contas do que a tela mostra.</p>}
            {list.earlier.length > 0 && <section className="space-y-2">
                <h2 className="ds-type-body font-semibold text-foreground">De meses anteriores, sem pagamento</h2>
                <Rows label="Despesas de meses anteriores" rows={list.earlier} today={list.today} canChange={canChange} />
            </section>}
            <section className="space-y-2">
                <h2 className="ds-type-body font-semibold text-foreground">Vencimentos de {list.month.slice(5)}/{list.month.slice(0, 4)}</h2>
                {list.rows.length ? <Rows label="Despesas do mês" rows={list.rows} today={list.today} canChange={canChange} />
                    : <p className={`${cardClass} ds-type-body text-muted-foreground`}>Nenhuma despesa com vencimento neste mês.</p>}
            </section>
        </>}
    </div>;
}
