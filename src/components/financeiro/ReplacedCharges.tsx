'use client';

import { formatPrice } from '@/config/scheduling';
import type { MonthlyBillingPixCharge } from '@/services/MonthlyBillingPreviewService';
import { StatementSettlementLink } from './StatementSettlementLink';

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
    if (!charges.length) return null;
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short' });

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
                <StatementSettlementLink label="Pagaram este código? Conferir no extrato" />
            </li>)}
        </ul>
    </details>;
}
