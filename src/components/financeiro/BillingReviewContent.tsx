import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import type { BillingReviewPage } from '@/services/BillingReviewService';
import { ConfirmAppointmentPaymentButton } from './ConfirmAppointmentPaymentButton';
import { RecordRefundButton } from './RecordRefundButton';
import { RefundReceiptLink } from './RefundReceiptLink';
import { ReviewPatientCreditButton } from './ReviewPatientCreditButton';

export function BillingReviewContent({ page, resolutions = false }: { page: BillingReviewPage | null; resolutions?: boolean }) {
    const next = page?.next ? `/financeiro/revisao?${new URLSearchParams({ antes: page.next.before, consulta: page.next.id, ...(resolutions ? { pendencias: '1' } : {}) })}` : null;
    const date = page ? new Intl.DateTimeFormat('pt-BR', { timeZone: page.timeZone, dateStyle: 'short', timeStyle: 'short' }) : null;
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Revisão financeira" description={resolutions ? 'Créditos a aplicar e devoluções a fazer. Confira o histórico antes de movimentar valores.' : 'Presenças, faltas e horários cancelados com cobrança na agenda do CRM.'}>
            <Button asChild variant="outline" size="sm"><Link href={resolutions ? '/financeiro/revisao' : '/financeiro/revisao?pendencias=1'}>{resolutions ? 'Consultas cobráveis' : 'Créditos e devoluções'}</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/saldos">Cobranças</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/recebimentos">Recebimentos</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/conciliacao">Conciliação Pix</Link></Button>
        </PageHeader>
        <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
            {resolutions ? 'Esta lista registra decisões. Créditos confirmados aqui ficam disponíveis para abatimento em Cobranças; a devolução ao paciente é feita fora do CRM e depois baixada aqui.'
                : 'Compare os pagamentos com o extrato bancário antes de confirmar. Estar nesta lista não significa que a consulta está em aberto. Consultas antigas são tratadas manualmente.'}
        </p>
        {!page ? <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">Não foi possível carregar a revisão financeira ou seu perfil não tem acesso.</p>
            : !page.items.length ? <p className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">{resolutions ? 'Nenhum crédito ou devolução nesta página.' : 'Nenhuma consulta realizada, falta ou cancelamento cobrável nesta página.'}</p>
                : <ul aria-label="Consultas para revisão financeira" className="space-y-3">
                    {page.items.map((item) => <li key={item.appointmentId} className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                            <p className="ds-type-body font-semibold text-foreground">{item.patientName}</p>
                            <time className="ds-type-label text-muted-foreground" dateTime={item.startsAt}>{date!.format(new Date(item.startsAt))}</time>
                        </div>
                        <p className="mt-1 ds-type-label text-muted-foreground">{item.serviceName} · {item.professionalName}{item.outcome && ` · ${item.outcome}`}</p>
                        {item.resolution ? <div className="mt-3 break-words ds-type-body text-foreground">
                            <strong>{item.resolution.kind === 'credit' ? 'Crédito a aplicar' : 'Devolução a fazer'} · {formatPrice(item.resolution.amountCents / 100)}</strong>
                            <p className="ds-type-label text-muted-foreground">Pagamento mantido. Decisão em {date!.format(new Date(item.resolution.decidedAt))} por {item.resolution.decidedBy || 'usuário indisponível'}.</p>
                            {item.resolution.kind === 'credit' && (item.credit ? <>
                                <p className="ds-type-label text-muted-foreground">{item.credit.status === 'review' ? 'Aguardando conferência do Financeiro'
                                    : `Saldo registrado: ${formatPrice(item.credit.availableCents / 100)}`}</p>
                                {item.credit.status === 'review' && <ReviewPatientCreditButton id={item.credit.id} originalCents={item.resolution.amountCents} />}
                            </> : <p className="ds-type-label text-warning-readable">Saldo indisponível para conferência.</p>)}
                            {item.resolution.kind === 'refund' && <>
                                {item.refundInstallments?.map((part) => <p key={part.id} className="ds-type-label text-muted-foreground">
                                    Devolvido {formatPrice(part.amountCents / 100)} em {date!.format(new Date(part.refundedAt))}{part.reference && ` · ${part.reference}`}{part.hasReceipt && <> · <RefundReceiptLink installmentId={part.id} /></>}
                                </p>)}
                                {item.refund
                                    ? <p className="ds-type-label text-muted-foreground">Devolução concluída em {date!.format(new Date(item.refund.refundedAt))}</p>
                                    : <RecordRefundButton appointmentId={item.appointmentId} totalCents={item.resolution.amountCents}
                                        returnedCents={(item.refundInstallments ?? []).reduce((sum, part) => sum + part.amountCents, 0)} />}
                            </>}
                        </div> :
                        <dl className="mt-3 grid gap-2 ds-type-label sm:grid-cols-2">
                            <div><dt className="text-muted-foreground">Valor da consulta</dt><dd className="font-medium text-foreground">{item.priceMismatch ? 'Paciente ou serviço mudou; revisar valor' : item.price ? `${formatPrice(item.price.amountCents / 100)} · ${item.price.coverageLabel}` : 'Valor não registrado'}</dd></div>
                            <div>
                                <dt className="text-muted-foreground">Pagamento</dt>
                                <dd className="font-medium text-foreground">{item.paymentStatus === 'paid' ? 'Pagamento anterior registrado; conferir' : item.paymentStatus === 'pending' ? 'Pagamento anterior pendente; conferir' : 'Pagamento não verificado'}</dd>
                                {item.paymentStatus === 'pending' && <ConfirmAppointmentPaymentButton
                                    appointmentId={item.appointmentId}
                                    appointment={`${item.patientName} · ${item.serviceName} · ${date!.format(new Date(item.startsAt))}`}
                                    amount={item.priceMismatch ? 'Valor divergente; confira no extrato antes de confirmar' : item.price ? `${formatPrice(item.price.amountCents / 100)} · ${item.price.coverageLabel}` : 'Sem valor registrado; confirme com outra referência no banco'}
                                />}
                            </div>
                        </dl>}
                    </li>)}
                </ul>}
        {next && <Button asChild variant="outline"><Link href={next}>Mais consultas</Link></Button>}
    </div>;
}
