import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import type { DmedReport, DmedRow } from '@/lib/finance/dmed';

const cardClass = 'rounded-[var(--radius-panel)] border border-border bg-card p-4';
const money = (cents: number) => formatPrice(cents / 100);

function Rows({ label, rows }: { label: string; rows: DmedRow[] }) {
    return <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
        <table className="w-full ds-type-label">
            <caption className="sr-only">{label}</caption>
            <thead><tr className="text-left text-muted-foreground">
                <th scope="col" className="p-2">Pagador</th><th scope="col" className="p-2">CPF</th><th scope="col" className="p-2">Paciente</th><th scope="col" className="p-2">CPF</th>
                <th scope="col" className="p-2 text-right">Recebido</th><th scope="col" className="p-2 text-right">Devolvido</th><th scope="col" className="p-2 text-right">Líquido</th>
                <th scope="col" className="p-2">Pendências</th>
            </tr></thead>
            <tbody>
                {rows.map((row) => <tr key={row.patientId} className="border-t border-border text-foreground">
                    <td className="p-2">{row.payerName || '—'}</td><td className="p-2">{row.payerCpf || '—'}</td>
                    <td className="p-2">{row.beneficiaryName}</td>
                    <td className="p-2">{row.beneficiaryCpf || '—'}</td>
                    <td className="p-2 text-right">{money(row.receivedCents)}</td><td className="p-2 text-right">{money(row.refundedCents)}</td>
                    <td className="p-2 text-right font-semibold">{money(row.netCents)}</td>
                    <td className="p-2 text-warning-readable">{row.issues.join('; ')}</td>
                </tr>)}
            </tbody>
        </table>
    </div>;
}

export function DmedContent({ year, report }: { year: number; report: DmedReport | null }) {
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="DMED" description="Apoio à declaração anual: quanto cada pagador pessoa física pagou e quem foi atendido.">
            {report && <Button asChild variant="outline" size="sm"><a href={`/api/financeiro/dmed?ano=${year}`}>Baixar CSV</a></Button>}
        </PageHeader>
        <form method="get" className={`${cardClass} flex flex-wrap items-end gap-3`}>
            <label className="ds-type-label">Ano dos pagamentos
                <input type="number" name="ano" min={2020} max={2100} defaultValue={year} className="mt-1 block rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground" />
            </label>
            <Button type="submit" size="sm">Ver</Button>
        </form>
        <p role="note" className={`${cardClass} ds-type-body text-muted-foreground`}>
            Entram os créditos do extrato ligados a cobranças, pelo dia no banco; convênios ficam de fora. O pagador é o responsável financeiro cadastrado hoje ou, sem ele, o próprio paciente.
            O CPF é corrigido na ficha do paciente. A DMED aceita a data de nascimento de paciente sem CPF: ela fica na ficha do paciente e ainda não sai neste relatório. O prazo é o último dia útil de fevereiro do ano seguinte. Confira com o contador: este relatório não é o arquivo da declaração.
        </p>
        {!report ? <p role="alert" className={`${cardClass} ds-type-body`}>Não foi possível gerar o relatório.</p> : <>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {([['Recebido', money(report.receivedCents)], ['Devolvido', money(report.refundedCents)], ['Líquido', money(report.netCents)], ['Com pendência', `${report.pendingCount} de ${report.rows.length}`]] as const).map(([label, value]) =>
                    <div key={label} className={cardClass}>
                        <dt className="ds-type-label text-muted-foreground">{label}</dt>
                        <dd className="ds-type-body font-semibold text-foreground">{value}</dd>
                    </div>)}
            </dl>
            {report.rows.length ? <Rows label={`Pagamentos de pessoas físicas em ${year}`} rows={report.rows} />
                : <p className={`${cardClass} ds-type-body text-muted-foreground`}>Nenhum recebimento de pessoa física neste ano.</p>}
            {report.companyRows.length > 0 && <section className="space-y-2">
                <h2 className="ds-type-body font-semibold text-foreground">Pagos por empresa (não entram na DMED)</h2>
                <Rows label="Pagamentos feitos por empresa" rows={report.companyRows} />
            </section>}
        </>}
    </div>;
}
