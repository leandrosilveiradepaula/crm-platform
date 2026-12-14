'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import { confirmMonthlyPixChargeReceived } from '@/app/(dashboard)/financeiro/saldos/actions';
import { usePermissions } from '@/hooks/usePermissions';
import type { MonthlyBillingPixCharge } from '@/services/MonthlyBillingPreviewService';

export function MonthlyPixChargeCard({ charge, patientName, timeZone }: {
    charge: MonthlyBillingPixCharge; patientName: string; timeZone: string;
}) {
    const router = useRouter();
    const { can } = usePermissions();
    const [copied, setCopied] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const dueOn = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'long' })
        .format(new Date(`${charge.dueOn}T12:00:00Z`));
    const createdAt = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short', timeStyle: 'short' })
        .format(new Date(charge.createdAt));
    const itemDate = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short', timeStyle: 'short' });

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
            router.refresh();
        } catch {
            setError('Não foi possível confirmar. Atualize o relatório e confira o crédito no banco.');
        } finally {
            setSaving(false);
        }
    };

    return <section aria-label={`Pix mensal de ${patientName}`} className="mt-4 rounded-[var(--radius-control)] border border-primary/30 bg-primary/5 p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="ds-type-body font-semibold text-foreground">Pix preparado para esta cobrança</h3>
            <span className="ds-type-label text-muted-foreground">Vence em {dueOn}</span>
        </div>
        <p className="mt-1 ds-type-label text-muted-foreground">
            {formatPrice(charge.amountCents / 100)} · {charge.createdVia === 'automatic' ? 'gerado automaticamente' : 'gerado manualmente'} · identificador {charge.txid} · preparado em {createdAt}
        </p>
        <ul aria-label="Consultas incluídas no Pix" className="mt-2 divide-y divide-border rounded-[var(--radius-control)] border border-border bg-background/70 px-3">
            {charge.items.map((item) => <li key={item.appointmentId} className="flex flex-wrap justify-between gap-2 py-2 ds-type-label">
                <span>{item.serviceName} · {item.coverageLabel} · {itemDate.format(new Date(item.startsAt))}</span>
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
            {can('billing:confirm') && <Button type="button" size="sm" onClick={() => { setError(null); setConfirmOpen(true); }}>
                Confirmar Pix recebido
            </Button>}
        </div>
        <p className="mt-2 text-metadata-ui text-muted-foreground">
            Envie o QR ou código ao paciente pelo WhatsApp. O sistema não consulta o Bradesco nem confirma o pagamento automaticamente. Só dê baixa depois de conferir o valor integral no extrato.
        </p>
        {error && <p role="alert" className="mt-2 ds-type-label text-destructive-readable">{error}</p>}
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
