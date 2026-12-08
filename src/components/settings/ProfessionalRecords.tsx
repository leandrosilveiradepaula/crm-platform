'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { getProfessionalProfiles, syncProfessionalProfiles } from '@/app/(dashboard)/settings/professional-profile-actions';
import type { ProfessionalProfile, ProfessionalRecord } from '@/config/professional-profile';
import type { SchedulingProfessional } from '@/config/scheduling';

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

export function ProfessionalRecordFields({ professional, profile, record, onChange }: {
    professional: SchedulingProfessional; profile: ProfessionalProfile | null; record: ProfessionalRecord; onChange: (record: ProfessionalRecord) => void;
}) {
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
                <div className="flex flex-col gap-1">
                    <Label htmlFor={id('insurances')} className={labelClass}>Convênios (separe por vírgula)</Label>
                    <Input id={id('insurances')} value={record.insurances.join(', ')} onChange={(event) => set({ insurances: event.target.value.split(',').map((item) => item.trim()) })} />
                </div>
                <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label htmlFor={id('services')} className={labelClass}>Serviços no Clínica Total (separe por vírgula)</Label>
                    <Input id={id('services')} value={record.services.join(', ')} onChange={(event) => set({ services: event.target.value.split(',').map((item) => item.trim()) })} />
                </div>
            </RecordGroup>
            <p className="text-metadata-ui text-muted-foreground">
                {profile?.clinicaTotal ? `Lido do Clínica Total em ${new Date(profile.clinicaTotal.readAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}. Os campos vazios são preenchidos de lá; o que a equipe editar aqui nunca é substituído.` : professional.clinicaTotalId ? 'Ainda não lido do Clínica Total.' : 'Sem ligação com o Clínica Total. Para ligar: Agenda oficial → Ligar profissionais.'}
            </p>
        </div>
    );
}
