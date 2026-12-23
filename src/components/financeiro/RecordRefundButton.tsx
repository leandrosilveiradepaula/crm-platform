'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { recordAppointmentRefund } from '@/app/(dashboard)/financeiro/revisao/actions';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export function RecordRefundButton({ appointmentId, amountCents }: { appointmentId: string; amountCents: number }) {
    const { can } = usePermissions();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [reference, setReference] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm')) return null;
    const save = async () => {
        setSaving(true); setError(null);
        try {
            const result = await recordAppointmentRefund(appointmentId, amountCents, reference);
            if (!result.success) setError(result.error);
            else { setOpen(false); router.refresh(); }
        } catch { setError('Não foi possível salvar. Atualize a página e tente novamente.'); }
        finally { setSaving(false); }
    };
    return <>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setOpen(true)}>Baixar devolução</Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader><DialogTitle>Baixar devolução</DialogTitle><DialogDescription>
                    Confirme que {formatPrice(amountCents / 100)} já foi devolvido ao paciente fora do CRM. O CRM não movimenta valores e a baixa não pode ser desfeita.
                </DialogDescription></DialogHeader>
                <label htmlFor={`refund-${appointmentId}`} className="ds-type-label">Referência da devolução (opcional)</label>
                <input id={`refund-${appointmentId}`} maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)}
                    className="w-full rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground" />
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void save()}>{saving ? 'Salvando…' : 'Confirmar devolução'}</Button></DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
