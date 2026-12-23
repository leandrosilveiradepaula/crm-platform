'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { issueMonthlyPixCharge, settleMonthlyBalanceWithCredit } from '@/app/(dashboard)/financeiro/saldos/actions';
import { AppointmentPriceEditor } from '@/components/agenda/AppointmentPriceEditor';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { formatPlanDate } from '@/config/payment-plan';
import { formatPrice } from '@/config/scheduling';
import type { PixRecipientProfile } from '@/config/payment';
import type { MonthlyBillingBalanceItem, MonthlyBillingPreviewPatient } from '@/services/MonthlyBillingPreviewService';
import { usePermissions } from '@/hooks/usePermissions';
import { ConfirmMonthlyBalanceButton } from './ConfirmMonthlyBalanceButton';
import { MonthlyPixRequestPanel } from './MonthlyPixRequestPanel';

/** The due date of a charge is the one of its latest charge day, the same rule the database applies. */
export function selectionDueOn(items: MonthlyBillingBalanceItem[]): string | null {
    const latest = [...items].sort((a, b) => b.chargeOn.localeCompare(a.chargeOn) || b.appointmentId.localeCompare(a.appointmentId))[0];
    return latest?.dueOn ?? null;
}

/**
 * Staff check every charge before it goes out: all consultations start selected,
 * the total follows the selection and what is left out stays open.
 */
export function BillingSelection({ patient, timeZone, pixRecipientReady, profiles }: {
    patient: MonthlyBillingPreviewPatient; timeZone: string; pixRecipientReady: boolean; profiles: PixRecipientProfile[];
}) {
    const router = useRouter();
    const { can } = usePermissions();
    const canCharge = can('billing:confirm') && patient.status === 'ready' && !patient.pixRequest;
    const listedIds = patient.items.filter((item) => item.selectable).map((item) => item.appointmentId);
    const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [creditOpen, setCreditOpen] = useState(false);
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short', timeStyle: 'short' });

    const selected = patient.items.filter((item) => item.selectable && !excluded.has(item.appointmentId));
    const unpriced = selected.filter((item) => item.amountCents === null);
    const totalCents = unpriced.length ? null : selected.reduce((sum, item) => sum + item.amountCents!, 0);
    const dueOn = selectionDueOn(selected);
    const selectedIds = selected.map((item) => item.appointmentId);
    // Open charges that share a consultation with the selection are replaced by the new one.
    const replaced = patient.charges.filter((charge) => charge.appointmentIds.some((id) => selectedIds.includes(id)));
    const credit = totalCents === null ? 0 : Math.min(totalCents, (patient.creditCents ?? 0) + replaced.reduce((sum, charge) => sum + (charge.reservedCreditCents ?? 0), 0));
    const net = totalCents === null ? null : totalCents - credit;
    const unchanged = replaced.length === 1 && replaced[0].appointmentIds.length === selectedIds.length
        && replaced[0].appointmentIds.every((id) => selectedIds.includes(id))
        && replaced[0].amountCents === net;
    const ready = net !== null && net > 0 && pixRecipientReady && !unchanged;
    const total = totalCents === null ? '—' : formatPrice(totalCents / 100);
    const pixTotal = net === null ? '—' : formatPrice(net / 100);

    const toggle = (id: string, checked: boolean) => {
        const next = new Set(excluded);
        if (checked) next.delete(id); else next.add(id);
        setExcluded(next);
        setError(null);
    };

    const issue = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = await issueMonthlyPixCharge(patient.patientId, listedIds, selectedIds, totalCents, replaced.map((charge) => charge.id), credit);
            // The list may have changed; load it again and keep the choice.
            if (!result.success) setError(result.error);
            else setConfirmOpen(false);
            router.refresh();
        } catch {
            setError('Não foi possível gerar o Pix. Atualize a lista e tente novamente.');
        } finally {
            setSaving(false);
        }
    };

    const settleCredit = async () => {
        setSaving(true); setError(null);
        try {
            const result = await settleMonthlyBalanceWithCredit(patient.patientId, listedIds, selectedIds, totalCents, replaced.map((charge) => charge.id));
            if (!result.success) setError(result.error);
            else setCreditOpen(false);
            router.refresh();
        } catch { setError('Não foi possível aplicar o crédito. Atualize a lista e tente novamente.'); }
        finally { setSaving(false); }
    };

    return <div className="mt-3 space-y-2">
        {canCharge && listedIds.length > 1 && <label htmlFor={`billing-all-${patient.patientId}`} className="flex items-center gap-2 ds-type-label font-medium text-foreground">
            <Checkbox id={`billing-all-${patient.patientId}`}
                checked={selected.length === listedIds.length ? true : selected.length ? 'indeterminate' : false}
                onCheckedChange={(checked) => { setExcluded(checked === true ? new Set() : new Set(listedIds)); setError(null); }} />
            Todas as sessões em aberto
        </label>}
        <ul aria-label={`Consultas em aberto de ${patient.patientName}`} className="divide-y divide-border rounded-[var(--radius-control)] border border-border px-3">
            {patient.items.map((item) => {
                const id = `billing-item-${item.appointmentId}`;
                const checked = item.selectable && !excluded.has(item.appointmentId);
                return <li key={item.appointmentId} className="py-2 ds-type-label">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                        <label htmlFor={id} className="flex min-w-0 flex-1 items-start gap-2">
                            {canCharge && <Checkbox id={id} className="mt-0.5" checked={checked} disabled={!item.selectable || saving}
                                onCheckedChange={(value) => toggle(item.appointmentId, value === true)} />}
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                                {item.serviceName} · {item.outcome && `${item.outcome} · `}{item.coverageLabel} · {date.format(new Date(item.startsAt))}
                                {item.openChargeId && <span className="block text-muted-foreground">Já está em um Pix aberto</span>}
                                {!item.selectable && <span className="block text-warning-readable">Marque a presença na Agenda para cobrar.</span>}
                                {canCharge && item.selectable && !checked && <span className="block text-muted-foreground">Fica em aberto para a próxima cobrança</span>}
                            </span>
                        </label>
                        <span className="font-medium text-foreground">{item.amountCents === null ? 'Sem preço' : formatPrice(item.amountCents / 100)}</span>
                    </div>
                    {item.amountCents === null && (can('leads:edit')
                        ? <AppointmentPriceEditor appointmentId={item.appointmentId} onSaved={() => router.refresh()} />
                        : <p className="mt-1 text-muted-foreground">Peça a um administrador para registrar o valor na Agenda.</p>)}
                </li>;
            })}
        </ul>
        {canCharge && <div className="sticky bottom-0 space-y-2 border-t border-border bg-card py-2">
            <p aria-live="polite" className="ds-type-section-title font-semibold text-foreground">
                Total selecionado: {total}{dueOn && <span className="ds-type-label font-normal text-muted-foreground"> · vence em {formatPlanDate(dueOn)}</span>}
            </p>
            {(patient.creditCents ?? 0) > 0 && <p className="ds-type-label text-muted-foreground">Crédito registrado: {formatPrice(patient.creditCents! / 100)}</p>}
            {credit > 0 && <p className="ds-type-label text-foreground">Abatimento: {formatPrice(credit / 100)} · Restante: {pixTotal}</p>}
            {unpriced.length > 0 && <p role="alert" className="ds-type-label text-warning-readable">
                Há consulta marcada sem preço confirmado. Nenhuma cobrança sai com ela marcada.
            </p>}
            {!pixRecipientReady && <p className="ds-type-label text-muted-foreground">Configure a chave Pix, favorecido e cidade em Configurações → Agenda → Pagamento para preparar o Pix interno.</p>}
            {unchanged && <p className="ds-type-label text-muted-foreground">Já há um Pix aberto exatamente com estas consultas.</p>}
            {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
            <div className="flex flex-wrap gap-2">
                {totalCents !== null && totalCents > 0 && credit >= totalCents &&
                    <Button type="button" disabled={saving} onClick={() => setCreditOpen(true)}>Quitar com crédito · {total}</Button>}
                <Button type="button" disabled={saving || !ready} onClick={() => replaced.length ? setConfirmOpen(true) : void issue()}>
                    {saving ? 'Preparando Pix…' : `${replaced.length ? 'Refazer cobrança' : 'Gerar Pix'} · ${pixTotal}`}
                </Button>
                <ConfirmMonthlyBalanceButton patientId={patient.patientId} patientName={patient.patientName} listedIds={listedIds}
                    appointmentIds={selectedIds} totalCents={totalCents ?? 0}
                    disabled={saving || !totalCents || selected.some((item) => item.openChargeId !== null)} />
            </div>
            <MonthlyPixRequestPanel patientId={patient.patientId} listedIds={listedIds} appointmentIds={selectedIds}
                totalCents={credit ? null : totalCents || null} request={null} profiles={profiles} />
        </div>}
        <Dialog open={confirmOpen} onOpenChange={(open) => { if (!saving) setConfirmOpen(open); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Refazer cobrança</DialogTitle>
                    <DialogDescription>
                        O Pix aberto passa a Substituído e o código dele ainda funciona no banco. Envie o Pix novo ao paciente. Consultas desmarcadas continuam em aberto.
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">Valor atual</dt><dd className="font-medium text-foreground">
                        {formatPrice(replaced.reduce((sum, charge) => sum + charge.amountCents, 0) / 100)} · {replaced.reduce((sum, charge) => sum + charge.appointmentIds.length, 0)} consultas
                    </dd></div>
                    <div><dt className="text-muted-foreground">Novo valor</dt><dd className="font-semibold text-foreground">{pixTotal} · {selectedIds.length} consultas</dd></div>
                </dl>
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setConfirmOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving || !ready} onClick={() => void issue()}>{saving ? 'Preparando Pix…' : 'Substituir e gerar'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
        <Dialog open={creditOpen} onOpenChange={(open) => { if (!saving) setCreditOpen(open); }}>
            <DialogContent><DialogHeader><DialogTitle>Quitar com crédito</DialogTitle><DialogDescription>
                Será utilizado {total} do crédito do paciente para quitar {selectedIds.length} consulta(s). Nenhum pagamento bancário será registrado.
                {replaced.length > 0 && ' Os códigos Pix substituídos continuam pagáveis no banco e deverão ser conferidos se forem pagos.'}
            </DialogDescription></DialogHeader>
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={() => setCreditOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void settleCredit()}>{saving ? 'Salvando…' : 'Confirmar quitação'}</Button></DialogFooter>
            </DialogContent>
        </Dialog>
    </div>;
}
