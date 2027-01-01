'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PACKAGE_STATUS_LABELS } from '@/config/patient-packages';
import { formatPrice } from '@/config/scheduling';
import type { PackageSale } from '@/services/PatientPackageService';
import { SendPackagePixButton } from './SendPackagePixButton';

/** One sale of a package; while it waits for payment it shows the Pix to copy or scan. */
export function PackageSaleCard({ sale, timeZone = 'America/Sao_Paulo' }: { sale: PackageSale; timeZone?: string }) {
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const day = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short' });
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(sale.pixPayload ?? '');
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setError('Não foi possível copiar. Selecione o código Pix e copie manualmente.');
        }
    };
    return <li className="rounded-[var(--radius-control)] border border-border bg-card p-3 ds-type-label">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium text-foreground">{sale.label} · {formatPrice(sale.amountCents / 100)}</p>
            <span className={sale.status === 'paid' ? 'font-medium text-primary' : 'text-muted-foreground'}>{PACKAGE_STATUS_LABELS[sale.status]}</span>
        </div>
        <p className="text-muted-foreground">
            Vendido em {day.format(new Date(sale.createdAt))}
            {sale.paidAt && ` · pago em ${day.format(new Date(sale.paidAt))}`}
            {sale.canceledAt && ` · cancelado em ${day.format(new Date(sale.canceledAt))}`}
        </p>
        {sale.pixPayload && <div className="mt-2 space-y-2">
            {sale.qrCodeDataUrl && <Image src={sale.qrCodeDataUrl} width={192} height={192} unoptimized alt={`QR Code Pix de ${formatPrice(sale.amountCents / 100)} do pacote ${sale.label}`}
                className="size-48 max-w-full rounded-[var(--radius-control)] border border-border bg-white p-2" />}
            <label htmlFor={`package-pix-${sale.id}`} className="block font-medium text-foreground">Código Pix copia e cola</label>
            <textarea id={`package-pix-${sale.id}`} readOnly value={sale.pixPayload} rows={3}
                className="w-full resize-y rounded-[var(--radius-control)] border border-border bg-background p-2 font-mono text-foreground" />
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
                {copied ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
                {copied ? 'Copiado' : 'Copiar código Pix'}
            </Button>
            <SendPackagePixButton saleId={sale.id} patientName={sale.patientName} />
            <p className="text-muted-foreground">O crédito só aparece para o paciente depois que o Financeiro conferir o pagamento no extrato.</p>
            {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        </div>}
    </li>;
}
