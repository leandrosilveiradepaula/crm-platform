'use client';

import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getMonthlyWhatsAppConsent, saveMonthlyWhatsAppConsent } from '@/app/(dashboard)/leads/payment-preference-actions';

type Consent = { optedIn: boolean; phoneMatches: boolean; phoneLastFour: string | null; updatedAt: string | null };

export function MonthlyWhatsAppConsent({ leadId }: { leadId: string }) {
    const id = useId();
    const [consent, setConsent] = useState<Consent | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [confirmed, setConfirmed] = useState(false);
    const [error, setError] = useState('');

    const refresh = async () => {
        const result = await getMonthlyWhatsAppConsent(leadId);
        if (!result.success) throw new Error(result.error);
        setConsent(result.value);
    };

    useEffect(() => {
        let active = true;
        getMonthlyWhatsAppConsent(leadId).then((result) => {
            if (!active) return;
            if (result.success) setConsent(result.value);
            else setError(result.error);
        }).catch(() => { if (active) setError('Não foi possível carregar a autorização.'); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [leadId]);

    const revoke = async () => {
        setSaving(true);
        setError('');
        try {
            const result = await saveMonthlyWhatsAppConsent(leadId, false);
            if (!result.success) throw new Error(result.error);
            await refresh();
            toast.success('Cobranças por WhatsApp desativadas para esta pessoa.');
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Não foi possível atualizar a autorização.');
        } finally { setSaving(false); }
    };

    const grant = async () => {
        setSaving(true);
        setError('');
        try {
            const result = await saveMonthlyWhatsAppConsent(leadId, true);
            if (!result.success) throw new Error(result.error);
            await refresh();
            setConfirmOpen(false);
            setConfirmed(false);
            toast.success('Autorização registrada para o número atual.');
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Não foi possível registrar a autorização.');
        } finally { setSaving(false); }
    };

    const updatedAt = consent?.updatedAt ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(consent.updatedAt)) : null;

    return <section className="space-y-2 border-b border-border py-2.5 ds-type-label" aria-labelledby={`${id}-title`}>
        <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
                <Label id={`${id}-title`} htmlFor={`${id}-switch`} className="text-muted-foreground">Cobranças por WhatsApp</Label>
                <p id={`${id}-help`} className="mt-1 text-metadata-ui text-muted-foreground">
                    Marque somente depois de o paciente autorizar mensagens de cobrança para o número cadastrado
                    {consent?.phoneLastFour ? ` (final ${consent.phoneLastFour})` : ''}. A autorização fica vinculada a esse número.
                </p>
            </div>
            <Switch id={`${id}-switch`} aria-describedby={`${id}-help`} checked={consent?.optedIn ?? false}
                disabled={loading || saving || !consent?.phoneLastFour || (consent.optedIn && !consent.phoneMatches)}
                onCheckedChange={(checked) => checked ? setConfirmOpen(true) : void revoke()} />
        </div>
        {consent?.optedIn && !consent.phoneMatches && (
            <div role="status" className="space-y-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 text-metadata-ui text-warning-readable">
                <p>O telefone mudou desde a autorização. Nenhuma cobrança será enviada ao novo número até a confirmação.</p>
                <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => { setConfirmed(false); setConfirmOpen(true); }}>
                    Confirmar autorização para o número atual
                </Button>
            </div>
        )}
        {!loading && !consent?.phoneLastFour && <p role="note" className="text-metadata-ui text-muted-foreground">Cadastre um telefone válido antes de registrar a autorização.</p>}
        {updatedAt && <p className="text-metadata-ui text-muted-foreground">Autorização atualizada em {updatedAt}.</p>}
        {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        <Dialog open={confirmOpen} onOpenChange={(open) => { if (!saving) { setConfirmOpen(open); if (!open) setConfirmed(false); } }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Registrar autorização de cobrança por WhatsApp</DialogTitle>
                    <DialogDescription>
                        A autorização vale somente para o número cadastrado que termina em {consent?.phoneLastFour ?? '…'}.
                        Se o telefone mudar, será necessária uma nova confirmação. Ela vale para o envio pela equipe e para o automático, que também precisa estar ativado nas configurações.
                    </DialogDescription>
                </DialogHeader>
                <label htmlFor={`${id}-confirm`} className="flex items-start gap-3 rounded-[var(--radius-control)] border border-border p-3 ds-type-label text-foreground">
                    <Checkbox id={`${id}-confirm`} checked={confirmed} onCheckedChange={(checked) => setConfirmed(checked === true)} />
                    <span>Confirmei com o paciente que ele autoriza receber cobranças e códigos Pix pelo WhatsApp neste número.</span>
                </label>
                {error && <p role="alert" className="text-metadata-ui text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => { setConfirmOpen(false); setConfirmed(false); }}>Cancelar</Button>
                    <Button type="button" disabled={saving || !confirmed} onClick={() => void grant()}>
                        {saving ? 'Salvando…' : 'Registrar autorização'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </section>;
}
