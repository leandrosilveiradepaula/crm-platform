import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BILLING_ISSUE_LABELS } from '@/config/monthly-billing';
import { formatPlanDate } from '@/config/payment-plan';
import { formatPrice } from '@/config/scheduling';
import type { MonthlyBillingPreview, MonthlyBillingPreviewPatient } from '@/services/MonthlyBillingPreviewService';
import { BillingReviews } from './BillingReviews';
import { BillingSelection, selectionDueOn } from './BillingSelection';
import { MonthlyPixChargeCard } from './MonthlyPixChargeCard';
import { MonthlyPixRequestPanel } from './MonthlyPixRequestPanel';
import { RedoCharge } from './RedoCharge';
import { ReplacedCharges } from './ReplacedCharges';
import { MonthlyWhatsAppConsent } from '@/components/leads/MonthlyWhatsAppConsent';
import { MonthlyDueDay } from '@/components/leads/MonthlyDueDay';

const cardClass = 'rounded-[var(--radius-panel)] border border-border bg-card p-4';

/** Something the patient owes that is not in any open charge yet. */
const toIssue = (patient: MonthlyBillingPreviewPatient) => Boolean(patient.pixRequest)
    || (patient.status === 'ready' && patient.items.some((item) => item.selectable && !item.openChargeId));
const awaiting = (patient: MonthlyBillingPreviewPatient) => patient.charges.length > 0 || patient.replacedCharges.length > 0;
const unpriced = (patient: MonthlyBillingPreviewPatient) => patient.items.some((item) => item.selectable && item.amountCents === null);
const toReview = (patient: MonthlyBillingPreviewPatient) => patient.status === 'review' || unpriced(patient);

function PatientHeader({ patient, dueOn, canManageWhatsApp }: {
    patient: MonthlyBillingPreviewPatient; dueOn: string | null; canManageWhatsApp: boolean;
}) {
    return <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="ds-type-body font-semibold text-foreground">{patient.patientName}</h2>
            <span className="ds-type-label text-muted-foreground">
                {patient.planName ?? 'Plano não identificado'}{dueOn && ` · vence em ${formatPlanDate(dueOn)}`}
            </span>
        </div>
        {canManageWhatsApp && <MonthlyWhatsAppConsent key={`billing-whatsapp-${patient.patientId}`} leadId={patient.patientId} />}
        {canManageWhatsApp && patient.dayKind === 'month' && <MonthlyDueDay key={`billing-due-${patient.patientId}`} leadId={patient.patientId} />}
    </>;
}

function IssueCard({ patient, preview, canManageWhatsApp }: {
    patient: MonthlyBillingPreviewPatient; preview: MonthlyBillingPreview; canManageWhatsApp: boolean;
}) {
    return <li className={cardClass}>
        <PatientHeader patient={patient} dueOn={selectionDueOn(patient.items.filter((item) => item.selectable))} canManageWhatsApp={canManageWhatsApp} />
        {patient.pixRequest && <MonthlyPixRequestPanel patientId={patient.patientId} totalCents={patient.pixRequest.amountCents}
            request={patient.pixRequest} profiles={preview.bankPixProfiles} />}
        {patient.status === 'ready' && preview.complete && patient.items.length > 0 && <BillingSelection
            // A changed list is checked again from the start.
            key={patient.items.map((item) => item.appointmentId).join()}
            patient={patient} timeZone={preview.timeZone} pixRecipientReady={preview.pixRecipientReady} profiles={preview.bankPixProfiles} />}
    </li>;
}

function AwaitingCard({ patient, preview, canManageWhatsApp }: {
    patient: MonthlyBillingPreviewPatient; preview: MonthlyBillingPreview; canManageWhatsApp: boolean;
}) {
    const outside = patient.items.filter((item) => item.selectable && !item.openChargeId).length;
    return <li className={cardClass}>
        <PatientHeader patient={patient} dueOn={null} canManageWhatsApp={canManageWhatsApp} />
        {patient.charges.map((charge) => <MonthlyPixChargeCard key={charge.id} charge={charge} patientName={patient.patientName} timeZone={preview.timeZone} />)}
        {outside > 0 && patient.charges.length > 0 && <p role="status" className="mt-3 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-foreground">
            {outside === 1 ? '1 consulta nova fora do Pix aberto.' : `${outside} consultas novas fora do Pix aberto.`}
        </p>}
        {(patient.creditCents ?? 0) > 0 && patient.charges.length > 0 && <p className="mt-2 ds-type-label text-muted-foreground">
            Crédito disponível para abater: {formatPrice(patient.creditCents! / 100)}. Use “Refazer cobrança” para aplicar ou quitar com crédito.
        </p>}
        {patient.status === 'ready' && preview.complete && patient.items.some((item) => item.openChargeId)
            && <RedoCharge patient={patient} timeZone={preview.timeZone} pixRecipientReady={preview.pixRecipientReady} profiles={preview.bankPixProfiles} />}
        <ReplacedCharges charges={patient.replacedCharges} patientName={patient.patientName} timeZone={preview.timeZone} />
    </li>;
}

function ReviewCard({ patient, canManageWhatsApp }: { patient: MonthlyBillingPreviewPatient; canManageWhatsApp: boolean }) {
    return <li className={cardClass}>
        <PatientHeader patient={patient} dueOn={null} canManageWhatsApp={canManageWhatsApp} />
        {patient.status === 'review' && <>
            <p className="mt-3 ds-type-label font-medium text-warning-readable">Revisão necessária. Nenhuma cobrança nova sai para este paciente até resolver.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 ds-type-label text-muted-foreground">
                {patient.issues.map((issue, index) => <li key={`${issue.reason}-${index}`}>{issue.appointment}</li>)}
            </ul>
        </>}
        {unpriced(patient) && <p className="mt-3 ds-type-label text-warning-readable">
            Há consulta sem preço confirmado. Registre o valor ou desmarque-a em “Para emitir”.
        </p>}
    </li>;
}

function PatientList({ label, patients, empty, children }: {
    label: string; patients: MonthlyBillingPreviewPatient[]; empty: string | null;
    children: (patient: MonthlyBillingPreviewPatient) => React.ReactNode;
}) {
    if (!patients.length) return empty ? <p className={`${cardClass} ds-type-body text-muted-foreground`}>{empty}</p> : null;
    return <ul aria-label={label} className="space-y-3">{patients.map(children)}</ul>;
}

/** One screen for the charges of every payment plan. */
export function MonthlyBalanceContent({ preview, canManageWhatsApp = false }: { preview: MonthlyBillingPreview | null; canManageWhatsApp?: boolean }) {
    const preparedAt = preview ? new Intl.DateTimeFormat('pt-BR', {
        timeZone: preview.timeZone, dateStyle: 'short', timeStyle: 'short',
    }) : null;
    const globalIssues = new Map<string, number>();
    for (const issue of preview?.globalIssues ?? []) globalIssues.set(issue.reason, (globalIssues.get(issue.reason) ?? 0) + 1);
    const issue = preview?.patients.filter(toIssue) ?? [];
    const open = preview?.patients.filter(awaiting) ?? [];
    const review = preview?.patients.filter(toReview) ?? [];
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Cobranças" description="Consultas cobráveis ainda sem baixa, conforme o plano de pagamento de cada paciente.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/revisao">Revisão financeira</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/conciliacao">Conciliação Pix</Link></Button>
        </PageHeader>
        <p role="note" className={`${cardClass} ds-type-body text-muted-foreground`}>
            Confira cada cobrança antes de enviar. O envio pelo WhatsApp e a baixa continuam manuais, sem integração com o Bradesco; a equipe financeira deve conferir o crédito integral no banco antes de confirmar o recebimento.
        </p>
        {!preview ? <p role="alert" className={`${cardClass} ds-type-body`}>Não foi possível carregar o relatório de saldos.</p>
            : <>
                {!preview.startsOn
                    ? <p role="note" className={`${cardClass} ds-type-body text-muted-foreground`}>A data de início ainda não foi definida. Um administrador deve configurá-la em Configurações → Agenda → Pagamento depois da transição para a agenda do CRM. Nenhum saldo novo é calculado até lá.</p>
                    : <p className="ds-type-label text-muted-foreground">Início das cobranças: {formatPlanDate(preview.startsOn)}. Valores com dados ausentes ou divergentes vão para revisão.</p>}
                {!preview.complete && <section role="alert" className="rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4 ds-type-body">
                    <h2 className="font-semibold text-foreground">Não é possível apresentar novos saldos completos</h2>
                    <p className="mt-1 text-muted-foreground">Há registros sem vínculo ou dados inconsistentes, ou a quantidade excede o limite desta leitura. Confira a agenda antes de gerar outra cobrança.</p>
                    {globalIssues.size > 0 && <ul className="mt-2 list-disc pl-5 ds-type-label">
                        {[...globalIssues].map(([reason, count]) => <li key={reason}>{BILLING_ISSUE_LABELS[reason as keyof typeof BILLING_ISSUE_LABELS]}{count > 1 ? ` (${count})` : ''}</li>)}
                    </ul>}
                </section>}
                <Tabs defaultValue={issue.length || !open.length ? 'issue' : 'open'}>
                    <TabsList layout="workspace">
                        <TabsTrigger value="issue">Para emitir ({issue.length})</TabsTrigger>
                        <TabsTrigger value="open">Aguardando pagamento ({open.length})</TabsTrigger>
                        <TabsTrigger value="review">Precisa de revisão ({review.length + preview.reviews.length})</TabsTrigger>
                    </TabsList>
                    <TabsContent value="issue">
                        <PatientList label="Cobranças para emitir" patients={issue} empty={preview.complete ? 'Nenhuma cobrança para emitir hoje.' : null}>
                            {(patient) => <IssueCard key={patient.patientId} patient={patient} preview={preview} canManageWhatsApp={canManageWhatsApp} />}
                        </PatientList>
                    </TabsContent>
                    <TabsContent value="open">
                        <PatientList label="Cobranças aguardando pagamento" patients={open} empty="Nenhuma cobrança aguardando pagamento.">
                            {(patient) => <AwaitingCard key={patient.patientId} patient={patient} preview={preview} canManageWhatsApp={canManageWhatsApp} />}
                        </PatientList>
                    </TabsContent>
                    <TabsContent value="review" className="space-y-3">
                        <BillingReviews reviews={preview.reviews} timeZone={preview.timeZone} />
                        <PatientList label="Pacientes em revisão" patients={review} empty={preview.reviews.length ? null : 'Nada para revisar.'}>
                            {(patient) => <ReviewCard key={patient.patientId} patient={patient} canManageWhatsApp={canManageWhatsApp} />}
                        </PatientList>
                    </TabsContent>
                </Tabs>
                <p className="ds-type-label text-muted-foreground">Prévia consultada em {preparedAt!.format(new Date(preview.preparedAt))}. Cobranças substituídas permanecem registradas com o código e os atendimentos incluídos.</p>
            </>}
    </div>;
}
