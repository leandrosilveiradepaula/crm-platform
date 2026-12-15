'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { confirmMonthlyPixChargeReceived } from '@/app/(dashboard)/financeiro/saldos/actions';
import { confirmMonthlyPixChargeFromOfx } from '@/app/(dashboard)/financeiro/conciliacao/actions';

export function ConfirmPixReconciliationButton({ chargeId, patientName, amountCents, txid, dueOn, statementTransactionId }: {
    chargeId: string; patientName: string; amountCents: number; txid: string; dueOn: string; statementTransactionId?: string;
}) {
    const { can } = usePermissions();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm')) return null;

    const confirm = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = statementTransactionId
                ? await confirmMonthlyPixChargeFromOfx(chargeId, statementTransactionId)
                : await confirmMonthlyPixChargeReceived(chargeId);
            if (!result.success) {
                setError(result.error || 'Não foi possível confirmar. Confira o crédito integral e atualize o relatório.');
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
        <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setOpen(true); }}>
            Confirmar Pix
        </Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Confirmar recebimento Pix</DialogTitle>
                    <DialogDescription>
                        Primeiro localize o crédito integral no banco. {statementTransactionId
                            ? 'O CRM vai vincular esse crédito OFX à cobrança. '
                            : 'O CRM não consulta o banco. '}
                        O comprovante do paciente sozinho não confirma o recebimento.
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Valor integral</dt><dd className="font-semibold text-foreground">{formatPrice(amountCents / 100)}</dd></div>
                    <div><dt className="text-muted-foreground">Vencimento</dt><dd className="font-medium text-foreground">{dueOn}</dd></div>
                    <div><dt className="text-muted-foreground">TxID Pix</dt><dd className="font-mono text-foreground">{txid}</dd></div>
                </dl>
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void confirm()}>
                        {saving ? 'Salvando…' : 'Conferi o crédito integral'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
