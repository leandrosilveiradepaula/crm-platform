import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { BILLING_ISSUE_LABELS } from '@/config/monthly-billing';
import { formatPrice } from '@/config/scheduling';
import type { MonthlyBillingPreview } from '@/services/MonthlyBillingPreviewService';
import { ConfirmMonthlyBalanceButton } from './ConfirmMonthlyBalanceButton';

export function MonthlyBalanceContent({ preview }: { preview: MonthlyBillingPreview | null }) {
    const date = preview ? new Intl.DateTimeFormat('pt-BR', { timeZone: preview.timeZone, dateStyle: 'short', timeStyle: 'short' }) : null;
    const globalIssues = new Map<string, number>();
    for (const issue of preview?.globalIssues ?? []) globalIssues.set(issue.reason, (globalIssues.get(issue.reason) ?? 0) + 1);
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Saldos mensais" description="Prévia das consultas realizadas e ainda não marcadas como pagas.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/revisao">Revisão financeira</Link></Button>
        </PageHeader>
        <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
            Este relatório não emite cobrança nem Pix. Ele considera pacientes com forma de pagamento “Mensal”, a partir da data de início configurada; o padrão de vencimento é dia 5. A equipe financeira deve conferir o crédito no banco antes de confirmar qualquer recebimento.
        </p>
        {!preview ? <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">Não foi possível carregar o relatório de saldos.</p>
            : !preview.startsOn ? <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">A data de início ainda não foi definida. Um administrador deve configurá-la em Configurações → Agenda → Pagamento depois da transição para a agenda do CRM. Até lá, este relatório não calcula saldos.</p>
                : <>
                    <p className="ds-type-label text-muted-foreground">Início da cobrança mensal: {preview.startsOn}. Valores com dados ausentes ou divergentes são enviados para revisão e não entram no total.</p>
                    {!preview.complete && <section role="alert" className="rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4 ds-type-body">
                        <h2 className="font-semibold text-foreground">Não é possível apresentar saldos completos</h2>
                        <p className="mt-1 text-muted-foreground">Há registros sem vínculo ou dados inconsistentes, ou a quantidade excede o limite desta leitura. Confira a agenda antes de cobrar qualquer paciente.</p>
                        {globalIssues.size > 0 && <ul className="mt-2 list-disc pl-5 ds-type-label">
                            {[...globalIssues].map(([reason, count]) => <li key={reason}>{BILLING_ISSUE_LABELS[reason as keyof typeof BILLING_ISSUE_LABELS]}{count > 1 ? ` (${count})` : ''}</li>)}
                        </ul>}
                    </section>}
                    {preview.complete && !preview.patients.length ? <p className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">Nenhum saldo mensal aberto foi encontrado para o período.</p>
                        : <ul aria-label="Saldos mensais por paciente" className="space-y-3">
                            {preview.patients.map((patient) => <li key={patient.patientId} className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                                    <h2 className="ds-type-body font-semibold text-foreground">{patient.patientName}</h2>
                                    <span className="ds-type-label text-muted-foreground">Vencimento: dia {patient.dueDay}</span>
                                </div>
                                {patient.status === 'ready' && preview.complete ? <>
                                    <p className="mt-2 ds-type-section-title font-semibold text-foreground">Saldo provisório: {formatPrice((patient.totalCents ?? 0) / 100)}</p>
                                    <ul className="mt-3 divide-y divide-border rounded-[var(--radius-control)] border border-border px-3">
                                        {patient.items.map((item) => <li key={item.appointmentId} className="flex flex-wrap justify-between gap-2 py-2 ds-type-label">
                                            <span>{item.serviceName} · {item.coverageLabel} · {date!.format(new Date(item.startsAt))}</span>
                                            <span className="font-medium text-foreground">{formatPrice(item.amountCents / 100)}</span>
                                        </li>)}
                                    </ul>
                                    <ConfirmMonthlyBalanceButton patientId={patient.patientId} patientName={patient.patientName}
                                        appointmentIds={patient.items.map((item) => item.appointmentId)} totalCents={patient.totalCents ?? 0} />
                                </> : <>
                                    <p className="mt-2 ds-type-label font-medium text-warning-readable">Revisão necessária. Nenhum total foi calculado para este paciente.</p>
                                    <ul className="mt-2 list-disc space-y-1 pl-5 ds-type-label text-muted-foreground">
                                        {patient.issues.map((issue, index) => <li key={`${issue.reason}-${index}`}>{issue.appointment}</li>)}
                                    </ul>
                                </>}
                            </li>)}
                        </ul>}
                    <p className="ds-type-label text-muted-foreground">Prévia consultada em {date!.format(new Date(preview.preparedAt))}. Não gera Pix, mensagens ou baixa de pagamento.</p>
                </>}
    </div>;
}
