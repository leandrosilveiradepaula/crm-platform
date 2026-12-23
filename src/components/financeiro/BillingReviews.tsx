'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { resolveBillingReview } from '@/app/(dashboard)/financeiro/saldos/actions';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import type { MonthlyBillingReview } from '@/services/MonthlyBillingPreviewService';

const KIND: Record<MonthlyBillingReview['kind'], string> = {
    paid_attendance_undone: 'Presença desfeita em consulta já paga',
    old_code_excess: 'Valor pago a mais por um código substituído',
    partial_payment_replaced: 'Cobrança substituída com recebimento parcial já registrado; decidir o destino do valor',
    partial_payment_manual: 'Cobrança baixada manualmente com recebimento parcial já registrado; conferir se o total foi pago uma só vez',
    old_credit_reused: 'Pix antigo pago; crédito ou consultas precisam de conferência antes da baixa',
};

/** Money already received that no longer matches what is owed. Finance decides what to do. */
export function BillingReviews({ reviews, timeZone }: { reviews: MonthlyBillingReview[]; timeZone: string }) {
    const router = useRouter();
    const { can } = usePermissions();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    if (!reviews.length) return null;
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short', timeStyle: 'short' });

    const resolve = async (id: string) => {
        setBusy(id);
        setError(null);
        try {
            const result = await resolveBillingReview(id);
            if (!result.success) setError(result.error);
            else router.refresh();
        } catch {
            setError('Não foi possível concluir a revisão. Atualize a lista.');
        } finally {
            setBusy(null);
        }
    };

    return <section aria-label="Revisão de pagamentos" className="space-y-2 rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4">
        <h2 className="ds-type-body font-semibold text-foreground">Revisão de pagamentos</h2>
        {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
        <ul className="space-y-2">
            {reviews.map((review) => <li key={review.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-card p-3 ds-type-label">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                    <strong className="block text-foreground">{review.patientName} · {formatPrice(review.amountCents / 100)}</strong>
                    <span className="text-muted-foreground">{KIND[review.kind]} · {review.serviceName}{review.startsAt && ` · ${date.format(new Date(review.startsAt))}`}</span>
                </span>
                {can('billing:confirm') && <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void resolve(review.id)}>
                    {busy === review.id ? 'Salvando…' : 'Marcar como resolvida'}
                </Button>}
            </li>)}
        </ul>
    </section>;
}
