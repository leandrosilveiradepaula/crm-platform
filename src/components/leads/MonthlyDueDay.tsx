'use client';

import { useEffect, useId, useState } from 'react';
import { getMonthlyDueDay, saveMonthlyDueDay } from '@/app/(dashboard)/leads/payment-preference-actions';
import { Button } from '@/components/ui/button';

/** The patient's own day of month, the same in the drawer, conversation and billing screen. */
export function MonthlyDueDay({ leadId, onSaved }: { leadId: string; onSaved?: () => void }) {
    const id = useId();
    const [saved, setSaved] = useState<number | null | undefined>(undefined);
    const [draft, setDraft] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [canEdit, setCanEdit] = useState(false);
    const [policyDefault, setPolicyDefault] = useState<number | null>(null);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        let active = true;
        getMonthlyDueDay(leadId).then((result) => {
            if (!active) return;
            if (result.success) {
                setSaved(result.value);
                setCanEdit(result.canEdit);
                setPolicyDefault(result.defaultDay);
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
            onSaved?.();
        } catch (failure) {
            setDraft(saved == null ? '' : String(saved));
            setError(failure instanceof Error ? failure.message : 'Não foi possível salvar o dia de vencimento.');
        } finally { setSaving(false); }
    };

    return (
        <div className="space-y-2 border-b border-border py-2.5 ds-type-label">
            <label htmlFor={id} className="block text-muted-foreground">Dia da cobrança deste paciente</label>
            {loading ? <p role="status">Carregando…</p> : saved === undefined ? (
                <Button type="button" variant="outline" size="sm" onClick={() => { setLoading(true); setVersion((n) => n + 1); }}>Tentar novamente</Button>
            ) : (
                <>
                    <p>Salvo: {saved === null ? policyDefault === null ? 'padrão indisponível' : `dia ${policyDefault} (padrão)` : `dia ${saved}`}</p>
                    <select id={id} value={draft} disabled={saving || !canEdit} onChange={(event) => setDraft(event.target.value)}
                        className="focus-ring h-9 w-full rounded-[var(--radius-control)] border border-border bg-background px-2 text-foreground">
                        <option value="" disabled={policyDefault === null}>{policyDefault === null ? 'Usar padrão (indisponível)' : `Usar padrão (dia ${policyDefault})`}</option>
                        {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => <option key={day} value={day}>Dia {day}</option>)}
                    </select>
                    {canEdit && <Button type="button" variant="outline" size="sm" disabled={saving || draft === (saved === null ? '' : String(saved))} onClick={() => void save()}>
                        {saving ? 'Salvando…' : 'Salvar dia'}
                    </Button>}
                </>
            )}
            {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        </div>
    );
}
