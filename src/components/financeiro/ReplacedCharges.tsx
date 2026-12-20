'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { confirmMonthlyPixChargeReceived } from '@/app/(dashboard)/financeiro/saldos/actions';
import { Button } from '@/components/ui/button';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import type { MonthlyBillingPixCharge } from '@/services/MonthlyBillingPreviewService';
import { announceRebuild } from './announce-rebuild';

const REASON: Record<NonNullable<MonthlyBillingPixCharge['replacedReason']>, string> = {
    new_charge: 'Trocada por uma cobrança nova',
    appointment_no_longer_chargeable: 'Uma consulta deixou de ser cobrável',
    appointment_paid: 'Uma consulta foi marcada como paga',
    old_code_paid: 'Consultas já pagas por um código antigo',
};

/** The bank still accepts a replaced code; paying it settles only its consultations. */
export function ReplacedCharges({ charges, patientName, timeZone }: {
    charges: MonthlyBillingPixCharge[]; patientName: string; timeZone: string;
}) {
    const router = useRouter();
    const { can } = usePermissions();
    const [target, setTarget] = useState<MonthlyBillingPixCharge | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!charges.length) return null;
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short' });

    const confirm = async () => {
        if (!target) return;
        setSaving(true);
        setError(null);
        try {
            const result = await confirmMonthlyPixChargeReceived(target.id);
            if (!result.success) { setError(result.error); return; }
            setTarget(null);
            announceRebuild(result);
            router.refresh();
        } catch {
            setError('Não foi possível confirmar. Atualize a lista e confira o crédito no banco.');
        } finally {
            setSaving(false);
        }
    };

    return <details className="mt-3 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3">
        <summary className="focus-ring cursor-pointer ds-type-label font-medium text-foreground">Cobranças substituídas ({charges.length})</summary>
        <ul aria-label={`Cobranças substituídas de ${patientName}`} className="mt-2 divide-y divide-border">
            {charges.map((charge) => <li key={charge.id} className="space-y-1 py-2 ds-type-label">
                <p className="font-medium text-foreground">
                    {formatPrice(charge.amountCents / 100)} · {date.format(new Date(charge.createdAt))} · <span className="rounded-[var(--radius-control)] bg-muted px-2 py-0.5 text-muted-foreground">Substituída</span>
                </p>
                <p className="text-muted-foreground">
                    {charge.items.map((item) => date.format(new Date(item.startsAt))).join(', ')}
                    {charge.replacedReason && ` · ${REASON[charge.replacedReason]}`} · O código dele ainda funciona no banco.
                </p>
                <details>
                    <summary className="focus-ring cursor-pointer text-primary">Ver código</summary>
                    <textarea aria-label={`Código Pix substituído ${charge.txid}`} readOnly rows={3} value={charge.payload}
                        className="mt-1 w-full resize-y rounded-[var(--radius-control)] border border-border bg-background p-2 font-mono ds-type-label text-foreground" />
                </details>
                {can('billing:confirm') && <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setTarget(charge); }}>
                    Pagaram este código
                </Button>}
            </li>)}
        </ul>
        <Dialog open={target !== null} onOpenChange={(open) => { if (!saving && !open) setTarget(null); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Pagaram este código</DialogTitle>
                    <DialogDescription>
                        Confira o crédito integral no extrato. A baixa vale só para as consultas deste código, e o que continuar em aberto é cobrado de novo.
                    </DialogDescription>
                </DialogHeader>
                {target && <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Valor do código</dt><dd className="font-semibold text-foreground">{formatPrice(target.amountCents / 100)}</dd></div>
                    <div><dt className="text-muted-foreground">Identificador Pix</dt><dd className="font-mono text-foreground">{target.txid}</dd></div>
                </dl>}
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setTarget(null)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void confirm()}>{saving ? 'Salvando…' : 'Conferi o crédito integral'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </details>;
}
