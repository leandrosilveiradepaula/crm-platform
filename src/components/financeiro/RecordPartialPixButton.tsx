'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { recordPartialPixFromOfx } from '@/app/(dashboard)/financeiro/conciliacao/actions';
import type { PixOfxReviewReason } from '@/services/PixBankStatementService';

const ACKNOWLEDGEMENTS: Record<PixOfxReviewReason, string> = {
    possible_shifted_duplicate: 'Conferi no banco: são dois recebimentos diferentes, não o mesmo lançamento com outra data.',
    possible_manual_payment: 'Conferi no banco: este crédito não é o de uma cobrança já confirmada manualmente.',
    same_fitid: 'Conferi no banco: este crédito tem o mesmo identificador de outro já conciliado, mas é um recebimento diferente.',
};

/** Keeps a smaller credit as a partial payment; a credit equal to the remaining balance settles the charge. */
export function RecordPartialPixButton({ chargeId, patientName, amountCents, creditAmountCents, statementCreditId, reviewReasons = [] }: {
    chargeId: string; patientName: string; amountCents: number; creditAmountCents: number;
    statementCreditId: string; reviewReasons?: PixOfxReviewReason[];
}) {
    const { can } = usePermissions();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [checked, setChecked] = useState<PixOfxReviewReason[]>([]);
    if (!can('billing:confirm')) return null;
    const pending = reviewReasons.some((reason) => !checked.includes(reason));
    const save = async () => {
        setSaving(true); setError(null);
        try {
            const result = await recordPartialPixFromOfx(chargeId, statementCreditId, checked);
            if (!result.success) setError(result.error);
            else { setOpen(false); router.refresh(); }
        } catch { setError('Não foi possível registrar. Atualize o relatório e confira o crédito no banco.'); }
        finally { setSaving(false); }
    };
    return <>
        <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setChecked([]); setOpen(true); }}>Registrar recebimento</Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Registrar recebimento parcial</DialogTitle>
                    <DialogDescription>
                        O crédito de {formatPrice(creditAmountCents / 100)} fica vinculado à cobrança de {patientName} ({formatPrice(amountCents / 100)}).
                        As consultas só são baixadas quando a soma dos recebimentos igualar o valor da cobrança. Se a cobrança for substituída antes disso, o valor vai para a Revisão de pagamentos. O registro não pode ser desfeito.
                    </DialogDescription>
                </DialogHeader>
                {reviewReasons.map((reason) => <label key={reason} className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable">
                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        checked={checked.includes(reason)} disabled={saving}
                        onChange={(event) => setChecked((current) => event.target.checked ? [...current, reason] : current.filter((value) => value !== reason))} />
                    <span>{ACKNOWLEDGEMENTS[reason]}</span>
                </label>)}
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving || pending} onClick={() => void save()}>{saving ? 'Salvando…' : 'Conferi o crédito'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
