'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { confirmMonthlyPixChargeReceived } from '@/app/(dashboard)/financeiro/saldos/actions';
import { confirmMonthlyPixChargeFromOfx, linkPixOfxCreditToPaidCharge } from '@/app/(dashboard)/financeiro/conciliacao/actions';
import type { PixOfxReviewReason } from '@/services/PixBankStatementService';

const ACKNOWLEDGEMENTS: Record<PixOfxReviewReason, string> = {
    possible_shifted_duplicate: 'Conferi no banco: são dois recebimentos diferentes, não o mesmo lançamento com outra data.',
    possible_manual_payment: 'Conferi no banco: este crédito não é o de uma cobrança já confirmada manualmente.',
    same_fitid: 'Conferi no banco: este crédito tem o mesmo identificador de outro já conciliado, mas é um recebimento diferente.',
};

export function ConfirmPixReconciliationButton({
    chargeId, patientName, amountCents, txid, dueOn, statementCreditId, reviewReasons = [], linkPaidCharge = false,
}: {
    chargeId: string; patientName: string; amountCents: number; txid: string; dueOn: string;
    /** Imported OFX credit to link to the charge in the same confirmation. */
    statementCreditId?: string;
    /** Warnings of that credit; each one must be checked before confirming. */
    reviewReasons?: PixOfxReviewReason[];
    /** The charge is already paid: only attach the credit to it. */
    linkPaidCharge?: boolean;
}) {
    const { can } = usePermissions();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [checked, setChecked] = useState<PixOfxReviewReason[]>([]);
    if (!can('billing:confirm')) return null;
    // Linking to a hand-confirmed charge is exactly what that warning asks for.
    const warnings = reviewReasons.filter((reason) => !linkPaidCharge || reason !== 'possible_manual_payment');
    const pending = warnings.some((reason) => !checked.includes(reason));

    const confirm = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = !statementCreditId
                ? await confirmMonthlyPixChargeReceived(chargeId)
                : await (linkPaidCharge ? linkPixOfxCreditToPaidCharge : confirmMonthlyPixChargeFromOfx)(
                    chargeId, statementCreditId, checked);
            if (!result.success) {
                setError(result.error);
                return;
            }
            setOpen(false);
            router.refresh();
        } catch {
            setError('Não foi possível confirmar. Atualize o relatório e confira o crédito no banco.');
        } finally {
            setSaving(false);
        }
    };

    return <>
        <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setChecked([]); setOpen(true); }}>
            {linkPaidCharge ? 'Vincular à cobrança confirmada' : 'Confirmar Pix'}
        </Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{linkPaidCharge ? 'Vincular crédito a cobrança já confirmada' : 'Confirmar recebimento Pix'}</DialogTitle>
                    <DialogDescription>
                        {linkPaidCharge
                            ? 'Esta cobrança já foi confirmada manualmente. O crédito do extrato passa a constar como o recebimento dela e não poderá ser usado em outra. Nenhuma nova baixa é feita, e o vínculo não pode ser desfeito.'
                            : <>Primeiro localize o crédito integral no extrato bancário. O CRM não consulta o banco, e o comprovante do paciente sozinho não confirma o recebimento.
                                {statementCreditId ? ' O crédito do extrato OFX ficará vinculado a esta cobrança.' : ''}</>}
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Valor integral</dt><dd className="font-semibold text-foreground">{formatPrice(amountCents / 100)}</dd></div>
                    <div><dt className="text-muted-foreground">Vencimento</dt><dd className="font-medium text-foreground">{dueOn}</dd></div>
                    <div><dt className="text-muted-foreground">TxID Pix</dt><dd className="font-mono text-foreground">{txid}</dd></div>
                </dl>
                {warnings.map((reason) => <label key={reason} className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable">
                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        checked={checked.includes(reason)} disabled={saving}
                        onChange={(event) => setChecked((current) => event.target.checked
                            ? [...current, reason] : current.filter((value) => value !== reason))} />
                    <span>{ACKNOWLEDGEMENTS[reason]}</span>
                </label>)}
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving || pending} onClick={() => void confirm()}>
                        {saving ? 'Salvando…' : linkPaidCharge ? 'Vincular crédito' : 'Conferi o crédito integral'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
