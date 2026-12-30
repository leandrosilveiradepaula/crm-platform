'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, FileImage, FileText, LoaderCircle, ScanText, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import type { ServiceAgentLlmProvider } from '@/config/service-agent-llm';
import type { PixReceiptListItem } from '@/services/PixReceiptService';
import { extractMonthlyPixReceipt, getMonthlyPixReceiptUrl } from '@/app/(dashboard)/financeiro/comprovantes/actions';

type AiView = { provider: ServiceAgentLlmProvider; model: string; hasKey: boolean };

function providerName(provider: ServiceAgentLlmProvider) {
    return provider === 'openai' ? 'OpenAI' : 'Anthropic';
}

function dateTime(value: string) {
    const at = Date.parse(value);
    return Number.isFinite(at) ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(at) : 'Data indisponível';
}

function date(value: string) {
    const at = Date.parse(`${value}T12:00:00.000Z`);
    return Number.isFinite(at) ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeZone: 'UTC' }).format(at) : 'Data indisponível';
}

function fileSize(value: number | null) {
    if (!value || !Number.isFinite(value)) return 'Tamanho desconhecido';
    return value >= 1024 * 1024 ? `${(value / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
}

function receiptType(mime: PixReceiptListItem['mimeType']) {
    return mime === 'application/pdf' ? 'PDF' : 'Imagem';
}

export function PixReceiptsContent({ items: initialItems, error, ai }: { items: PixReceiptListItem[]; error: string | null; ai: AiView }) {
    const [items, setItems] = useState(initialItems);
    const [fileLinks, setFileLinks] = useState<Record<string, string>>({});
    const [fileLoading, setFileLoading] = useState<string | null>(null);
    const [extracting, setExtracting] = useState<string | null>(null);
    const [active, setActive] = useState<PixReceiptListItem | null>(null);
    const [confirmAi, setConfirmAi] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    const loadFile = async (proofId: string) => {
        setFileLoading(proofId);
        setActionError(null);
        try {
            const url = await getMonthlyPixReceiptUrl(proofId);
            setFileLinks((previous) => ({ ...previous, [proofId]: url }));
        } catch {
            setActionError('Não foi possível gerar o link seguro do arquivo. Atualize a página e tente novamente.');
        } finally {
            setFileLoading(null);
        }
    };

    const readReceipt = async () => {
        if (!active || !confirmAi) return;
        setExtracting(active.id);
        setActionError(null);
        try {
            const result = await extractMonthlyPixReceipt(active.id, confirmAi);
            if (!result.ok) {
                setActionError(result.message);
                return;
            }
            setItems((previous) => previous.map((item) => item.id === active.id ? {
                ...item,
                extractionStatus: 'read',
                isPixReceipt: result.value.isPixReceipt,
                extractedAmountCents: result.value.amountCents,
                extractedDate: result.value.transactionDate,
                extractedTxid: result.value.txid,
                extractedEndToEndId: result.value.endToEndId,
                extractedProvider: ai.provider,
                extractedModel: ai.model,
            } : item));
            setActive(null);
            setConfirmAi(false);
        } catch {
            setActionError('Não foi possível ler este comprovante. Ele continua disponível para conferência manual.');
        } finally {
            setExtracting(null);
        }
    };

    return <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 className="ds-type-heading text-foreground">Comprovantes Pix</h1>
                <p className="mt-1 max-w-3xl ds-type-body text-muted-foreground">
                    Comprovantes enviados por WhatsApp. Eles não quitam nada: o pagamento aguarda o extrato, e a leitura da IA é somente uma sugestão.
                </p>
            </div>
            <Button asChild variant="outline"><Link href="/financeiro/conciliacao">Abrir conciliação Pix</Link></Button>
        </header>
        <p className="mb-4 ds-type-label text-muted-foreground">Mostrando até os 200 comprovantes mais recentes.</p>

        <div className="mb-5 flex items-start gap-2 rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4 ds-type-label text-warning-readable">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <p>O arquivo fica privado para Financeiro e Administrador. O CRM não envia confirmação automática ao paciente, não marca pagamento como recebido e não aceita um comprovante como prova de crédito bancário.</p>
        </div>

        {error && <p role="alert" className="mb-4 rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
        {actionError && <p role="alert" className="mb-4 rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{actionError}</p>}
        {!error && items.length === 0 && <div className="rounded-[var(--radius-panel)] border border-border bg-card p-8 text-center">
            <FileText aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
            <h2 className="mt-3 ds-type-body font-semibold text-foreground">Nenhum comprovante recebido</h2>
            <p className="mt-1 ds-type-label text-muted-foreground">Quando um paciente enviar uma imagem ou PDF identificado como comprovante, ou alguém usar “Salvar como comprovante” na conversa, ele aparecerá aqui.</p>
        </div>}

        <div className="grid gap-4">
            {items.map((item) => {
                const canReadImage = item.mimeType !== 'application/pdf' && item.ingestStatus === 'stored' && item.extractionStatus !== 'read'
                    && item.fileSize !== null && item.fileSize <= 4 * 1024 * 1024;
                const amountMatches = item.extractedAmountCents !== null && item.extractedAmountCents === item.chargeAmountCents;
                const state = item.chargeStatus === 'paid' ? 'Pix confirmado no CRM' : item.awaitingStatement ? 'Aguardando extrato'
                    : item.chargeStatus === null ? 'Sem cobrança' : item.chargeStatus === 'replaced' ? 'Cobrança substituída' : 'Cobrança ainda aberta';
                return <article key={item.id} className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <h2 className="ds-type-body font-semibold text-foreground">{item.patientName}</h2>
                            <p className="mt-1 ds-type-label text-muted-foreground">Recebido em {dateTime(item.receivedAt)} · {receiptType(item.mimeType)} · {fileSize(item.fileSize)}</p>
                        </div>
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ds-type-label font-medium ${item.chargeStatus === 'paid' ? 'bg-success-subtle text-success-readable' : 'bg-warning-subtle text-warning-readable'}`}>
                            {item.chargeStatus === 'paid' ? <CheckCircle2 aria-hidden="true" className="size-3.5" /> : <AlertCircle aria-hidden="true" className="size-3.5" />}
                            {state}
                        </span>
                    </div>

                    <dl className="mt-4 grid gap-x-6 gap-y-3 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div><dt className="ds-type-label text-muted-foreground">Valor da cobrança</dt><dd className="ds-type-body font-semibold text-foreground">{item.chargeAmountCents === null ? 'Sem cobrança' : formatPrice(item.chargeAmountCents / 100)}</dd></div>
                        <div><dt className="ds-type-label text-muted-foreground">Vencimento</dt><dd className="ds-type-body text-foreground">{item.dueOn === null ? 'Sem cobrança' : date(item.dueOn)}</dd></div>
                        {item.extractionStatus === 'read' && <>
                            <div><dt className="ds-type-label text-muted-foreground">Valor lido pela IA</dt><dd className="ds-type-body font-semibold text-foreground">{item.extractedAmountCents === null ? 'Não identificado' : formatPrice(item.extractedAmountCents / 100)}</dd></div>
                            <div><dt className="ds-type-label text-muted-foreground">Data no comprovante</dt><dd className="ds-type-body text-foreground">{item.extractedDate ? date(item.extractedDate) : 'Não identificada'}</dd></div>
                            {item.extractedTxid && <div><dt className="ds-type-label text-muted-foreground">TxID lido</dt><dd className="ds-type-label break-all font-mono text-foreground">{item.extractedTxid}</dd></div>}
                            {item.extractedEndToEndId && <div><dt className="ds-type-label text-muted-foreground">Identificador da transação</dt><dd className="ds-type-label break-all font-mono text-foreground">{item.extractedEndToEndId}</dd></div>}
                        </>}
                    </dl>

                    {item.extractionStatus === 'read' && <p className={`mt-3 ds-type-label ${item.isPixReceipt && amountMatches ? 'text-success-readable' : 'text-warning-readable'}`}>
                        {item.isPixReceipt
                            ? amountMatches ? 'A imagem parece ser um comprovante Pix e o valor lido coincide. Ainda confira a entrada no extrato bancário.' : 'A imagem parece ser um comprovante Pix, mas o valor não coincide ou não foi identificado. Confira no banco antes de qualquer baixa.'
                            : 'A imagem não foi identificada como comprovante Pix. Confira manualmente.'}
                        {item.extractedProvider && ` · Leitura via ${providerName(item.extractedProvider)}${item.extractedModel ? ` (${item.extractedModel})` : ''}.`}
                    </p>}
                    {item.ingestStatus === 'failed' && <p className="mt-3 ds-type-label text-warning-readable">Não foi possível guardar o arquivo. Peça ao paciente para reenviá-lo como imagem ou PDF.</p>}
                    {item.ingestStatus === 'pending' && <p className="mt-3 ds-type-label text-muted-foreground">Arquivo recebido; o armazenamento privado ainda não terminou.</p>}

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                        {item.ingestStatus === 'stored' && <Button type="button" size="sm" variant="outline" disabled={fileLoading === item.id} onClick={() => void loadFile(item.id)}>
                            {fileLoading === item.id ? <LoaderCircle className="mr-1 size-4 animate-spin" /> : item.mimeType === 'application/pdf' ? <FileText className="mr-1 size-4" /> : <FileImage className="mr-1 size-4" />}
                            {fileLinks[item.id] ? 'Atualizar link seguro' : 'Gerar link seguro do comprovante'}
                        </Button>}
                        {fileLinks[item.id] && <Button asChild size="sm" variant="outline"><a href={fileLinks[item.id]} target="_blank" rel="noopener noreferrer">Abrir arquivo (link temporário)</a></Button>}
                        {canReadImage && ai.hasKey && <Button type="button" size="sm" disabled={extracting === item.id} onClick={() => { setActionError(null); setConfirmAi(false); setActive(item); }}>
                            <ScanText className="mr-1 size-4" /> Ler imagem com IA
                        </Button>}
                        {canReadImage && !ai.hasKey && <p className="ds-type-label text-muted-foreground">Para leitura automática, o Administrador precisa configurar a IA em Configurações → Agente IA.</p>}
                        {item.mimeType !== 'application/pdf' && item.ingestStatus === 'stored' && item.extractionStatus !== 'read' && item.fileSize !== null && item.fileSize > 4 * 1024 * 1024 && <p className="ds-type-label text-muted-foreground">Imagem acima de 4 MB: abra o comprovante para conferência manual.</p>}
                        {item.mimeType !== 'application/pdf' && item.ingestStatus === 'stored' && item.extractionStatus !== 'read' && item.fileSize === null && <p className="ds-type-label text-muted-foreground">O tamanho do arquivo não está disponível; faça a conferência manual.</p>}
                        {item.mimeType === 'application/pdf' && item.ingestStatus === 'stored' && <p className="ds-type-label text-muted-foreground">PDF disponível para conferência manual; a leitura automática ainda aceita imagens.</p>}
                    </div>
                </article>;
            })}
        </div>

        <Dialog open={Boolean(active)} onOpenChange={(open) => { if (extracting === null) { if (!open) setActive(null); setConfirmAi(false); } }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Ler comprovante com IA</DialogTitle>
                    <DialogDescription>
                        A imagem será enviada ao provedor {providerName(ai.provider)} configurado pela organização{ai.model ? ` (modelo ${ai.model})` : ''}. O modelo tentará extrair valor, data e identificadores. A leitura pode errar e nunca confirma o pagamento.
                    </DialogDescription>
                </DialogHeader>
                <label htmlFor="pix-receipt-ai-confirm" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border p-3 ds-type-label text-foreground">
                    <Checkbox id="pix-receipt-ai-confirm" checked={confirmAi} onCheckedChange={(checked) => setConfirmAi(checked === true)} />
                    <span>Confirmo que a clínica autoriza enviar esta imagem ao provedor de IA configurado para extrair os dados financeiros visíveis.</span>
                </label>
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={extracting !== null} onClick={() => { setActive(null); setConfirmAi(false); }}>Cancelar</Button>
                    <Button type="button" disabled={!confirmAi || extracting !== null} onClick={() => void readReceipt()}>
                        {extracting ? <LoaderCircle className="mr-1 size-4 animate-spin" /> : <ScanText className="mr-1 size-4" />}
                        {extracting ? 'Lendo…' : 'Confirmar e ler'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </main>;
}
