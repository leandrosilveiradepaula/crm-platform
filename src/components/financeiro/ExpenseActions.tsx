'use client';

import { useState } from 'react';
import { deleteExpense, payExpense, reopenExpense } from '@/app/(dashboard)/financeiro/despesas/actions';
import { Button } from '@/components/ui/button';

type Props = { id: string; description: string; paid: boolean; recurring: boolean; today: string };
type Confirming = 'delete' | 'reopen' | null;

/** Deleting and undoing a payment take two steps. */
export function ExpenseActions({ id, description, paid, recurring, today }: Props) {
    const [paidOn, setPaidOn] = useState(today);
    const [confirming, setConfirming] = useState<Confirming>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const run = async (action: () => Promise<{ success: true } | { success: false; error: string }>) => {
        setBusy(true);
        setError(null);
        const result = await action().catch(() => ({ success: false as const, error: 'Não foi possível concluir.' }));
        setBusy(false);
        setConfirming(null);
        if (!result.success) setError(result.error);
    };

    return <div className="mt-2 flex flex-wrap items-center gap-2 ds-type-label">
        {confirming === 'delete' ? <>
            <span className="text-foreground">Excluir {description}?</span>
            <Button type="button" size="sm" disabled={busy} onClick={() => run(() => deleteExpense(id, false))}>Excluir só esta</Button>
            {recurring && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(() => deleteExpense(id, true))}>Esta e as próximas</Button>}
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(null)}>Cancelar</Button>
        </> : confirming === 'reopen' ? <>
            <span className="text-foreground">Voltar {description} para “a pagar”?</span>
            <Button type="button" size="sm" disabled={busy} onClick={() => run(() => reopenExpense(id))}>Desfazer pagamento</Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(null)}>Cancelar</Button>
        </> : paid ? <Button type="button" variant="outline" size="sm" onClick={() => setConfirming('reopen')}>Desfazer pagamento</Button>
            : <>
                <label className="flex items-center gap-2">Paga em
                    <input type="date" value={paidOn} max={today} onChange={(event) => setPaidOn(event.target.value)}
                        aria-label={`Dia do pagamento de ${description}`}
                        className="rounded-[var(--radius-control)] border border-input bg-background px-2 py-1 text-foreground" />
                </label>
                <Button type="button" size="sm" disabled={busy || !paidOn} onClick={() => run(() => payExpense(id, paidOn))}>Marcar como paga</Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirming('delete')}>Excluir</Button>
            </>}
        {error && <span role="alert" className="text-destructive-readable">{error}</span>}
    </div>;
}
