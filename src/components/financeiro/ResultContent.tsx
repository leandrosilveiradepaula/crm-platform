import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { EXPENSE_CATEGORY_LABELS } from '@/lib/finance/expenses';
import type { CashMonth, MonthResult } from '@/lib/finance/result';

const cardClass = 'rounded-[var(--radius-panel)] border border-border bg-card p-4';
const money = (cents: number) => formatPrice(cents / 100);
const monthLabel = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`;

function Line({ label, cents, strong }: { label: string; cents: number; strong?: boolean }) {
    return <div className={`flex justify-between gap-4 py-1 ${strong ? 'border-t border-border font-semibold text-foreground' : ''}`}>
        <dt>{label}</dt>
        <dd className={cents < 0 ? 'text-destructive-readable' : 'text-foreground'}>{money(cents)}</dd>
    </div>;
}

export function ResultContent({ month, result, cash }: { month: string; result: MonthResult | null; cash: CashMonth[] | null }) {
    const year = month.slice(0, 4);
    const sum = (pick: (row: CashMonth) => number) => (cash ?? []).reduce((total, row) => total + pick(row), 0);
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Resultado" description="O que o mês rendeu e custou, e o dinheiro que entrou e saiu no ano.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/despesas">Despesas</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/conciliacao">Conciliação Pix</Link></Button>
        </PageHeader>
        <form method="get" className={`${cardClass} flex flex-wrap items-end gap-3`}>
            <label className="ds-type-label">Mês
                <input type="month" name="mes" defaultValue={month} placeholder="AAAA-MM" className="mt-1 block rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground" />
            </label>
            <Button type="submit" size="sm">Ver</Button>
        </form>

        {!result ? <p role="alert" className={`${cardClass} ds-type-body`}>Não foi possível calcular o resultado do mês.</p> : <section className={`${cardClass} space-y-2`}>
            <h2 className="ds-type-body font-semibold text-foreground">Resultado de {monthLabel(month)}</h2>
            <p className="ds-type-label text-muted-foreground">Por competência: {result.sessions} consulta(s) cobrável(is) do mês, pagas ou não, e as despesas com competência nele.</p>
            {result.unpricedSessions > 0 && <p role="alert" className="ds-type-label text-warning-readable">{result.unpricedSessions} consulta(s) sem preço não entram na receita.</p>}
            {result.payoutPending && <p role="alert" className="ds-type-label text-warning-readable">O repasse deste mês ainda não está fechado: o resultado está maior do que o real.</p>}
            <dl className="ds-type-label text-muted-foreground">
                <Line label="Particular e coparticipação" cents={result.privateCents} />
                <Line label="Convênios" cents={result.planCents} />
                {result.planLossCents !== 0 && <Line label="Glosas e diferenças de convênio" cents={-result.planLossCents} />}
                <Line label="Receita" cents={result.revenueCents} strong />
                <Line label="Repasses dos profissionais" cents={-result.payoutCents} />
                {result.expenses.map((item) => <Line key={item.category} label={EXPENSE_CATEGORY_LABELS[item.category]} cents={-item.cents} />)}
                <Line label="Resultado" cents={result.resultCents} strong />
            </dl>
        </section>}

        {!cash ? <p role="alert" className={`${cardClass} ds-type-body`}>Não foi possível calcular o fluxo de caixa.</p> : <section className={`${cardClass} space-y-2`}>
            <h2 className="ds-type-body font-semibold text-foreground">Fluxo de caixa de {year}</h2>
            <p className="ds-type-label text-muted-foreground">
                Pela data em que o dinheiro se moveu: particular pelo dia no extrato, convênio pelo dia do retorno. Não é o saldo do banco.
            </p>
            <div className="overflow-x-auto">
                <table className="w-full ds-type-label">
                    <caption className="sr-only">Entradas e saídas por mês de {year}</caption>
                    <thead><tr className="text-left text-muted-foreground">
                        <th scope="col" className="p-2">Mês</th><th scope="col" className="p-2 text-right">Particular</th><th scope="col" className="p-2 text-right">Convênios</th>
                        <th scope="col" className="p-2 text-right">Despesas</th><th scope="col" className="p-2 text-right">Repasses</th><th scope="col" className="p-2 text-right">Devoluções</th>
                        <th scope="col" className="p-2 text-right">Saldo do mês</th><th scope="col" className="p-2 text-right">Créditos sem conferência</th>
                    </tr></thead>
                    <tbody>
                        {cash.map((row) => <tr key={row.month} className="border-t border-border text-foreground">
                            <th scope="row" className="p-2 text-left font-medium">{monthLabel(row.month)}</th>
                            <td className="p-2 text-right">{money(row.privateCents)}</td><td className="p-2 text-right">{money(row.planCents)}</td>
                            <td className="p-2 text-right">{money(row.expenseCents)}</td><td className="p-2 text-right">{money(row.payoutCents)}</td>
                            <td className="p-2 text-right">{money(row.refundCents)}</td>
                            <td className={`p-2 text-right font-semibold ${row.netCents < 0 ? 'text-destructive-readable' : ''}`}>{money(row.netCents)}</td>
                            <td className="p-2 text-right text-muted-foreground">{row.unmatchedCount ? `${money(row.unmatchedCents)} (${row.unmatchedCount})` : '—'}</td>
                        </tr>)}
                        <tr className="border-t border-border font-semibold text-foreground">
                            <th scope="row" className="p-2 text-left">Total</th>
                            <td className="p-2 text-right">{money(sum((row) => row.privateCents))}</td><td className="p-2 text-right">{money(sum((row) => row.planCents))}</td>
                            <td className="p-2 text-right">{money(sum((row) => row.expenseCents))}</td><td className="p-2 text-right">{money(sum((row) => row.payoutCents))}</td>
                            <td className="p-2 text-right">{money(sum((row) => row.refundCents))}</td><td className="p-2 text-right">{money(sum((row) => row.netCents))}</td>
                            <td className="p-2 text-right text-muted-foreground">{money(sum((row) => row.unmatchedCents))}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>}
    </div>;
}
