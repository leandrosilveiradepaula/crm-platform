'use client';

import { useEffect, useId, useState } from 'react';
import { getMonthlyDueDay, saveMonthlyDueDay } from '@/app/(dashboard)/leads/payment-preference-actions';
import { DEFAULT_MONTHLY_DUE_DAY } from '@/config/payment';
import { Button } from '@/components/ui/button';

/** The same independent patient preference in both the drawer and conversation. */
export function MonthlyDueDay({ leadId, defaultDay = DEFAULT_MONTHLY_DUE_DAY }: { leadId: string; defaultDay?: number }) {
    const id = useId();
    const [saved, setSaved] = useState<number | null | undefined>(undefined);
    const [draft, setDraft] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        let active = true;
        getMonthlyDueDay(leadId).then((result) => {
            if (!active) return;
            if (result.success) {
                setSaved(result.value);
                setDraft(result.value === null ? '' : String(result.value));
                setError('');
            } else setError(result.error);
        }).catch(() => { if (active) setError('Não foi possível carregar o dia de vencimento.'); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [leadId, version]);

    const save = async () => {
        setSaving(true);
        setError('');
        const value = draft === '' ? null : Number(draft);
        try {
            const result = await saveMonthlyDueDay(leadId, value);
            if (!result.success) throw new Error(result.error);
            setSaved(value);
        } catch (failure) {
            setDraft(saved == null ? '' : String(saved));
            setError(failure instanceof Error ? failure.message : 'Não foi possível salvar o dia de vencimento.');
        } finally { setSaving(false); }
    };

    return (
        <div className="space-y-2 border-b border-border py-2.5 ds-type-label">
            <label htmlFor={id} className="block text-muted-foreground">Dia de vencimento mensal</label>
            {loading ? <p role="status">Carregando…</p> : saved === undefined ? (
                <Button type="button" variant="outline" size="sm" onClick={() => { setLoading(true); setVersion((n) => n + 1); }}>Tentar novamente</Button>
            ) : (
                <>
                    <p>Salvo: {saved === null ? `dia ${defaultDay} (padrão)` : `dia ${saved}`}</p>
                    <select id={id} value={draft} disabled={saving} onChange={(event) => setDraft(event.target.value)}
                        className="focus-ring h-9 w-full rounded-[var(--radius-control)] border border-border bg-background px-2 text-foreground">
                        <option value="">Usar padrão (dia {defaultDay})</option>
                        {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => <option key={day} value={day}>Dia {day}</option>)}
                    </select>
                    <Button type="button" variant="outline" size="sm" disabled={saving || draft === (saved === null ? '' : String(saved))} onClick={() => void save()}>
                        {saving ? 'Salvando…' : 'Salvar dia'}
                    </Button>
                </>
            )}
            {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        </div>
    );
}
