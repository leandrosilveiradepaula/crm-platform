'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { announceRebuild } from './announce-rebuild';
import { Checkbox } from '@/components/ui/checkbox';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import { cancelMonthlyPixManualDelivery, confirmMonthlyPixChargeReceived, confirmMonthlyPixManualDelivery, sendMonthlyPixChargeWhatsApp } from '@/app/(dashboard)/financeiro/saldos/actions';
import { usePermissions } from '@/hooks/usePermissions';
import type { MonthlyBillingPixCharge, MonthlyBillingPixRequest } from '@/services/MonthlyBillingPreviewService';

export function MonthlyPixChargeCard({ charge, patientName, timeZone }: {
    charge: MonthlyBillingPixCharge; patientName: string; timeZone: string;
}) {
    const request: MonthlyBillingPixRequest | null = charge.request;
    const router = useRouter();
    const { can } = usePermissions();
    const [copied, setCopied] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [sendOpen, setSendOpen] = useState(false);
    const [sendConfirmed, setSendConfirmed] = useState(false);
    const [checkedConversation, setCheckedConversation] = useState(false);
    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState(charge.whatsappNotificationStatus === 'sent_automatic' || charge.whatsappNotificationStatus === 'sent_manual');
    const [sendError, setSendError] = useState<string | null>(null);
    const [sendNotice, setSendNotice] = useState<string | null>(null);
    const [manualUrl, setManualUrl] = useState<string | null>(null);
    const [manualQr, setManualQr] = useState<string | null>(null);
    const [confirmingManual, setConfirmingManual] = useState(false);
    const [manualPrepared, setManualPrepared] = useState(false);
    const [cancelManualOpen, setCancelManualOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const dueOn = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'long' })
        .format(new Date(`${charge.dueOn}T12:00:00Z`));
    const createdAt = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short', timeStyle: 'short' })
        .format(new Date(charge.createdAt));
    const noticeAt = charge.whatsappNotificationSentAt
        ? new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(charge.whatsappNotificationSentAt)) : null;
    const itemDate = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short', timeStyle: 'short' });
    const whatsappNotice: Record<MonthlyBillingPixCharge['whatsappNotificationStatus'], string> = {
        not_queued: charge.createdVia === 'automatic' ? 'Não enviada automaticamente. A equipe pode conferir a autorização e enviar manualmente.' : '',
        pending: 'Envio automático aguardando processamento.',
        sending: 'Envio pelo WhatsApp em andamento.',
        sent_automatic: `Enviada automaticamente pelo WhatsApp${noticeAt ? ` em ${noticeAt}` : ''}.`,
        sent_manual: `Enviada pela equipe pelo WhatsApp${noticeAt ? ` em ${noticeAt}` : ''}.`,
        needs_review: 'O envio automático precisa de revisão. Confira a conversa antes de tentar novamente.',
        suppressed: 'Não enviada automaticamente: a autorização do paciente não estava ativa quando a cobrança foi preparada.',
    };
    const localManualPending = !request && (manualPrepared || (charge.whatsappNotificationStatus === 'needs_review' && charge.whatsappNotificationDetail === 'manual_link_pending'));
    const manualDeliveryPending = request?.status === 'manual_pending' || localManualPending;
    const needsConversationReview = request?.status === 'needs_review' || (charge.whatsappNotificationStatus === 'needs_review' && !localManualPending);
    const alreadySent = sent || request?.status === 'sent' || charge.whatsappNotificationStatus === 'sent_automatic' || charge.whatsappNotificationStatus === 'sent_manual';
    const notificationMessage = localManualPending
        ? 'Mensagem preparada para envio manual. Ainda não há confirmação de envio.'
        : charge.whatsappNotificationStatus === 'suppressed' && charge.whatsappNotificationDetail === 'operator_confirmed_not_sent'
            ? 'A equipe registrou que a tentativa anterior não foi enviada.'
        : charge.whatsappNotificationStatus === 'needs_review' && charge.whatsappNotificationDetail === 'approved_template_required_outside_24h'
        ? 'A janela de 24 horas terminou e não há modelo aprovado configurado. Use o envio manual e confira a conversa antes de repetir.'
        : charge.whatsappNotificationStatus === 'suppressed' && charge.whatsappNotificationDetail === 'automatic_delivery_disabled'
            ? 'Envio automático cancelado porque a automação foi desligada antes do envio. A equipe pode enviar manualmente.'
            : charge.whatsappNotificationStatus === 'suppressed' && charge.whatsappNotificationDetail === 'phone_changed_since_consent'
                ? 'Não enviada: o telefone mudou desde a autorização. Confirme novamente a autorização para este número.'
                : charge.whatsappNotificationStatus === 'suppressed' && charge.whatsappNotificationDetail === 'consent_missing_or_revoked'
                    ? 'Não enviada: a autorização do paciente foi revogada ou não está ativa.'
                    : charge.whatsappNotificationStatus === 'needs_review' && charge.whatsappNotificationDetail === 'charge_has_paid_sessions'
                        ? 'Não enviada: há consulta desta cobrança já marcada como paga. Confira com o Financeiro antes de cobrar.'
                        : whatsappNotice[charge.whatsappNotificationStatus];

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(charge.payload);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setError('Não foi possível copiar. Selecione o código Pix e copie manualmente.');
        }
    };

    const confirm = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = await confirmMonthlyPixChargeReceived(charge.id);
            if (!result.success) { setError(result.error); return; }
            setConfirmOpen(false);
            announceRebuild(result);
            router.refresh();
        } catch {
            setError('Não foi possível confirmar. Atualize o relatório e confira o crédito no banco.');
        } finally {
            setSaving(false);
        }
    };

    const sendWhatsApp = async () => {
        setSending(true);
        setSendError(null);
        setSendNotice(null);
        setManualUrl(null);
        setManualQr(null);
        try {
            const result = await sendMonthlyPixChargeWhatsApp(charge.id, sendConfirmed,
                needsConversationReview ? checkedConversation : false);
            if (!result.ok) {
                setSendError(result.message);
                setSendConfirmed(false);
                return;
            }
            setSendOpen(false);
            setSendConfirmed(false);
            if (result.mode === 'crm') {
                setSent(true);
                setSendNotice('QR e código Pix enviados pela conexão do CRM e registrados na conversa. O pagamento continua aberto até a conferência bancária.');
            } else {
                if (!request) setManualPrepared(true);
                setManualUrl(result.url);
                setManualQr(result.qrCodeDataUrl);
                setSendNotice(result.notice);
                router.refresh();
            }
        } catch {
            setSendError('Não foi possível enviar. Confira a conversa antes de tentar novamente.');
            setSendConfirmed(false);
            setCheckedConversation(false);
        } finally {
            setSending(false);
        }
    };

    const confirmManualDelivery = async () => {
        setConfirmingManual(true);
        setSendError(null);
        try {
            const result = await confirmMonthlyPixManualDelivery(charge.id);
            if (!result.success) { setSendError(result.error); return; }
            setSendNotice('Envio manual registrado. O pagamento continua aberto até a conferência do crédito no banco.');
            setManualPrepared(false);
            setSent(true);
            setManualUrl(null);
            setManualQr(null);
            router.refresh();
        } catch { setSendError('Não foi possível registrar o envio manual. Atualize a fila.'); }
        finally { setConfirmingManual(false); }
    };

    const cancelManualDelivery = async () => {
        setConfirmingManual(true);
        setSendError(null);
        try {
            const result = await cancelMonthlyPixManualDelivery(charge.id);
            if (!result.success) { setSendError(result.error); return; }
            setCancelManualOpen(false);
            setManualPrepared(false);
            setManualUrl(null);
            setManualQr(null);
            setSendNotice('Tentativa registrada como não enviada. Você pode preparar uma nova mensagem.');
            router.refresh();
        } catch { setSendError('Não foi possível registrar a tentativa. Atualize a cobrança.'); }
        finally { setConfirmingManual(false); }
    };

    return <section aria-label={`Pix de ${patientName}`} className="mt-4 rounded-[var(--radius-control)] border border-primary/30 bg-primary/5 p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="ds-type-body font-semibold text-foreground">Pix preparado para esta cobrança</h3>
            <span className="ds-type-label text-muted-foreground">Vence em {dueOn}</span>
        </div>
        <p className="mt-1 ds-type-label text-muted-foreground">
            {formatPrice(charge.amountCents / 100)} · {charge.createdVia === 'automatic' ? 'gerado automaticamente' : charge.createdVia === 'bank' ? 'código fornecido pelo banco' : 'gerado pelo CRM'} · identificador {charge.txid} · preparado em {createdAt}
        </p>
        {(charge.reservedCreditCents ?? 0) > 0 && <p className="mt-1 ds-type-label text-foreground">
            Crédito abatido: {formatPrice(charge.reservedCreditCents! / 100)} · Total das consultas: {formatPrice((charge.amountCents + charge.reservedCreditCents!) / 100)}
        </p>}
        {whatsappNotice[charge.whatsappNotificationStatus] && <p role="status" className="mt-2 rounded-[var(--radius-control)] border border-border bg-background/70 p-2 ds-type-label text-muted-foreground">
            {notificationMessage}
        </p>}
        <ul aria-label="Consultas incluídas no Pix" className="mt-2 divide-y divide-border rounded-[var(--radius-control)] border border-border bg-background/70 px-3">
            {charge.items.map((item) => <li key={item.appointmentId} className="flex flex-wrap justify-between gap-2 py-2 ds-type-label">
                <span>{item.serviceName} · {item.outcome && `${item.outcome} · `}{item.coverageLabel} · {itemDate.format(new Date(item.startsAt))}</span>
                <span className="font-medium text-foreground">{formatPrice(item.amountCents / 100)}</span>
            </li>)}
        </ul>
        {charge.qrCodeDataUrl && <Image src={charge.qrCodeDataUrl} width={256} height={256} unoptimized alt={`QR Code Pix de ${formatPrice(charge.amountCents / 100)} para ${patientName}`} className="my-3 size-64 max-w-full rounded-[var(--radius-control)] border border-border bg-white p-2" />}
        <label htmlFor={`pix-payload-${charge.id}`} className="block ds-type-label font-medium text-foreground">Código Pix copia e cola</label>
        <textarea id={`pix-payload-${charge.id}`} readOnly value={charge.payload} rows={3}
            className="mt-1 w-full resize-y rounded-[var(--radius-control)] border border-border bg-background p-2 font-mono ds-type-label text-foreground" />
        <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
                {copied ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
                {copied ? 'Copiado' : 'Copiar código Pix'}
            </Button>
            {can('billing:confirm') && <>
                <Button type="button" variant="outline" size="sm" disabled={sending || alreadySent || manualDeliveryPending}
                    onClick={() => { setSendError(null); setSendNotice(null); setManualUrl(null); setManualQr(null); setSendConfirmed(false); setCheckedConversation(false); setSendOpen(true); }}>
                    {manualDeliveryPending ? 'Envio manual pendente' : alreadySent ? 'Enviada pelo WhatsApp' : 'Enviar cobrança pelo WhatsApp'}
                </Button>
                <Button type="button" size="sm" onClick={() => { setError(null); setConfirmOpen(true); }}>
                    Confirmar Pix recebido
                </Button>
            </>}
        </div>
        <p className="mt-2 text-metadata-ui text-muted-foreground">
            O envio pelo CRM leva o código copia e cola. Se a janela da API oficial estiver fechada, o CRM abre uma mensagem para revisão e envio manual. O sistema não consulta o Bradesco nem confirma pagamentos.
        </p>
        {error && <p role="alert" className="mt-2 ds-type-label text-destructive-readable">{error}</p>}
        {sendError && <p role="alert" className="mt-2 ds-type-label text-destructive-readable">{sendError}</p>}
        {sendNotice && <div role="status" className="mt-2 space-y-2 ds-type-label text-muted-foreground">
            <p>{sendNotice}</p>
            {manualQr && request?.status !== 'manual_pending' && <a href={manualQr} download={`pix-${charge.txid}.png`} className="inline-flex rounded-[var(--radius-control)] border border-border bg-background p-2 ds-type-label text-foreground">Baixar imagem do QR Pix</a>}
            {manualUrl && <Button asChild size="sm" variant="outline">
                <a href={manualUrl} target="_blank" rel="noopener noreferrer">Revisar e enviar no WhatsApp</a>
            </Button>}
        </div>}
        {manualDeliveryPending && can('billing:confirm') && <div role="status" className="mt-3 space-y-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-foreground">
            <p>Envie a mensagem e a imagem QR pelo WhatsApp. Confirme aqui depois; isso registra a entrega, mas não confirma o pagamento.</p>
            {charge.qrCodeDataUrl && <a href={charge.qrCodeDataUrl} download={`pix-${charge.txid}.png`} className="inline-flex rounded-[var(--radius-control)] border border-border bg-background p-2 ds-type-label text-foreground">Baixar imagem do QR Pix</a>}
            <Button type="button" size="sm" disabled={confirmingManual} onClick={() => void confirmManualDelivery()}>
                {confirmingManual ? 'Registrando…' : 'Confirmei o envio manual'}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={confirmingManual} onClick={() => setCancelManualOpen(true)}>Não enviei a mensagem</Button>
        </div>}
        <Dialog open={cancelManualOpen} onOpenChange={setCancelManualOpen}>
            <DialogContent>
                <DialogHeader><DialogTitle>Registrar tentativa não enviada</DialogTitle>
                    <DialogDescription>Confira a conversa no WhatsApp. Só continue se a mensagem desta cobrança não foi enviada; isso permitirá preparar outra tentativa.</DialogDescription>
                </DialogHeader>
                <DialogFooter><Button type="button" variant="outline" onClick={() => setCancelManualOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={confirmingManual} onClick={() => void cancelManualDelivery()}>Conferi: não foi enviada</Button></DialogFooter>
            </DialogContent>
        </Dialog>
        {can('billing:confirm') && <Dialog open={sendOpen} onOpenChange={(next) => {
            if (!sending) { setSendOpen(next); if (!next) setSendConfirmed(false); }
        }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Enviar cobrança pelo WhatsApp</DialogTitle>
                    <DialogDescription>
                        O envio exige a autorização de cobrança registrada para o número atual do paciente. O CRM usa a conexão ativa da organização: a API oficial só envia durante a janela de 24 horas; a Evolution envia pela conexão cadastrada. Sem conexão ou sem janela oficial aberta, prepara uma mensagem para você conferir e enviar manualmente. O pagamento continua pendente até a conferência financeira.
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Valor</dt><dd className="font-semibold text-foreground">{formatPrice(charge.amountCents / 100)}</dd></div>
                    <div><dt className="text-muted-foreground">Vencimento</dt><dd className="font-medium text-foreground">{dueOn}</dd></div>
                    <div><dt className="text-muted-foreground">Consultas incluídas</dt><dd className="font-medium text-foreground">{charge.items.length}</dd></div>
                    <div className="sm:col-span-2"><dt className="text-muted-foreground">Código Pix copia e cola</dt><dd className="max-h-24 overflow-y-auto break-all font-mono text-foreground">{charge.payload}</dd></div>
                </dl>
                <label htmlFor={`pix-whatsapp-confirm-${charge.id}`} className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border p-3 ds-type-label text-foreground">
                    <Checkbox id={`pix-whatsapp-confirm-${charge.id}`} checked={sendConfirmed}
                        onCheckedChange={(checked) => setSendConfirmed(checked === true)} />
                    <span>Confirmei que este número pertence ao paciente e que ele autorizou receber a cobrança por WhatsApp.</span>
                </label>
                {needsConversationReview && <label htmlFor={`pix-whatsapp-review-${charge.id}`} className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-foreground">
                    <Checkbox id={`pix-whatsapp-review-${charge.id}`} checked={checkedConversation}
                        onCheckedChange={(checked) => setCheckedConversation(checked === true)} />
                    <span>Conferi a conversa e não encontrei o envio anterior inconclusivo. Posso tentar novamente.</span>
                </label>}
                {sendError && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{sendError}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={sending} onClick={() => { setSendOpen(false); setSendConfirmed(false); }}>Voltar</Button>
                    <Button type="button" disabled={sending || !sendConfirmed || (needsConversationReview && !checkedConversation)} onClick={() => void sendWhatsApp()}>
                        {sending ? 'Enviando…' : 'Confirmar e enviar'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>}
        {can('billing:confirm') && <Dialog open={confirmOpen} onOpenChange={(next) => { if (!saving) setConfirmOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Confirmar Pix recebido</DialogTitle>
                    <DialogDescription>Compare o valor integral e o crédito no extrato bancário. O comprovante do paciente, sozinho, não confirma o recebimento.</DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Consultas nesta cobrança</dt><dd className="font-medium text-foreground">{charge.items.length}</dd></div>
                    <div><dt className="text-muted-foreground">Valor integral</dt><dd className="font-semibold text-foreground">{formatPrice(charge.amountCents / 100)}</dd></div>
                    {(charge.reservedCreditCents ?? 0) > 0 && <div><dt className="text-muted-foreground">Abatimento de crédito</dt><dd className="font-medium text-foreground">{formatPrice(charge.reservedCreditCents! / 100)}</dd></div>}
                    <div><dt className="text-muted-foreground">Identificador Pix</dt><dd className="font-mono text-foreground">{charge.txid}</dd></div>
                </dl>
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setConfirmOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void confirm()}>{saving ? 'Salvando…' : 'Conferi o crédito integral'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>}
    </section>;
}
