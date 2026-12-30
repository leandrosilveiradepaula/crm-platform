'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { confirmMonthlyPixChargeFromOfx } from '@/app/(dashboard)/financeiro/conciliacao/actions';
import type { PixOfxReviewReason } from '@/services/PixBankStatementService';
import { ACKNOWLEDGEMENTS } from './statement-acknowledgements';
import { announceRebuild } from './announce-rebuild';

const CHECK = 'mt-1 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const BOX = 'flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable';

export function ConfirmPixReconciliationButton({
    chargeId, patientName, amountCents, txid, dueOn, statementCreditId, reviewReasons = [], checkPatient = false,
}: {
    chargeId: string; patientName: string; amountCents: number; txid: string; dueOn: string;
    /** Imported statement credit that settles the charge. */
    statementCreditId: string;
    /** Warnings of that credit; each one must be checked before confirming. */
    reviewReasons?: PixOfxReviewReason[];
    /** The CRM does not suggest this charge on its own: the person states whose money it is. */
    checkPatient?: boolean;
}) {
    const { can } = usePermissions();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [checked, setChecked] = useState<PixOfxReviewReason[]>([]);
    const [samePatient, setSamePatient] = useState(false);
    if (!can('billing:confirm')) return null;
    const pending = reviewReasons.some((reason) => !checked.includes(reason)) || (checkPatient && !samePatient);

    const confirm = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = await confirmMonthlyPixChargeFromOfx(chargeId, statementCreditId, checked);
            if (!result.success) {
                setError(result.error);
                return;
            }
            setOpen(false);
            if (result.charges) announceRebuild(result.charges);
            router.refresh();
        } catch {
            setError('Não foi possível confirmar. Atualize o relatório e confira o crédito no banco.');
        } finally {
            setSaving(false);
        }
    };

    return <>
        <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setChecked([]); setSamePatient(false); setOpen(true); }}>
            Confirmar Pix
        </Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Confirmar recebimento Pix</DialogTitle>
                    <DialogDescription>
                        Primeiro localize o crédito integral no extrato bancário. O CRM não consulta o banco, e o comprovante do paciente sozinho não confirma o recebimento. O crédito do extrato OFX ficará vinculado a esta cobrança.
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Valor integral</dt><dd className="font-semibold text-foreground">{formatPrice(amountCents / 100)}</dd></div>
                    <div><dt className="text-muted-foreground">Vencimento</dt><dd className="font-medium text-foreground">{dueOn}</dd></div>
                    <div><dt className="text-muted-foreground">TxID Pix</dt><dd className="font-mono text-foreground">{txid}</dd></div>
                </dl>
                {checkPatient && <label className={BOX}>
                    <input type="checkbox" className={CHECK} checked={samePatient} disabled={saving} onChange={(event) => setSamePatient(event.target.checked)} />
                    <span>Conferi no extrato que este crédito é deste paciente.</span>
                </label>}
                {reviewReasons.map((reason) => <label key={reason} className={BOX}>
                    <input type="checkbox" className={CHECK}
                        checked={checked.includes(reason)} disabled={saving}
                        onChange={(event) => setChecked((current) => event.target.checked
                            ? [...current, reason] : current.filter((value) => value !== reason))} />
                    <span>{ACKNOWLEDGEMENTS[reason]}</span>
                </label>)}
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving || pending} onClick={() => void confirm()}>
                        {saving ? 'Salvando…' : 'Conferi o crédito integral'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
