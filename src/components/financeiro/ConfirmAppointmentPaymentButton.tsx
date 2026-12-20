'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { announceRebuild } from '@/components/financeiro/announce-rebuild';
import { markAppointmentPaid } from '@/app/(dashboard)/agenda/actions';
import { ReceivedAmountField } from '@/components/financeiro/ReceivedAmountField';
import { Button } from '@/components/ui/button';
import { parseAmountCents } from '@/config/payment';
import { usePermissions } from '@/hooks/usePermissions';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

/** Record an existing pending appointment as paid only after a bank statement check. */
export function ConfirmAppointmentPaymentButton({ appointmentId, appointment, amount }: { appointmentId: string; appointment: string; amount: string }) {
    const router = useRouter();
    const { can } = usePermissions();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Set when the database asked how much was received. */
    const [received, setReceived] = useState<string | null>(null);

    if (!can('billing:confirm')) return null;

    const confirm = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = await markAppointmentPaid(appointmentId, received === null ? undefined : parseAmountCents(received));
            if (!result.success) {
                if (result.amountRequired) setReceived((current) => current ?? '');
                setError(result.error);
                return;
            }
            if (result.charges) announceRebuild(result.charges);
            setOpen(false);
            router.refresh();
        } catch {
            setError('Não foi possível confirmar agora. Atualize a página e tente novamente.');
        } finally {
            setSaving(false);
        }
    };

    return <>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => { setError(null); setOpen(true); }}>
            Confirmar recebimento
        </Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Confirmar recebimento no banco</DialogTitle>
                    <DialogDescription>
                        Confirme somente depois de localizar no extrato bancário o Pix correspondente. O sistema não valida a transferência automaticamente.
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label">
                    <div><dt className="text-muted-foreground">Consulta</dt><dd className="font-medium text-foreground">{appointment}</dd></div>
                    <div><dt className="text-muted-foreground">Valor de referência</dt><dd className="font-medium text-foreground">{amount}</dd></div>
                </dl>
                {received !== null && <ReceivedAmountField id={appointmentId} value={received} onChange={setReceived} />}
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void confirm()}>
                        {saving ? 'Salvando…' : 'Sim, conferi no banco'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
