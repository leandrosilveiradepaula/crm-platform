'use client';

import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { usePermissions } from '@/hooks/usePermissions';
import { eraseFinancialGuardian, getFinancialGuardian, saveFinancialGuardian, saveFinancialGuardianConsent } from '@/app/(dashboard)/leads/payment-preference-actions';
import { GUARDIAN_RELATIONSHIPS, GUARDIAN_RELATIONSHIP_LABELS, type FinancialGuardian as Guardian, type GuardianRelationship } from '@/config/financial-guardian';

type Draft = { name: string; relationship: GuardianRelationship | ''; cpf: string; phone: string; email: string };
const emptyDraft = (guardian: Guardian | null): Draft => ({
    name: guardian?.name ?? '', relationship: guardian?.relationship ?? '', cpf: guardian?.cpf ?? '', phone: guardian?.phone ?? '', email: guardian?.email ?? '',
});
const field = 'h-9 w-full rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-body';

/** "Responsável financeiro" of the patient: who is billed (and consents to the WhatsApp charge) instead of the patient. */
export function FinancialGuardian({ leadId }: { leadId: string }) {
    const id = useId();
    const { can } = usePermissions();
    const [erasing, setErasing] = useState(false);
    const [state, setState] = useState<{ guardian: Guardian; canEdit: boolean } | null>(null);
    const [draft, setDraft] = useState<Draft>(emptyDraft(null));
    const [open, setOpen] = useState(false);
    const [authorized, setAuthorized] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const apply = (result: Awaited<ReturnType<typeof getFinancialGuardian>>) => {
        if (!result.success) { setError(result.error); return; }
        setState(result.value);
        setDraft(emptyDraft(result.value.guardian));
        setOpen(result.value.guardian.enabled);
    };
    const load = async () => apply(await getFinancialGuardian(leadId));
    useEffect(() => {
        let active = true;
        void getFinancialGuardian(leadId).then((result) => { if (active) apply(result); });
        return () => { active = false; };
    }, [leadId]);

    if (!state) return error ? <p role="alert" className="py-2 text-metadata-ui text-destructive-readable">{error}</p> : null;
    const { guardian, canEdit } = state;

    const run = async (action: () => Promise<{ success: true } | { success: false; error: string }>, done: string) => {
        setSaving(true); setError('');
        try {
            const result = await action();
            if (!result.success) throw new Error(result.error);
            await load();
            toast.success(done);
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível salvar.'); } finally { setSaving(false); }
    };
    const save = (enabled: boolean) => run(() => saveFinancialGuardian(leadId, { enabled, ...draft, relationship: draft.relationship || null }),
        enabled ? 'Responsável financeiro salvo.' : 'Responsável financeiro desativado.');
    const set = (key: keyof Draft) => (event: { target: { value: string } }) => setDraft({ ...draft, [key]: event.target.value });

    return <section className="space-y-2 border-b border-border py-2.5 ds-type-label" aria-labelledby={`${id}-title`}>
        <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
                <Label id={`${id}-title`} htmlFor={`${id}-switch`} className="text-muted-foreground">Responsável financeiro</Label>
                <p className="mt-1 text-metadata-ui text-muted-foreground">
                    Quando houver, a cobrança vai para o responsável, no telefone e com a autorização dele. A autorização do paciente deixa de valer.
                </p>
            </div>
            <Switch id={`${id}-switch`} checked={open} disabled={!canEdit || saving}
                onCheckedChange={(checked) => { if (checked) setOpen(true); else if (guardian.enabled) void save(false); else setOpen(false); }} />
        </div>
        {open && <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Nome *</span>
                <input className={field} value={draft.name} maxLength={200} disabled={!canEdit} onChange={set('name')} /></label>
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Relação</span>
                <select className={field} value={draft.relationship} disabled={!canEdit} onChange={set('relationship')}>
                    <option value="">Não informada</option>
                    {GUARDIAN_RELATIONSHIPS.map((value) => <option key={value} value={value}>{GUARDIAN_RELATIONSHIP_LABELS[value]}</option>)}
                </select></label>
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Telefone / WhatsApp *</span>
                <input className={field} type="tel" inputMode="tel" value={draft.phone} maxLength={30} disabled={!canEdit} onChange={set('phone')} placeholder="(00) 00000-0000" /></label>
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">CPF</span>
                <input className={field} inputMode="numeric" value={draft.cpf} maxLength={14} disabled={!canEdit} onChange={set('cpf')} placeholder="000.000.000-00" /></label>
            <label className="space-y-1 sm:col-span-2"><span className="text-metadata-ui text-muted-foreground">E-mail</span>
                <input className={field} type="email" value={draft.email} maxLength={200} disabled={!canEdit} onChange={set('email')} /></label>
            {canEdit && <div className="sm:col-span-2"><Button type="button" size="sm" disabled={saving || !draft.name.trim() || !draft.phone.trim()} onClick={() => void save(true)}>Salvar responsável</Button></div>}
        </div>}
        {guardian.enabled && <div className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
            <div className="flex items-start justify-between gap-3">
                <p className="text-metadata-ui text-foreground">Cobranças por WhatsApp para {guardian.name}: {guardian.optedIn && guardian.phoneMatches ? 'autorizadas' : 'sem autorização'}.</p>
                {guardian.optedIn && canEdit && <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void run(() => saveFinancialGuardianConsent(leadId, false), 'Autorização removida.')}>Remover</Button>}
            </div>
            {!guardian.optedIn && canEdit && <>
                <label htmlFor={`${id}-ok`} className="flex items-start gap-3 text-metadata-ui text-foreground">
                    <Checkbox id={`${id}-ok`} checked={authorized} onCheckedChange={(checked) => setAuthorized(checked === true)} />
                    <span>Confirmei com o responsável que ele autoriza receber cobranças e códigos Pix pelo WhatsApp neste número.</span>
                </label>
                <Button type="button" size="sm" disabled={saving || !authorized} onClick={() => void run(async () => { const r = await saveFinancialGuardianConsent(leadId, true); setAuthorized(false); return r; }, 'Autorização registrada.')}>Registrar autorização</Button>
            </>}
        </div>}
        {(guardian.enabled || guardian.name) && can('leads:delete') && (erasing
            ? <div role="group" className="space-y-2 rounded-[var(--radius-control)] border border-destructive bg-destructive/5 p-3">
                <p className="text-metadata-ui text-foreground">Exclui nome, CPF, telefone, e-mail e autorização do responsável. O paciente, as consultas e os registros financeiros continuam, e as cobranças voltam a ir para o paciente. Não dá para desfazer.</p>
                <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setErasing(false)}>Cancelar</Button>
                    <Button type="button" size="sm" variant="destructive" disabled={saving}
                        onClick={() => void run(async () => { const r = await eraseFinancialGuardian(leadId); if (r.success) setErasing(false); return r; }, 'Dados do responsável excluídos.')}>Excluir dados do responsável</Button>
                </div>
            </div>
            : <Button type="button" size="sm" variant="outline" className="text-destructive-readable" onClick={() => setErasing(true)}>Excluir dados do responsável (LGPD)</Button>)}
        {error && <p role="alert" className="text-destructive-readable">{error}</p>}
    </section>;
}
