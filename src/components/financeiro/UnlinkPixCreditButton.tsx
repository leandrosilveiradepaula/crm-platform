'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { usePermissions } from '@/hooks/usePermissions';
import { unlinkPixOfxCredit } from '@/app/(dashboard)/financeiro/conciliacao/actions';

/** Undoes a credit matched to the wrong charge; the reason is kept on record. */
export function UnlinkPixCreditButton({ creditId, description }: { creditId: string; description: string }) {
    const { can } = usePermissions();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm')) return null;
    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = await unlinkPixOfxCredit(creditId, reason);
            if (!result.success) { setError(result.error); return; }
            setOpen(false);
            router.refresh();
        } catch {
            setError('Não foi possível desfazer o vínculo. Atualize a tela e tente novamente.');
        } finally {
            setSaving(false);
        }
    };
    return <>
        <Button type="button" variant="ghost" size="sm" className="mt-2" aria-label={`Desfazer vínculo: ${description}`}
            onClick={() => { setError(null); setReason(''); setOpen(true); }}>Desfazer vínculo</Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Desfazer vínculo do crédito</DialogTitle>
                    <DialogDescription>
                        {description}. O crédito volta a ficar disponível e, se ele quitava a cobrança, as consultas voltam a ficar em aberto.
                    </DialogDescription>
                </DialogHeader>
                <label htmlFor={`unlink-reason-${creditId}`} className="ds-type-label font-medium text-foreground">Motivo</label>
                <textarea id={`unlink-reason-${creditId}`} value={reason} maxLength={200} rows={3} disabled={saving}
                    onChange={(event) => setReason(event.target.value)}
                    className="w-full resize-y rounded-[var(--radius-control)] border border-input bg-background p-2 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving || reason.trim().length < 3} onClick={() => void save()}>
                        {saving ? 'Salvando…' : 'Desfazer vínculo'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
