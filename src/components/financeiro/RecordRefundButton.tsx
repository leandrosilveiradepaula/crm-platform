'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { recordAppointmentRefund } from '@/app/(dashboard)/financeiro/revisao/actions';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const toCents = (text: string) => {
    const value = Number(text.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(value) ? Math.round(value * 100) : NaN;
};
const toText = (cents: number) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inputClass = 'w-full rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';

/** Records one installment (or the whole) of a decided refund, with an optional receipt file. */
export function RecordRefundButton({ appointmentId, totalCents, returnedCents }: { appointmentId: string; totalCents: number; returnedCents: number }) {
    const { can } = usePermissions();
    const router = useRouter();
    const remaining = totalCents - returnedCents;
    const [open, setOpen] = useState(false);
    const [amount, setAmount] = useState(toText(remaining));
    const [reference, setReference] = useState('');
    const [receipt, setReceipt] = useState<File | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm') || remaining <= 0) return null;
    const cents = toCents(amount);
    const valid = Number.isSafeInteger(cents) && cents > 0 && cents <= remaining;
    const save = async () => {
        setSaving(true); setError(null);
        try {
            const form = new FormData();
            form.set('appointmentId', appointmentId); form.set('amountCents', String(cents)); form.set('totalCents', String(totalCents)); form.set('reference', reference);
            if (receipt) form.set('receipt', receipt);
            const result = await recordAppointmentRefund(form);
            if (!result.success) setError(result.error);
            else { setOpen(false); setReceipt(null); setReference(''); router.refresh(); }
        } catch { setError('Não foi possível salvar. Atualize a página e tente novamente.'); }
        finally { setSaving(false); }
    };
    return <>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => { setAmount(toText(remaining)); setOpen(true); }}>
            {returnedCents > 0 ? 'Baixar outra parcela' : 'Baixar devolução'}
        </Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader><DialogTitle>Baixar devolução</DialogTitle><DialogDescription>
                    Faltam {formatPrice(remaining / 100)} de {formatPrice(totalCents / 100)}. Informe o valor já devolvido ao paciente fora do CRM, que pode ser só uma parte. O CRM não movimenta valores e a baixa não pode ser desfeita.
                </DialogDescription></DialogHeader>
                <label htmlFor={`refund-amount-${appointmentId}`} className="ds-type-label">Valor devolvido agora (R$)</label>
                <input id={`refund-amount-${appointmentId}`} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className={inputClass} />
                {!valid && <p role="alert" className="ds-type-label text-destructive-readable">Informe um valor maior que zero e de no máximo {formatPrice(remaining / 100)}.</p>}
                <label htmlFor={`refund-${appointmentId}`} className="ds-type-label">Referência da devolução (opcional)</label>
                <input id={`refund-${appointmentId}`} maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} className={inputClass} />
                <label htmlFor={`refund-receipt-${appointmentId}`} className="ds-type-label">Comprovante (opcional, PDF ou imagem de até 8 MB)</label>
                <input id={`refund-receipt-${appointmentId}`} type="file" accept="application/pdf,image/jpeg,image/png,image/webp"
                    onChange={(event) => setReceipt(event.target.files?.[0] ?? null)} className={inputClass} />
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving || !valid} onClick={() => void save()}>{saving ? 'Salvando…' : 'Confirmar devolução'}</Button></DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
