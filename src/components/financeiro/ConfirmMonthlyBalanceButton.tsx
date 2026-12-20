'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { confirmMonthlyBalanceReceived } from '@/app/(dashboard)/financeiro/saldos/actions';
import { usePermissions } from '@/hooks/usePermissions';
import { formatPrice } from '@/config/scheduling';
import { Button } from '@/components/ui/button';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

export function ConfirmMonthlyBalanceButton({ patientId, patientName, listedIds, appointmentIds, totalCents, disabled = false }: {
    patientId: string; patientName: string; listedIds: string[]; appointmentIds: string[]; totalCents: number; disabled?: boolean;
}) {
    const router = useRouter();
    const { can } = usePermissions();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm')) return null;

    const confirm = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = await confirmMonthlyBalanceReceived(patientId, listedIds, appointmentIds, totalCents);
            if (!result.success) { setError(result.error); return; }
            setOpen(false);
            router.refresh();
        } catch {
            setError('Não foi possível confirmar. Atualize o relatório e tente novamente.');
        } finally {
            setSaving(false);
        }
    };

    return <>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => { setError(null); setOpen(true); }}>Registrar pagamento já recebido</Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Registrar pagamento já recebido</DialogTitle>
                    <DialogDescription>
                        Só confirme se o valor integral estiver creditado no banco. Esta ação marcará as consultas selecionadas como pagas e registrará seu usuário e horário.
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Consultas incluídas</dt><dd className="font-medium text-foreground">{appointmentIds.length}</dd></div>
                    <div><dt className="text-muted-foreground">Valor integral</dt><dd className="font-semibold text-foreground">{formatPrice(totalCents / 100)}</dd></div>
                </dl>
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void confirm()}>{saving ? 'Salvando…' : 'Conferi o valor integral no banco'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}
