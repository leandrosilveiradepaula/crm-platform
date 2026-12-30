import Link from 'next/link';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { monthBounds, monthLabel, shiftMonth } from '@/config/finance-dashboard';
import { formatPrice } from '@/config/scheduling';
import type { DashboardBlock, FinancialDashboard } from '@/services/FinancialDashboardService';

const money = (cents: number) => formatPrice(cents / 100);

function Figure({ label, value, tone }: { label: string; value: string; tone?: 'warning' | 'danger' }) {
    return <div className="rounded-[var(--radius-control)] border border-border p-3">
        <dt className="ds-type-label text-muted-foreground">{label}</dt>
        <dd className={`ds-type-body font-semibold ${tone === 'warning' ? 'text-warning-readable' : tone === 'danger' ? 'text-destructive-readable' : 'text-foreground'}`}>{value}</dd>
    </div>;
}

function Panel<T>({ id, title, href, link, block, children }: { id: string; title: string; href: string; link: string; block: DashboardBlock<T>; children: (value: T) => ReactNode }) {
    return <section aria-labelledby={id} className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={id} className="ds-type-body font-semibold">{title}</h2>
            <Button asChild variant="outline" size="sm"><Link href={href}>{link}</Link></Button>
        </div>
        {block.ok ? children(block.value) : <p role="alert" className="ds-type-body text-muted-foreground">Não foi possível carregar este bloco. Abra a tela de detalhe ou tente de novo.</p>}
    </section>;
}

/** The month of the clinic's finances in four blocks; each links to the screen where the work is done. */
export function FinancialDashboardContent({ dashboard }: { dashboard: FinancialDashboard }) {
    const { month } = dashboard;
    const link = (target: string) => `/financeiro?${new URLSearchParams({ mes: target })}`;
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Painel financeiro" description={`Resumo de ${monthLabel(month)}. Cada bloco leva à tela onde o trabalho é feito.`}>
            <Button asChild variant="outline" size="sm"><Link href={link(shiftMonth(month, -1))}>Mês anterior</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href={link(shiftMonth(month, 1))}>Próximo mês</Link></Button>
        </PageHeader>
        <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
            “Recebido” e “Convênios” seguem o mês escolhido. “A receber dos pacientes” e “Repasses” mostram a situação de hoje. Isto não é extrato bancário: confira o banco antes de fechar a contabilidade.
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
            <Panel id="dash-received" title="Recebido no mês" href={`/financeiro/recebimentos?${new URLSearchParams({ inicio: `${month}-01`, fim: monthBounds(month).to })}`} link="Ver recebimentos" block={dashboard.received}>
                {(value) => <>
                    <dl className="grid gap-2 sm:grid-cols-2">
                        <Figure label="Recebido" value={money(value.receivedCents)} />
                        <Figure label="Devolvido" value={money(value.refundedCents)} tone={value.refundedCents > 0 ? 'warning' : undefined} />
                        <Figure label="Líquido do mês" value={money(value.netCents)} />
                        <Figure label="Pix das cobranças" value={money(value.pixCents)} />
                        <Figure label="Pago por convênios" value={money(value.planCents)} />
                        <Figure label="Baixas manuais" value={money(value.manualCents)} />
                        <Figure label="Pagas com crédito" value={money(value.creditCents)} />
                    </dl>
                    {value.unrecordedCount > 0 && <p className="ds-type-label text-warning-readable">{value.unrecordedCount} lançamento(s) sem valor registrado não entram nos totais.</p>}
                </>}
            </Panel>
            <Panel id="dash-owed" title="A receber dos pacientes (hoje)" href="/financeiro/saldos" link="Ver cobranças" block={dashboard.owed}>
                {(value) => <>
                    <dl className="grid gap-2 sm:grid-cols-2">
                        <Figure label="Consultas em aberto" value={money(value.owedCents)} />
                        <Figure label="Pacientes com saldo" value={String(value.patients)} />
                        <Figure label="Pix abertos" value={`${value.openPixCount} · ${money(value.openPixCents)}`} />
                        <Figure label="Pix vencidos" value={`${value.overduePixCount} · ${money(value.overduePixCents)}`} tone={value.overduePixCount > 0 ? 'danger' : undefined} />
                    </dl>
                    {value.unpricedSessions > 0 && <p className="ds-type-label text-warning-readable">{value.unpricedSessions} consulta(s) sem valor confirmado; ficam de fora do total.</p>}
                    {value.heldPatients > 0 && <p className="ds-type-label text-warning-readable">{value.heldPatients} paciente(s) com cobrança parada para conferência.</p>}
                    {value.reviewCount > 0 && <p className="ds-type-label text-warning-readable">
                        <Link className="underline underline-offset-4" href="/financeiro/revisao">{value.reviewCount} pendência(s) de revisão ({money(value.reviewCents)})</Link>: dinheiro recebido que não bate com o que se devia.
                    </p>}
                    {!value.complete && <p className="ds-type-label text-warning-readable">A lista de cobranças está incompleta; abra Cobranças para ver o motivo.</p>}
                </>}
            </Panel>
            <Panel id="dash-plans" title="Convênios no mês" href={`/financeiro/convenios?${new URLSearchParams({ inicio: `${month}-01`, fim: monthBounds(month).to })}`} link="Ver convênios" block={dashboard.plans}>
                {(value) => <>
                    <dl className="grid gap-2 sm:grid-cols-2">
                        <Figure label="Previsto dos planos" value={money(value.expectedCents)} />
                        <Figure label="Recebido dos planos" value={money(value.receivedCents)} />
                        <Figure label="A receber" value={money(value.openCents)} />
                        <Figure label="Em atraso" value={money(value.overdueCents)} tone={value.overdueCents > 0 ? 'danger' : undefined} />
                        <Figure label="Glosado" value={money(value.deniedCents)} tone={value.deniedCents > 0 ? 'warning' : undefined} />
                        <Figure label="Sessões" value={String(value.sessions)} />
                    </dl>
                    {value.unpriced > 0 && <p className="ds-type-label text-warning-readable">{value.unpriced} sessão(ões) sem o valor do plano registrado.</p>}
                </>}
            </Panel>
            <Panel id="dash-payouts" title="Repasses aos profissionais (hoje)" href="/financeiro/repasses" link="Ver repasses" block={dashboard.payouts}>
                {(value) => <>
                    {!value.enabled && <p className="ds-type-label text-muted-foreground">O aviso automático de repasse está desligado nas Regras.</p>}
                    <dl className="grid gap-2 sm:grid-cols-2">
                        <Figure label="Aguardando a nota" value={`${value.waitingCount} · ${money(value.waitingCents)}`} />
                        <Figure label="Notas atrasadas" value={String(value.lateInvoiceCount)} tone={value.lateInvoiceCount > 0 ? 'danger' : undefined} />
                        <Figure label="Nota recebida, a pagar" value={`${value.toPayCount} · ${money(value.toPayCents)}`} />
                        <Figure label="Pagos no mês" value={`${value.paidCount} · ${money(value.paidCents)}`} />
                    </dl>
                </>}
            </Panel>
        </div>
    </div>;
}
