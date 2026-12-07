'use client';

import { useCallback, useEffect, useState } from 'react';
import { IdCard, Loader2, RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { getProfessionalProfiles, saveProfessionalProfile, syncProfessionalProfiles } from '@/app/(dashboard)/settings/professional-profile-actions';
import { EMPTY_PROFESSIONAL_RECORD, type ProfessionalProfile, type ProfessionalRecord } from '@/config/professional-profile';
import type { SchedulingProfessional } from '@/config/scheduling';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const DAY = 86_400_000;

/**
 * Configurações → Agenda → Cadastro completo: personal data of each
 * professional (only administrators see it). With the Clínica Total as the
 * official agenda, empty fields are filled from there every day and the last
 * copy read is shown for reference.
 */
export function ProfessionalRecords({ professionals, clinicaTotal }: { professionals: SchedulingProfessional[]; clinicaTotal: boolean }) {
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
            // Nobody needs to press anything: a record never read, or read more than a day ago, is read now.
            const linked = professionals.filter((item) => item.clinicaTotalId);
            const stale = linked.some((item) => { const read = map.get(item.id)?.clinicaTotal?.readAt; return !read || Date.now() - Date.parse(read) > DAY; });
            if (clinicaTotal && stale) void sync(true);
        }).catch(() => { if (alive) setError('Não foi possível carregar.'); });
        return () => { alive = false; };
        // Loaded once per screen; the list of professionals comes from the saved settings.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <section aria-labelledby="professional-records-title" className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="professional-records">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                    <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><IdCard className="h-4 w-4" /></span>
                    <div className="min-w-0">
                        <h4 id="professional-records-title" className="ds-type-body font-semibold text-foreground">Cadastro completo dos profissionais</h4>
                        <p className="text-metadata-ui text-muted-foreground">
                            Dados pessoais de cada profissional, vistos só por administradores. {clinicaTotal ? 'Os campos vazios são preenchidos sozinhos com o Clínica Total, todo dia; o que a equipe editar aqui nunca é substituído.' : 'Edite e salve cada um.'}
                        </p>
                    </div>
                </div>
                {clinicaTotal && (
                    <Button type="button" variant="outline" size="sm" disabled={syncing} onClick={() => void sync()}>
                        {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Atualizar do Clínica Total
                    </Button>
                )}
            </div>
            {error && <p role="alert" className="text-metadata-ui text-destructive">{error}</p>}
            {!profiles && !error && <p role="status" className="text-metadata-ui text-muted-foreground">Carregando…</p>}
            {profiles && professionals.length === 0 && <p className="text-metadata-ui text-muted-foreground">Salve os profissionais acima primeiro.</p>}
            {profiles && (
                <ul className="space-y-2">
                    {professionals.map((professional) => (
                        <li key={professional.id}>
                            {/* A new read from the Clínica Total remounts the editor with the new record. */}
                            <RecordEditor key={profiles.get(professional.id)?.clinicaTotal?.readAt ?? 'none'} professional={professional} profile={profiles.get(professional.id) ?? null}
                                onSaved={(record) => setProfiles((current) => new Map(current ?? []).set(professional.id, { ...(current?.get(professional.id) ?? { professionalId: professional.id, clinicaTotal: null, updatedAt: null }), record }))} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

function RecordEditor({ professional, profile, onSaved }: { professional: SchedulingProfessional; profile: ProfessionalProfile | null; onSaved: (record: ProfessionalRecord) => void }) {
    const [record, setRecord] = useState<ProfessionalRecord>(profile?.record ?? EMPTY_PROFESSIONAL_RECORD);
    const [saving, setSaving] = useState(false);
    const set = (patch: Partial<ProfessionalRecord>) => setRecord((current) => ({ ...current, ...patch }));
    const setAddress = (patch: Partial<ProfessionalRecord['address']>) => setRecord((current) => ({ ...current, address: { ...current.address, ...patch } }));
    const id = (field: string) => `record-${professional.id}-${field}`;
    const save = async () => {
        setSaving(true);
        try {
            const result = await saveProfessionalProfile(professional.id, record);
            if (!result.success) { toast.error(result.error); return; }
            onSaved(result.value);
            toast.success(`Cadastro de ${professional.name} salvo.`);
        } catch { toast.error('Não foi possível salvar agora.'); } finally { setSaving(false); }
    };
    const filled = [record.email, record.phone, record.cpf, record.birthDate, record.address.street, record.specialty].filter(Boolean).length;
    const text = (field: keyof ProfessionalRecord, label: string, extra: Partial<React.ComponentProps<typeof Input>> = {}) => (
        <div className="flex flex-col gap-1">
            <Label htmlFor={id(field)} className={labelClass}>{label}</Label>
            <Input id={id(field)} value={String(record[field] ?? '')} onChange={(event) => set({ [field]: event.target.value } as Partial<ProfessionalRecord>)} {...extra} />
        </div>
    );
    return (
        <details className="rounded-[var(--radius-control)] border border-border bg-card">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 ds-type-body font-medium text-foreground">
                <span>{professional.name || 'Sem nome'}{professional.profession ? <span className="font-normal text-muted-foreground"> · {professional.profession}</span> : null}</span>
                <span className="text-metadata-ui text-muted-foreground">{`${filled} de 6 dados principais`}{profile?.clinicaTotal ? ' · ligado ao Clínica Total' : ''}</span>
            </summary>
            <div className="space-y-3 border-t border-border p-3">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {text('fullName', 'Nome completo', { maxLength: 120 })}
                    {text('specialty', 'Especialidade', { maxLength: 120 })}
                    {text('license', 'Registro profissional (CRP, CRM…)', { maxLength: 40 })}
                    {text('email', 'E-mail', { type: 'email', maxLength: 160 })}
                    {text('phone', 'Telefone', { type: 'tel', maxLength: 25 })}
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
                    {text('since', 'Na clínica desde', { type: 'date' })}
                </div>
                <fieldset className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1fr)] lg:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1fr)_minmax(0,1fr)_4rem_7rem]">
                    <legend className={`${labelClass} mb-1`}>Endereço</legend>
                    {([['street', 'Rua'], ['number', 'Número'], ['district', 'Bairro'], ['city', 'Cidade'], ['state', 'UF'], ['zip', 'CEP']] as const).map(([field, label]) => (
                        <div key={field} className="flex flex-col gap-1">
                            <Label htmlFor={id(`address-${field}`)} className="sr-only">{label}</Label>
                            <Input id={id(`address-${field}`)} placeholder={label} value={record.address[field]} onChange={(event) => setAddress({ [field]: event.target.value })} />
                        </div>
                    ))}
                </fieldset>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                        <Label htmlFor={id('insurances')} className={labelClass}>Convênios (separe por vírgula)</Label>
                        <Input id={id('insurances')} value={record.insurances.join(', ')} onChange={(event) => set({ insurances: event.target.value.split(',').map((item) => item.trim()) })} />
                    </div>
                    <div className="flex flex-col gap-1">
                        <Label htmlFor={id('services')} className={labelClass}>Serviços no Clínica Total (separe por vírgula)</Label>
                        <Input id={id('services')} value={record.services.join(', ')} onChange={(event) => set({ services: event.target.value.split(',').map((item) => item.trim()) })} />
                    </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-metadata-ui text-muted-foreground">
                        {profile?.clinicaTotal ? `Lido do Clínica Total em ${new Date(profile.clinicaTotal.readAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.` : professional.clinicaTotalId ? 'Ainda não lido do Clínica Total.' : 'Sem ligação com o Clínica Total.'}
                    </p>
                    <Button type="button" size="sm" disabled={saving} onClick={() => void save()}>
                        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar cadastro
                    </Button>
                </div>
            </div>
        </details>
    );
}
