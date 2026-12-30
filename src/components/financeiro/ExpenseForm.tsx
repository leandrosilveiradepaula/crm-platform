'use client';

import { useState } from 'react';
import { createExpense } from '@/app/(dashboard)/financeiro/despesas/actions';
import { Button } from '@/components/ui/button';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, MAX_EXPENSE_REPEAT } from '@/lib/finance/expenses';

const fieldClass = 'mt-1 block w-full rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';

export function ExpenseForm() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        setBusy(true);
        setError(null);
        setSaved(false);
        const result = await createExpense(Object.fromEntries(new FormData(form)))
            .catch(() => ({ success: false as const, error: 'Não foi possível salvar a despesa.' }));
        setBusy(false);
        if (!result.success) { setError(result.error); return; }
        form.reset();
        setSaved(true);
    };

    return <form onSubmit={submit} className="grid gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <h2 className="ds-type-body font-semibold text-foreground sm:col-span-2 lg:col-span-4">Nova despesa</h2>
        <label className="ds-type-label">Categoria
            <select name="category" required defaultValue="" className={fieldClass}>
                <option value="" disabled>Escolha</option>
                {EXPENSE_CATEGORIES.map((category) => <option key={category} value={category}>{EXPENSE_CATEGORY_LABELS[category]}</option>)}
            </select>
        </label>
        <label className="ds-type-label">Descrição<input name="description" required minLength={2} maxLength={120} className={fieldClass} /></label>
        <label className="ds-type-label">Fornecedor (opcional)<input name="supplier" maxLength={120} className={fieldClass} /></label>
        <label className="ds-type-label">Valor (R$)<input name="amount" required inputMode="decimal" maxLength={16} placeholder="0,00" className={fieldClass} /></label>
        <label className="ds-type-label">Vencimento<input type="date" name="dueOn" required className={fieldClass} /></label>
        <label className="ds-type-label">Competência (se for outro mês)<input type="month" name="competenceMonth" placeholder="AAAA-MM" className={fieldClass} /></label>
        <label className="ds-type-label">Meses seguidos<input type="number" name="repeat" min={1} max={MAX_EXPENSE_REPEAT} defaultValue={1} className={fieldClass} /></label>
        <div className="flex items-end"><Button type="submit" size="sm" disabled={busy}>{busy ? 'Salvando…' : 'Lançar despesa'}</Button></div>
        {error && <p role="alert" className="ds-type-label text-destructive-readable sm:col-span-2 lg:col-span-4">{error}</p>}
        {saved && <p role="status" className="ds-type-label text-foreground sm:col-span-2 lg:col-span-4">Despesa lançada.</p>}
    </form>;
}
