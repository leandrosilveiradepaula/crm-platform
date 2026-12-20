import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { BILLING_ISSUE_LABELS } from '@/config/monthly-billing';
import { formatPrice } from '@/config/scheduling';
import type { MonthlyBillingPreview, MonthlyBillingPreviewPatient } from '@/services/MonthlyBillingPreviewService';
import { ConfirmMonthlyBalanceButton } from './ConfirmMonthlyBalanceButton';
import { IssueMonthlyPixButton } from './IssueMonthlyPixButton';
import { MonthlyPixChargeCard } from './MonthlyPixChargeCard';
import { MonthlyPixRequestPanel } from './MonthlyPixRequestPanel';
import { MonthlyWhatsAppConsent } from '@/components/leads/MonthlyWhatsAppConsent';
import { MonthlyDueDay } from '@/components/leads/MonthlyDueDay';

function PatientBalanceCard({ patient, preview, canManageWhatsApp }: {
    patient: MonthlyBillingPreviewPatient; preview: MonthlyBillingPreview; canManageWhatsApp: boolean;
}) {
    const date = new Intl.DateTimeFormat('pt-BR', {
        timeZone: preview.timeZone, dateStyle: 'short', timeStyle: 'short',
    });
    const chargedIds = new Set(patient.charge?.appointmentIds ?? []);
    const notInCharge = patient.items.filter((item) => !chargedIds.has(item.appointmentId));

    return <li className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="ds-type-body font-semibold text-foreground">{patient.patientName}</h2>
            <span className="ds-type-label text-muted-foreground">
                {patient.charge ? `Vencimento: ${patient.charge.dueOn}` : patient.pixRequest ? `Vencimento: ${patient.pixRequest.dueOn}` : `Vencimento padrão: dia ${patient.dueDay}`}
            </span>
        </div>
        {canManageWhatsApp && <MonthlyWhatsAppConsent key={`billing-whatsapp-${patient.patientId}`} leadId={patient.patientId} />}
        {canManageWhatsApp && <MonthlyDueDay key={`billing-due-${patient.patientId}`} leadId={patient.patientId} />}
        {patient.charge && <MonthlyPixChargeCard charge={patient.charge} patientName={patient.patientName} timeZone={preview.timeZone} request={patient.pixRequest} />}
        {patient.pixRequest && <MonthlyPixRequestPanel patientId={patient.patientId}
            appointmentIds={patient.items.map((item) => item.appointmentId)} totalCents={patient.totalCents}
            request={patient.pixRequest} profiles={preview.bankPixProfiles} />}
        {patient.status === 'ready' && preview.complete ? <>
            <p className="mt-3 ds-type-section-title font-semibold text-foreground">
                {patient.pixRequest && !patient.charge ? 'Saldo solicitado: ' : 'Saldo em aberto: '}
                {formatPrice(((patient.pixRequest && !patient.charge ? patient.pixRequest.amountCents : patient.totalCents) ?? 0) / 100)}
            </p>
            {patient.charge ? <>
                {notInCharge.length > 0 && <>
                    <p className="mt-2 ds-type-label text-muted-foreground">Estas consultas ainda não estão no Pix aberto. Poderão ser cobradas depois da confirmação do Pix atual:</p>
                    <ul className="mt-2 divide-y divide-border rounded-[var(--radius-control)] border border-border px-3">
                        {notInCharge.map((item) => <li key={item.appointmentId} className="flex flex-wrap justify-between gap-2 py-2 ds-type-label">
                            <span>{item.serviceName} · {item.outcome && `${item.outcome} · `}{item.coverageLabel} · {date.format(new Date(item.startsAt))}</span>
                            <span className="font-medium text-foreground">{formatPrice(item.amountCents / 100)}</span>
                        </li>)}
                    </ul>
                </>}
            </> : <>
                <ul className="mt-3 divide-y divide-border rounded-[var(--radius-control)] border border-border px-3">
                    {patient.items.map((item) => <li key={item.appointmentId} className="flex flex-wrap justify-between gap-2 py-2 ds-type-label">
                        <span>{item.serviceName} · {item.outcome && `${item.outcome} · `}{item.coverageLabel} · {date.format(new Date(item.startsAt))}</span>
                        <span className="font-medium text-foreground">{formatPrice(item.amountCents / 100)}</span>
                    </li>)}
                </ul>
                {!patient.pixRequest && preview.pixRecipientReady
                    ? <IssueMonthlyPixButton patientId={patient.patientId} appointmentIds={patient.items.map((item) => item.appointmentId)} totalCents={patient.totalCents ?? 0} />
                    : !patient.pixRequest && <p className="mt-3 ds-type-label text-muted-foreground">Configure a chave Pix, favorecido e cidade em Configurações → Agenda → Pagamento para preparar o Pix interno.</p>}
                {!patient.pixRequest && <ConfirmMonthlyBalanceButton patientId={patient.patientId} patientName={patient.patientName}
                    appointmentIds={patient.items.map((item) => item.appointmentId)} totalCents={patient.totalCents ?? 0} />}
                {!patient.pixRequest && <MonthlyPixRequestPanel patientId={patient.patientId}
                    appointmentIds={patient.items.map((item) => item.appointmentId)} totalCents={patient.totalCents}
                    request={null} profiles={preview.bankPixProfiles} />}
            </>}
        </> : <>
            {patient.status === 'review' && <>
                <p className="mt-3 ds-type-label font-medium text-warning-readable">Revisão necessária. Nenhum novo total foi calculado para este paciente.</p>
                <ul className="mt-2 list-disc space-y-1 pl-5 ds-type-label text-muted-foreground">
                    {patient.issues.map((issue, index) => <li key={`${issue.reason}-${index}`}>{issue.appointment}</li>)}
                </ul>
            </>}
        </>}
    </li>;
}

export function MonthlyBalanceContent({ preview, canManageWhatsApp = false }: { preview: MonthlyBillingPreview | null; canManageWhatsApp?: boolean }) {
    const preparedAt = preview ? new Intl.DateTimeFormat('pt-BR', {
        timeZone: preview.timeZone, dateStyle: 'short', timeStyle: 'short',
    }) : null;
    const globalIssues = new Map<string, number>();
    for (const issue of preview?.globalIssues ?? []) globalIssues.set(issue.reason, (globalIssues.get(issue.reason) ?? 0) + 1);
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Cobranças" description="Consultas realizadas, faltas e cancelamentos cobráveis ainda sem baixa, a partir do início definido pela clínica.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/revisao">Revisão financeira</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/conciliacao">Conciliação Pix</Link></Button>
        </PageHeader>
        <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
            O sistema pode preparar o Pix no vencimento configurado para cada paciente. O envio pelo WhatsApp continua manual, sem integração com o Bradesco; a equipe financeira deve conferir o crédito integral no banco antes de confirmar o recebimento.
        </p>
        {!preview ? <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">Não foi possível carregar o relatório de saldos.</p>
            : <>
                {!preview.startsOn
                    ? <p role="note" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">A data de início ainda não foi definida. Um administrador deve configurá-la em Configurações → Agenda → Pagamento depois da transição para a agenda do CRM. Nenhum saldo novo é calculado até lá.</p>
                    : <>
                        <p className="ds-type-label text-muted-foreground">Início da cobrança mensal: {preview.startsOn}. Valores com dados ausentes ou divergentes são enviados para revisão e não entram no total.</p>
                        {!preview.complete && <section role="alert" className="rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4 ds-type-body">
                            <h2 className="font-semibold text-foreground">Não é possível apresentar novos saldos completos</h2>
                            <p className="mt-1 text-muted-foreground">Há registros sem vínculo ou dados inconsistentes, ou a quantidade excede o limite desta leitura. Confira a agenda antes de gerar outra cobrança.</p>
                            {globalIssues.size > 0 && <ul className="mt-2 list-disc pl-5 ds-type-label">
                                {[...globalIssues].map(([reason, count]) => <li key={reason}>{BILLING_ISSUE_LABELS[reason as keyof typeof BILLING_ISSUE_LABELS]}{count > 1 ? ` (${count})` : ''}</li>)}
                            </ul>}
                        </section>}
                    </>}
                {preview.patients.length > 0
                    ? <ul aria-label="Cobranças por paciente" className="space-y-3">
                        {preview.patients.map((patient) => <PatientBalanceCard key={patient.patientId} patient={patient} preview={preview} canManageWhatsApp={canManageWhatsApp} />)}
                    </ul>
                    : preview.startsOn && preview.complete
                        ? <p className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">Nenhum saldo mensal aberto foi encontrado para o período.</p>
                        : null}
                <p className="ds-type-label text-muted-foreground">Prévia consultada em {preparedAt!.format(new Date(preview.preparedAt))}. Cobranças Pix abertas permanecem registradas com o código e os atendimentos incluídos.</p>
            </>}
    </div>;
}
