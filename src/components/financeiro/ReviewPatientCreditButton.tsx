'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { reviewPatientCredit } from '@/app/(dashboard)/financeiro/revisao/actions';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export function ReviewPatientCreditButton({ id, originalCents }: { id: string; originalCents: number }) {
    const { can } = usePermissions();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm')) return null;
    const save = async () => {
        const trimmed = value.trim();
        if (!/^\d{1,6}(?:[,.]\d{1,2})?$/.test(trimmed)) { setError('Informe o valor em reais, inclusive zero se nada restar.'); return; }
        const cents = Math.round(Number(trimmed.replace(',', '.')) * 100);
        if (!Number.isSafeInteger(cents) || cents > originalCents) { setError('O saldo não pode superar o crédito original.'); return; }
        setSaving(true); setError(null);
        try {
            const result = await reviewPatientCredit(id, cents);
            if (!result.success) setError(result.error);
            else { setOpen(false); router.refresh(); }
        } catch { setError('Não foi possível salvar. Atualize a página e tente novamente.'); }
        finally { setSaving(false); }
    };
    return <>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setOpen(true)}>Conferir crédito</Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader><DialogTitle>Conferir crédito anterior</DialogTitle><DialogDescription>
                    Confira os registros financeiros externos e informe quanto ainda resta do crédito original de {formatPrice(originalCents / 100)}. Informe zero se já tiver sido usado integralmente.
                </DialogDescription></DialogHeader>
                <label htmlFor={`credit-${id}`} className="ds-type-label">Saldo disponível em reais</label>
                <input id={`credit-${id}`} inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)}
                    className="w-full rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground" />
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void save()}>{saving ? 'Salvando…' : 'Confirmar saldo'}</Button></DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
