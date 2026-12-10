'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { getProfessionalProfiles, syncProfessionalProfiles } from '@/app/(dashboard)/settings/professional-profile-actions';
import type { ProfessionalProfile, ProfessionalRecord } from '@/config/professional-profile';
import { attendsPlan, type HealthPlan, type SchedulingProfessional } from '@/config/scheduling';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const DAY = 86_400_000;

/**
 * The complete record of every professional (personal data, administrators
 * only). With the Clínica Total as the official agenda, a record never read
 * (or read more than a day ago) is read again on its own; empty fields are
 * filled from there and what the team edited is never replaced.
 */
export function useProfessionalProfiles(professionals: SchedulingProfessional[], clinicaTotal: boolean) {
    const [profiles, setProfiles] = useState<Map<string, ProfessionalProfile> | null>(null);
    const [syncing, setSyncing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const sync = useCallback(async (quiet = false) => {
        setSyncing(true);
        try {
            const result = await syncProfessionalProfiles();
            if (!result.success) { if (!quiet) toast.error(result.error); return; }
            setProfiles(new Map(result.value.profiles.map((item) => [item.professionalId, item])));
            if (!quiet) toast.success(`${result.value.read} ${result.value.read === 1 ? 'cadastro lido' : 'cadastros lidos'} do Clínica Total.`);
        } catch { if (!quiet) toast.error('Não foi possível atualizar agora.'); } finally { setSyncing(false); }
    }, []);

    useEffect(() => {
        let alive = true;
        getProfessionalProfiles().then((result) => {
            if (!alive) return;
            if (!result.success) { setError(result.error); return; }
            const map = new Map(result.value.map((item) => [item.professionalId, item]));
            setProfiles(map);
            const linked = professionals.filter((item) => item.clinicaTotalId);
            const stale = linked.some((item) => { const read = map.get(item.id)?.clinicaTotal?.readAt; return !read || Date.now() - Date.parse(read) > DAY; });
            if (clinicaTotal && stale) void sync(true);
        }).catch(() => { if (alive) setError('Não foi possível carregar.'); });
        return () => { alive = false; };
        // Loaded once per screen; the list of professionals comes from the saved settings.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const store = useCallback((professionalId: string, record: ProfessionalRecord) => setProfiles((current) => new Map(current ?? []).set(professionalId, {
        ...(current?.get(professionalId) ?? { professionalId, clinicaTotal: null, updatedAt: null }), record,
    })), []);

    return { profiles, syncing, error, sync, store };
}

/** Number of the six main fields filled (shown in the list of professionals). */
export const recordFilled = (record: ProfessionalRecord | null | undefined) =>
    record ? [record.email, record.phone, record.cpf, record.birthDate, record.address.street, record.specialty].filter(Boolean).length : 0;

/** Fields of the complete record, controlled by the professional's panel. */
/** A titled box of record fields, two per row. */
function RecordGroup({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <fieldset className="grid gap-3 rounded-[var(--radius-control)] border border-border p-3 sm:grid-cols-2">
            <legend className="px-1 ds-type-body font-semibold text-foreground">{title}</legend>
            {children}
        </fieldset>
    );
}

/** Names already used by the other professionals, offered as one-tap suggestions. */
export const recordSuggestions = (profiles: Iterable<ProfessionalProfile> | null | undefined) => {
    const insurances = new Map<string, string>();
    const services = new Map<string, string>();
    for (const profile of profiles ?? []) {
        for (const item of profile.record.insurances) if (item.trim()) insurances.set(item.trim().toLocaleLowerCase('pt-BR'), item.trim());
        for (const item of profile.record.services) if (item.trim()) services.set(item.trim().toLocaleLowerCase('pt-BR'), item.trim());
    }
    const sorted = (map: Map<string, string>) => [...map.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return { insurances: sorted(insurances), services: sorted(services) };
};
export type RecordSuggestions = ReturnType<typeof recordSuggestions>;

const TAG_MAX_LENGTH = 120;
const TAG_MAX_ITEMS = 60;

/** A list of names as tags: each one with an X to remove, a field where Enter adds, and suggestions from the other professionals. */
function TagList({ id, label, placeholder, items, suggestions, onChange }: {
    id: string; label: string; placeholder: string; items: string[]; suggestions: string[]; onChange: (items: string[]) => void;
}) {
    const [draft, setDraft] = useState('');
    const clean = items.filter((item) => item.trim());
    const has = (value: string) => clean.some((item) => item.toLocaleLowerCase('pt-BR') === value.toLocaleLowerCase('pt-BR'));
    const add = (value: string) => {
        const name = value.replace(/\s+/g, ' ').trim().slice(0, TAG_MAX_LENGTH);
        setDraft('');
        if (!name || has(name) || clean.length >= TAG_MAX_ITEMS) return;
        onChange([...clean, name]);
    };
    const remove = (value: string) => onChange(clean.filter((item) => item !== value));
    const query = draft.trim().toLocaleLowerCase('pt-BR');
    const offered = suggestions.filter((item) => !has(item) && (!query || item.toLocaleLowerCase('pt-BR').includes(query))).slice(0, 12);
    return (
        <div className="flex flex-col gap-2">
            <Label htmlFor={id} className={labelClass}>{label}</Label>
            {clean.length > 0 ? (
                <ul className="flex flex-wrap gap-2" aria-label={`${label}: marcados`}>
                    {clean.map((item) => (
                        <li key={item} className="flex items-center gap-1 rounded-full border border-primary bg-primary/10 py-1 pr-1 pl-3 ds-type-body text-foreground">
                            {item}
                            <button type="button" onClick={() => remove(item)} aria-label={`Tirar ${item}`}
                                className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-raised hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                                <X aria-hidden="true" className="size-4" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : <p className="text-metadata-ui text-muted-foreground">Nenhum ainda.</p>}
            <div className="flex gap-2">
                <Input id={id} value={draft} maxLength={TAG_MAX_LENGTH} placeholder={placeholder}
                    onChange={(event) => {
                        // Pasting "A, B, C" still works: each part becomes a tag.
                        const value = event.target.value;
                        if (value.includes(',')) {
                            const parts = value.split(',');
                            const rest = parts.pop() ?? '';
                            const names = parts.map((part) => part.replace(/\s+/g, ' ').trim().slice(0, TAG_MAX_LENGTH)).filter(Boolean);
                            const next = [...clean];
                            for (const name of names) if (!next.some((item) => item.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR')) && next.length < TAG_MAX_ITEMS) next.push(name);
                            if (next.length !== clean.length) onChange(next);
                            setDraft(rest.trimStart());
                            return;
                        }
                        setDraft(value);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') { event.preventDefault(); add(draft); }
                        else if (event.key === 'Backspace' && !draft && clean.length) remove(clean[clean.length - 1]);
                    }} />
                <Button type="button" variant="outline" onClick={() => add(draft)} disabled={!draft.trim()}>
                    <Plus className="h-4 w-4" /> Adicionar
                </Button>
            </div>
            {offered.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-metadata-ui text-muted-foreground">Usados por outros:</span>
                    {offered.map((item) => (
                        <button key={item} type="button" onClick={() => add(item)}
                            className="rounded-full border border-dashed border-border px-3 py-1 text-metadata-ui text-foreground hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                            + {item}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

export function ProfessionalRecordFields({ professional, profile, record, suggestions = { insurances: [], services: [] }, plans = [], onPlansChange, onOpenPlans, onChange }: {
    professional: SchedulingProfessional; profile: ProfessionalProfile | null; record: ProfessionalRecord;
    suggestions?: RecordSuggestions;
    /** Plans of Configurações → Agenda → Planos de saúde. */
    plans?: readonly HealthPlan[];
    /** Null: all plans (also the ones added later). */
    onPlansChange?: (healthPlanIds: string[] | null) => void;
    onOpenPlans?: () => void;
    onChange: (record: ProfessionalRecord) => void;
}) {
    const allPlans = plans.map((plan) => plan.id);
    const togglePlan = (planId: string, on: boolean) => {
        const current = allPlans.filter((id) => attendsPlan(professional, id));
        const next = on ? [...new Set([...current, planId])] : current.filter((id) => id !== planId);
        onPlansChange?.(next.length === allPlans.length ? null : next);
    };
    const set = (patch: Partial<ProfessionalRecord>) => onChange({ ...record, ...patch });
    const setAddress = (patch: Partial<ProfessionalRecord['address']>) => onChange({ ...record, address: { ...record.address, ...patch } });
    const id = (field: string) => `record-${professional.id}-${field}`;
    const text = (field: keyof ProfessionalRecord, label: string, extra: Partial<React.ComponentProps<typeof Input>> = {}) => (
        <div className="flex flex-col gap-1">
            <Label htmlFor={id(field)} className={labelClass}>{label}</Label>
            <Input id={id(field)} value={String(record[field] ?? '')} onChange={(event) => set({ [field]: event.target.value } as Partial<ProfessionalRecord>)} {...extra} />
        </div>
    );
    return (
        <div className="space-y-3">
            <RecordGroup title="Pessoal">
                {text('fullName', 'Nome completo', { maxLength: 120 })}
                {text('cpf', 'CPF', { maxLength: 20, inputMode: 'numeric' })}
                {text('birthDate', 'Nascimento', { type: 'date' })}
                <div className="flex flex-col gap-1">
                    <Label htmlFor={id('sex')} className={labelClass}>Sexo</Label>
                    <ThemeSelect id={id('sex')} className="h-10 w-full" value={record.sex} onChange={(event) => set({ sex: event.target.value as ProfessionalRecord['sex'] })}>
                        <option value="">Não informado</option>
                        <option value="F">Feminino</option>
                        <option value="M">Masculino</option>
                    </ThemeSelect>
                </div>
            </RecordGroup>
            <RecordGroup title="Contato">
                {text('phone', 'Telefone', { type: 'tel', maxLength: 25 })}
                {text('email', 'E-mail', { type: 'email', maxLength: 160 })}
            </RecordGroup>
            <fieldset className="grid gap-2 rounded-[var(--radius-control)] border border-border p-3 sm:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1fr)]">
                <legend className="px-1 ds-type-body font-semibold text-foreground">Endereço</legend>
                {([['street', 'Rua'], ['number', 'Número'], ['district', 'Bairro'], ['city', 'Cidade'], ['state', 'UF'], ['zip', 'CEP']] as const).map(([field, label]) => (
                    <div key={field} className="flex flex-col gap-1">
                        <Label htmlFor={id(`address-${field}`)} className="sr-only">{label}</Label>
                        <Input id={id(`address-${field}`)} placeholder={label} value={record.address[field]} onChange={(event) => setAddress({ [field]: event.target.value })} />
                    </div>
                ))}
            </fieldset>
            <RecordGroup title="Na clínica">
                {text('specialty', 'Especialidade', { maxLength: 120 })}
                {text('license', 'Registro profissional (CRP, CRM…)', { maxLength: 40 })}
                {text('since', 'Na clínica desde', { type: 'date' })}
                <fieldset className="space-y-1.5 sm:col-span-2" data-qa-region="professional-plans">
                    <legend className={labelClass}>Planos de saúde que atende</legend>
                    {plans.length === 0 ? (
                        <p className="text-metadata-ui text-muted-foreground">
                            Nenhum plano cadastrado.{onOpenPlans && <>{' '}<button type="button" className="focus-ring rounded-[var(--radius-control)] font-semibold text-primary underline-offset-2 hover:underline" onClick={onOpenPlans}>Cadastrar planos</button></>}
                        </p>
                    ) : (
                        <>
                            <div className="flex flex-wrap gap-x-4 gap-y-2">
                                {plans.map((plan) => (
                                    <label key={plan.id} className="flex items-center gap-2 ds-type-body text-foreground">
                                        <Checkbox checked={attendsPlan(professional, plan.id)} onCheckedChange={(value) => togglePlan(plan.id, value === true)} />
                                        {plan.name || 'Plano sem nome'}
                                    </label>
                                ))}
                            </div>
                            <p className="text-metadata-ui text-muted-foreground">
                                {Array.isArray(professional.healthPlanIds) ? 'Só os planos marcados.' : 'Todos os planos, inclusive os que forem cadastrados depois.'}
                            </p>
                        </>
                    )}
                </fieldset>
                <div className="sm:col-span-2">
                    <TagList id={id('services')} label="Serviços no Clínica Total" placeholder="Escreva um serviço e aperte Enter" items={record.services}
                        suggestions={suggestions.services} onChange={(services) => set({ services })} />
                </div>
            </RecordGroup>
            <p className="text-metadata-ui text-muted-foreground">
                {profile?.clinicaTotal ? `Lido do Clínica Total em ${new Date(profile.clinicaTotal.readAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}. Os campos vazios são preenchidos de lá; o que a equipe editar aqui nunca é substituído.` : professional.clinicaTotalId ? 'Ainda não lido do Clínica Total.' : 'Sem ligação com o Clínica Total. Para ligar: Agenda oficial → Ligar profissionais.'}
            </p>
        </div>
    );
}
