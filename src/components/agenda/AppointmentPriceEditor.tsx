'use client';

import { useEffect, useId, useState } from 'react';
import { getAppointmentPrice, recordAppointmentPrice } from '@/app/(dashboard)/agenda/appointment-price-actions';
import type { AppointmentPriceView } from '@/services/AppointmentPriceService';
import { formatPrice } from '@/config/scheduling';
import { Button } from '@/components/ui/button';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';

/** Explicitly records a price for one consultation; this is not a payment. */
export function AppointmentPriceEditor({ appointmentId, onSaved }: { appointmentId: string; onSaved?: () => void }) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [version, setVersion] = useState(0);
    const [view, setView] = useState<AppointmentPriceView | null>(null);
    const [selected, setSelected] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        if (!open) return;
        let active = true;
        getAppointmentPrice(appointmentId).then((result) => {
            if (!active) return;
            if (result.success) { setView(result.value); if (!result.value.saved && result.value.suggestedKey) setSelected(result.value.suggestedKey); }
            else setError(result.error);
        }).catch(() => { if (active) setError('Não foi possível carregar o valor desta consulta.'); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [appointmentId, open, version]);

    const refresh = () => {
        setLoading(true);
        setView(null);
        setSelected('');
        setError('');
        setVersion((current) => current + 1);
    };
    const option = view?.options.find((item) => item.key === selected);
    const save = async () => {
        if (!view || !option) return;
        setSaving(true);
        setError('');
        try {
            const result = await recordAppointmentPrice(appointmentId, option.key, option.amountCents, option.clinicSessionPriceCents, view.latestRevision, view.serviceId, view.patientId);
            if (!result.success) { setError(result.error); return; }
            refresh();
            onSaved?.();
        } catch {
            setError('Não foi possível registrar o valor da consulta.');
        } finally { setSaving(false); }
    };

    return (
        <div className="mt-2 border-t border-border pt-2 ds-type-label">
            <button type="button" className="focus-ring rounded-[var(--radius-control)] font-medium text-primary underline-offset-4 hover:underline"
                aria-expanded={open} onClick={() => { if (!open) refresh(); setOpen((current) => !current); }}>
                {open ? 'Fechar valor da consulta' : 'Valor da consulta'}
            </button>
            {open && <div className="mt-2 space-y-2">
                {loading && <p role="status">Carregando…</p>}
                {view && <>
                    <p>
                        {view.saved ? <>
                            Paciente paga à clínica: {formatPrice(view.saved.amountCents / 100)} · {view.saved.label}
                            {view.saved.label !== 'Particular' && <> · {view.saved.clinicSessionPriceCents === null
                                ? 'valor por sessão do plano a cadastrar'
                                : `valor por sessão do plano: ${formatPrice(view.saved.clinicSessionPriceCents / 100)}`}</>}
                        </> : 'Nenhum valor registrado para esta consulta.'}
                    </p>
                    {view.needsReview && <p role="alert" className="text-warning-readable">O paciente ou serviço mudou. Confira e registre o valor novamente.</p>}
                    <p className="text-muted-foreground">Confira se o valor cadastrado corresponde à data da consulta. Registrar o valor não confirma o pagamento.</p>
                    {view.options.length ? <>
                        <label htmlFor={id} className="block text-muted-foreground">Particular ou plano</label>
                        <ThemeSelect id={id} value={selected} disabled={saving} onChange={(event) => setSelected(event.target.value)} className="h-9 w-full">
                            <option value="">Selecione…</option>
                            {view.options.map((item) => <option key={item.key} value={item.key}>
                                {item.label} · paciente: {formatPrice(item.amountCents / 100)}
                                {item.key.startsWith('plan:') && <> · {item.clinicSessionPriceCents === null
                                    ? 'valor por sessão do plano a cadastrar'
                                    : `valor por sessão do plano: ${formatPrice(item.clinicSessionPriceCents / 100)}`}</>}
                            </option>)}
                        </ThemeSelect>
                        <Button type="button" variant="outline" size="sm" disabled={!option || saving} onClick={() => void save()}>
                            {saving ? 'Salvando…' : 'Confirmar valor'}
                        </Button>
                    </> : <p className="text-muted-foreground">Cadastre um valor por sessão para este serviço na Agenda.</p>}
                </>}
                {error && <p role="alert" className="text-destructive-readable">{error}</p>}
                {error && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={refresh}>Atualizar dados</Button>}
            </div>}
        </div>
    );
}
