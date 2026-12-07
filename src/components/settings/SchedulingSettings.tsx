'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { BellRing, CalendarClock, Clock, Loader2, Lock, Plus, Save, Send, Stethoscope, Trash2, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { runSchedulingReminders, saveSchedulingSettings } from '@/app/(dashboard)/settings/scheduling-actions';
import { ClinicaTotalConnection } from '@/components/settings/ClinicaTotalConnection';
import { ProfessionalRecords } from '@/components/settings/ProfessionalRecords';
import { Textarea } from '@/components/ui/textarea';
import {
    DEFAULT_SCHEDULING_SETTINGS, PROFESSIONAL_MAX_AGE, PROFESSIONAL_NOTES_MAX, REMINDER_HOURS, REMINDER_SEND_HOURS, SCHEDULING_DURATIONS, SCHEDULING_LIMITS, SCHEDULING_PROVIDERS, SCHEDULING_PROVIDER_LABELS, WEEKDAY_LABELS,
    newProfessional, schedulingIssues, type SchedulingSettings as Settings,
} from '@/config/scheduling';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const ageValue = (value: string) => (value === '' ? null : Math.max(0, Math.min(PROFESSIONAL_MAX_AGE, Math.trunc(Number(value)))));
const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
/** Monday first, as people read a week; settings keep Sunday at index 0. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
/** "Seg, Ter, Qui" for the days with hours, or "sem horários". */
const weekSummary = (hours: Settings['hours']) => WEEK_ORDER.filter((day) => hours[day]?.length).map((day) => WEEKDAY_LABELS[day].slice(0, 3)).join(', ') || 'sem horários';

const PROVIDER_HELP: Record<Settings['provider'], string> = {
    crm: 'A agenda do próprio CRM é a oficial. Recepção, assistente e profissionais marcam e acompanham tudo aqui, com os horários das regras abaixo.',
    clinica_total: 'O Clínica Total continua sendo a agenda oficial. Com a chave salva abaixo, o CRM mostra a agenda de lá; marcar e desmarcar continuam no Clínica Total e os pedidos ficam com a recepção.',
    simulated: 'Horários gerados pelas regras abaixo, para testar o atendimento. Só agenda em conversas simuladas e nada vai para a agenda oficial.',
    none: 'Ninguém agenda pelo CRM. O assistente coleta o pedido e passa para a equipe.',
};
/** Official agendas first, then the test one and off. */
const PROVIDER_ORDER: Settings['provider'][] = ['crm', 'clinica_total', 'simulated', 'none'];
const PROVIDER_BADGE: Partial<Record<Settings['provider'], string>> = { clinica_total: 'Só leitura' };

function Block({ id, icon: Icon, title, description, children }: { id: string; icon: typeof Clock; title: string; description: string; children: ReactNode }) {
    return (
        <section aria-labelledby={`${id}-title`} className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span>
                <div className="min-w-0">
                    <h4 id={`${id}-title`} className="ds-type-body font-semibold text-foreground">{title}</h4>
                    <p className="text-metadata-ui text-muted-foreground">{description}</p>
                </div>
            </div>
            {children}
        </section>
    );
}

type Week = Settings['hours'];
/** Open intervals of each weekday (Monday first on screen), used for the clinic and for a professional's own hours. */
function WeekHours({ hours, onChange, label = '' }: { hours: Week; onChange: (next: Week) => void; label?: string }) {
    const setDay = (day: number, list: Week[number]) => onChange(hours.map((current, i) => (i === day ? list : current)));
    const prefix = label ? `${label}, ` : '';
    return (
        <ul className="divide-y divide-border">
            {WEEK_ORDER.map((day) => {
                const list = hours[day] || [];
                const last = list[list.length - 1];
                return (
                    <li key={day} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
                        <span className="w-24 shrink-0 pt-2 ds-type-body font-medium text-foreground">{WEEKDAY_LABELS[day]}</span>
                        <div className="min-w-0 flex-1 space-y-2">
                            {list.length === 0 && <p className="pt-2 text-metadata-ui text-muted-foreground">Fechado</p>}
                            {list.map((interval, index) => (
                                <div key={index} className="flex flex-wrap items-center gap-2">
                                    <Input type="time" aria-label={`${prefix}${WEEKDAY_LABELS[day]}, início do intervalo ${index + 1}`} value={interval.start} className="w-32"
                                        onChange={(event) => setDay(day, list.map((item, j) => (j === index ? { ...item, start: event.target.value } : item)))} />
                                    <span className="text-metadata-ui text-muted-foreground">até</span>
                                    <Input type="time" aria-label={`${prefix}${WEEKDAY_LABELS[day]}, fim do intervalo ${index + 1}`} value={interval.end} className="w-32"
                                        onChange={(event) => setDay(day, list.map((item, j) => (j === index ? { ...item, end: event.target.value } : item)))} />
                                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remover intervalo ${index + 1} de ${WEEKDAY_LABELS[day]}${label ? ` (${label})` : ''}`} onClick={() => setDay(day, list.filter((_, j) => j !== index))}>
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            ))}
                        </div>
                        <Button type="button" variant="ghost" size="sm" className="self-start" disabled={list.length >= SCHEDULING_LIMITS.intervalsPerDay}
                            onClick={() => setDay(day, [...list, last ? { start: last.end, end: last.end < '18:00' ? '18:00' : '20:00' } : { start: '08:00', end: '12:00' }])}>
                            <Plus className="h-4 w-4" /> Intervalo
                        </Button>
                    </li>
                );
            })}
        </ul>
    );
}

export function SchedulingSettings({ initial, canManage, units = [] }: { initial: Settings | null; canManage: boolean; units?: string[] }) {
    const [settings, setSettings] = useState<Settings>(initial ?? DEFAULT_SCHEDULING_SETTINGS);
    const [saving, setSaving] = useState(false);
    const [running, setRunning] = useState(false);
    const [saved, setSaved] = useState(initial ?? DEFAULT_SCHEDULING_SETTINGS);
    const issues = useMemo(() => schedulingIssues(settings), [settings]);
    // Units of Agente de IA plus any already saved on a professional, so none disappears from the screen.
    const allUnits = useMemo(() => [...new Set([...units, ...settings.professionals.flatMap((item) => item.units), ...settings.restrictedUnits.map((item) => item.name)])].filter(Boolean), [units, settings.professionals, settings.restrictedUnits]);
    const update = (patch: Partial<Settings>) => setSettings((current) => ({ ...current, ...patch }));

    if (!canManage) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-foreground">
                Só administradores podem ver e alterar a agenda.
            </p>
        );
    }

    const setService = (id: string, patch: Partial<Settings['services'][number]>) =>
        update({ services: settings.services.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
    const removeService = (id: string) => update({
        services: settings.services.filter((item) => item.id !== id),
        professionals: settings.professionals.map((item) => ({ ...item, serviceIds: item.serviceIds.filter((serviceId) => serviceId !== id) })),
    });
    const setProfessional = (id: string, patch: Partial<Settings['professionals'][number]>) =>
        update({ professionals: settings.professionals.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
    const save = async () => {
        if (settings.services.some((item) => !item.name.trim()) || settings.professionals.some((item) => !item.name.trim())) {
            toast.error('Dê um nome a cada serviço e profissional, ou remova a linha.');
            return;
        }
        setSaving(true);
        const result = await saveSchedulingSettings(settings);
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setSettings(result.value);
        setSaved(result.value);
        toast.success('Agenda salva.');
    };
    const setReminder = (patch: Partial<Settings['reminder']>) => update({ reminder: { ...settings.reminder, ...patch } });
    const runReminders = async () => {
        setRunning(true);
        const result = await runSchedulingReminders();
        setRunning(false);
        if (!result.success) { toast.error(result.error); return; }
        const { sent, failed } = result.value;
        if (!sent && !failed) toast.info('Nenhum lembrete pendente agora.');
        else if (failed) toast.error(`${sent} lembrete(s) enviado(s), ${failed} não enviado(s). O motivo aparece na conversa.`);
        else toast.success(`${sent} lembrete(s) enviado(s).`);
    };

    return (
        <div className="space-y-6" data-qa-region="scheduling-settings">
            <div>
                <h3 className="ds-type-section-title text-foreground">Agenda</h3>
                <p className="text-metadata-ui text-muted-foreground">
                    Escolha qual é a agenda oficial. No dia da troca do Clínica Total para a agenda do CRM, basta marcar Agenda do CRM e salvar.
                </p>
            </div>

            <Block id="scheduling-provider" icon={CalendarClock} title="Agenda oficial" description="Onde os horários são consultados e marcados.">
                <div role="radiogroup" aria-labelledby="scheduling-provider-title" className="grid gap-2 sm:grid-cols-2">
                    {PROVIDER_ORDER.filter((provider) => SCHEDULING_PROVIDERS.includes(provider)).map((provider) => (
                        <label key={provider} className={`flex cursor-pointer items-start gap-3 rounded-[var(--radius-control)] border p-3 ${settings.provider === provider ? 'border-primary bg-primary/5' : 'border-border'}`}>
                            <input type="radio" name="scheduling-provider" value={provider} checked={settings.provider === provider} onChange={() => update({ provider })} className="mt-1 h-4 w-4 accent-[var(--color-primary)]" />
                            <span className="min-w-0">
                                <span className="flex flex-wrap items-center gap-2 ds-type-body font-medium text-foreground">
                                    {SCHEDULING_PROVIDER_LABELS[provider]}
                                    {PROVIDER_BADGE[provider] && <span className="rounded-full bg-warning-subtle px-2 py-0.5 text-metadata-ui font-semibold text-warning-readable">{PROVIDER_BADGE[provider]}</span>}
                                </span>
                                <span className="block text-metadata-ui text-muted-foreground">{PROVIDER_HELP[provider]}</span>
                            </span>
                        </label>
                    ))}
                </div>
                {settings.provider === 'clinica_total' && (
                    <ClinicaTotalConnection professionals={settings.professionals} services={settings.services} onProfessionalsChange={(professionals) => update({ professionals })} />
                )}
            </Block>

            <Block id="scheduling-services" icon={Stethoscope} title="Serviços" description="O que pode ser agendado e quanto tempo ocupa na agenda.">
                {settings.services.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhum serviço ainda. Exemplo: Avaliação inicial, 50 minutos.</p>}
                <ul className="space-y-2">
                    {settings.services.map((service, index) => (
                        <li key={service.id} className="flex flex-wrap items-end gap-2">
                            <div className="min-w-0 flex-1 basis-48 space-y-1">
                                <Label htmlFor={`service-${service.id}`} className={labelClass}>{`Serviço ${index + 1}`}</Label>
                                <Input id={`service-${service.id}`} value={service.name} maxLength={SCHEDULING_LIMITS.name} placeholder="Avaliação inicial" onChange={(event) => setService(service.id, { name: event.target.value })} />
                            </div>
                            <div className="w-36 space-y-1">
                                <Label htmlFor={`service-${service.id}-duration`} className={labelClass}>Duração</Label>
                                <ThemeSelect id={`service-${service.id}-duration`} value={String(service.durationMinutes)} onChange={(event) => setService(service.id, { durationMinutes: Number(event.target.value) })} className="h-10 w-full">
                                    {[...new Set([...SCHEDULING_DURATIONS, service.durationMinutes])].sort((a, b) => a - b).map((value) => <option key={value} value={value}>{`${value} min`}</option>)}
                                </ThemeSelect>
                            </div>
                            <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${service.name || `serviço ${index + 1}`}`} onClick={() => removeService(service.id)}>
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </li>
                    ))}
                </ul>
                <Button type="button" variant="outline" size="sm" disabled={settings.services.length >= SCHEDULING_LIMITS.services}
                    onClick={() => update({ services: [...settings.services, { id: newId('s'), name: '', durationMinutes: 50 }] })}>
                    <Plus className="h-4 w-4" /> Adicionar serviço
                </Button>
            </Block>

            <Block id="scheduling-professionals" icon={UserRound} title="Profissionais" description="Quem atende, quais serviços faz, em que unidades e para que idades: isso escolhe o profissional da triagem. Pelo WhatsApp cadastrado, o profissional fala direto com a equipe, sem o assistente. Todos seguem os horários abaixo.">
                {settings.professionals.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhum profissional ainda.</p>}
                <ul className="space-y-3">
                    {settings.professionals.map((professional, index) => (
                        <li key={professional.id} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                            <div className="flex items-end gap-2">
                                <div className="min-w-0 flex-1 space-y-1">
                                    <Label htmlFor={`professional-${professional.id}`} className={labelClass}>{`Profissional ${index + 1}`}</Label>
                                    <Input id={`professional-${professional.id}`} value={professional.name} maxLength={SCHEDULING_LIMITS.name} placeholder="Nome como o contato deve ler" onChange={(event) => setProfessional(professional.id, { name: event.target.value })} />
                                </div>
                                <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${professional.name || `profissional ${index + 1}`}`}
                                    onClick={() => update({ professionals: settings.professionals.filter((item) => item.id !== professional.id) })}>
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                            {settings.services.length > 0 ? (
                                <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
                                    <legend className="sr-only">{`Serviços de ${professional.name || `profissional ${index + 1}`}`}</legend>
                                    {settings.services.map((service) => {
                                        const id = `professional-${professional.id}-${service.id}`;
                                        const checked = professional.serviceIds.includes(service.id);
                                        return (
                                            <span key={service.id} className="flex items-center gap-2">
                                                <Checkbox id={id} checked={checked} onCheckedChange={(value) => setProfessional(professional.id, {
                                                    serviceIds: value === true ? [...professional.serviceIds, service.id] : professional.serviceIds.filter((item) => item !== service.id),
                                                })} />
                                                <Label htmlFor={id} className="text-metadata-ui text-foreground">{service.name || 'Serviço sem nome'}</Label>
                                            </span>
                                        );
                                    })}
                                </fieldset>
                            ) : <p className="text-metadata-ui text-muted-foreground">Cadastre os serviços para ligar ao profissional.</p>}
                            <div className="grid gap-3 sm:grid-cols-[auto_auto_minmax(0,1fr)]">
                                <div className="flex flex-col gap-1">
                                    <Label htmlFor={`professional-${professional.id}-phone`} className={labelClass}>WhatsApp</Label>
                                    <Input id={`professional-${professional.id}-phone`} type="tel" inputMode="tel" className="sm:w-44" value={professional.phone} maxLength={25} placeholder="(11) 98888-7777"
                                        onChange={(event) => setProfessional(professional.id, { phone: event.target.value })} />
                                </div>
                                <fieldset className="space-y-1">
                                    <legend className={labelClass}>Idades que atende</legend>
                                    <div className="flex items-center gap-2">
                                        <Label htmlFor={`professional-${professional.id}-age-min`} className="sr-only">Idade mínima</Label>
                                        <Input id={`professional-${professional.id}-age-min`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="De"
                                            value={professional.ageMin ?? ''} onChange={(event) => setProfessional(professional.id, { ageMin: event.target.value === '' ? null : Math.max(0, Math.min(PROFESSIONAL_MAX_AGE, Math.trunc(Number(event.target.value)))) })} />
                                        <span className="text-metadata-ui text-muted-foreground">a</span>
                                        <Label htmlFor={`professional-${professional.id}-age-max`} className="sr-only">Idade máxima</Label>
                                        <Input id={`professional-${professional.id}-age-max`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="Até"
                                            value={professional.ageMax ?? ''} onChange={(event) => setProfessional(professional.id, { ageMax: event.target.value === '' ? null : Math.max(0, Math.min(PROFESSIONAL_MAX_AGE, Math.trunc(Number(event.target.value)))) })} />
                                        <span className="text-metadata-ui text-muted-foreground">anos</span>
                                    </div>
                                    <p className="text-metadata-ui text-muted-foreground">Em branco: sem limite.</p>
                                </fieldset>
                                <fieldset className="space-y-1">
                                    <legend className={labelClass}>Unidades</legend>
                                    {allUnits.length > 0 ? (
                                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                                            {allUnits.map((unit) => {
                                                const id = `professional-${professional.id}-unit-${unit.replace(/[^a-z0-9]+/gi, '-')}`;
                                                return (
                                                    <span key={unit} className="flex items-center gap-2">
                                                        <Checkbox id={id} checked={professional.units.includes(unit)} onCheckedChange={(value) => setProfessional(professional.id, {
                                                            units: value === true ? [...professional.units, unit] : professional.units.filter((item) => item !== unit),
                                                        })} />
                                                        <Label htmlFor={id} className="text-metadata-ui text-foreground">{unit}</Label>
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    ) : <p className="text-metadata-ui text-muted-foreground">Cadastre as unidades em Agente de IA → Base de conhecimento.</p>}
                                    {allUnits.length > 0 && professional.units.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhuma marcada: atende em todas.</p>}
                                </fieldset>
                            </div>
                            <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-4">
                                <div className="flex flex-col gap-1">
                                    <Label htmlFor={`professional-${professional.id}-profession`} className={labelClass}>Profissão</Label>
                                    <Input id={`professional-${professional.id}-profession`} value={professional.profession} maxLength={SCHEDULING_LIMITS.name} placeholder="Psicóloga"
                                        onChange={(event) => setProfessional(professional.id, { profession: event.target.value })} />
                                </div>
                                <div className="flex flex-col gap-1">
                                    <Label htmlFor={`professional-${professional.id}-online`} className={labelClass}>Online a partir de</Label>
                                    <div className="flex items-center gap-2">
                                        <Input id={`professional-${professional.id}-online`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="—"
                                            value={professional.onlineMinAge ?? ''} onChange={(event) => setProfessional(professional.id, { onlineMinAge: ageValue(event.target.value) })} />
                                        <span className="text-metadata-ui text-muted-foreground">anos</span>
                                    </div>
                                    <p className="text-metadata-ui text-muted-foreground">Em branco: não atende online.</p>
                                </div>
                                <fieldset className="space-y-1">
                                    <legend className={labelClass}>Público preferencial</legend>
                                    <div className="flex items-center gap-2">
                                        <Label htmlFor={`professional-${professional.id}-pref-min`} className="sr-only">Idade preferencial mínima</Label>
                                        <Input id={`professional-${professional.id}-pref-min`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="De"
                                            value={professional.preferredAgeMin ?? ''} onChange={(event) => setProfessional(professional.id, { preferredAgeMin: ageValue(event.target.value) })} />
                                        <span className="text-metadata-ui text-muted-foreground">a</span>
                                        <Label htmlFor={`professional-${professional.id}-pref-max`} className="sr-only">Idade preferencial máxima</Label>
                                        <Input id={`professional-${professional.id}-pref-max`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="Até"
                                            value={professional.preferredAgeMax ?? ''} onChange={(event) => setProfessional(professional.id, { preferredAgeMax: ageValue(event.target.value) })} />
                                    </div>
                                    <p className="text-metadata-ui text-muted-foreground">Oferecido primeiro; não exclui os outros.</p>
                                </fieldset>
                                <label className="flex items-start gap-2 ds-type-label font-medium text-foreground">
                                    <Switch checked={professional.acceptsNewPatients} onCheckedChange={(value) => setProfessional(professional.id, { acceptsNewPatients: value })}
                                        aria-label={`${professional.name || 'Profissional'} recebe novos pacientes`} />
                                    <span>Recebe novos pacientes<span className="block text-metadata-ui font-normal text-muted-foreground">Desligado: a agenda continua, mas não é oferecido a quem chega.</span></span>
                                </label>
                                <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-4">
                                    <Label htmlFor={`professional-${professional.id}-notes`} className={labelClass}>Observações para a equipe</Label>
                                    <Textarea id={`professional-${professional.id}-notes`} rows={2} maxLength={PROFESSIONAL_NOTES_MAX} value={professional.notes} placeholder="Ex.: experiência com autismo"
                                        onChange={(event) => setProfessional(professional.id, { notes: event.target.value })} />
                                </div>
                                <details className="rounded-[var(--radius-control)] border border-border sm:col-span-2 lg:col-span-4">
                                    <summary className="cursor-pointer px-3 py-2 ds-type-label font-medium text-foreground">
                                        Horário semanal <span className="font-normal text-muted-foreground">· {professional.hours ? weekSummary(professional.hours) : 'segue o horário da clínica'}</span>
                                    </summary>
                                    <div className="space-y-2 border-t border-border px-3 pb-3">
                                        {professional.hours ? (
                                            <>
                                                <WeekHours hours={professional.hours} label={professional.name || 'Profissional'} onChange={(hours) => setProfessional(professional.id, { hours })} />
                                                <Button type="button" variant="ghost" size="sm" onClick={() => setProfessional(professional.id, { hours: null })}>Voltar ao horário da clínica</Button>
                                            </>
                                        ) : (
                                            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setProfessional(professional.id, { hours: settings.hours.map((day) => [...day]) })}>
                                                <Clock className="h-4 w-4" /> Usar horário próprio
                                            </Button>
                                        )}
                                        {settings.provider === 'clinica_total' && professional.clinicaTotalId ? (
                                            <p className="text-metadata-ui text-muted-foreground">Enquanto o Clínica Total for a agenda oficial, este horário é copiado de lá todo dia.</p>
                                        ) : null}
                                    </div>
                                </details>
                            </div>
                        </li>
                    ))}
                </ul>
                <Button type="button" variant="outline" size="sm" disabled={settings.professionals.length >= SCHEDULING_LIMITS.professionals}
                    onClick={() => update({ professionals: [...settings.professionals, newProfessional(newId('p'), '', settings.services.map((item) => item.id))] })}>
                    <Plus className="h-4 w-4" /> Adicionar profissional
                </Button>
            </Block>

            <Block id="scheduling-restricted-units" icon={Lock} title="Unidades restritas" description="Unidades que o assistente nunca oferece ao público geral, com a regra de quem pode ir.">
                {settings.restrictedUnits.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhuma.</p>}
                <ul className="space-y-2">
                    {settings.restrictedUnits.map((unit, index) => (
                        <li key={index} className="flex flex-wrap items-end gap-2">
                            <div className="w-48 space-y-1">
                                <Label htmlFor={`restricted-${index}`} className={labelClass}>Unidade</Label>
                                <Input id={`restricted-${index}`} value={unit.name} maxLength={SCHEDULING_LIMITS.name} list="scheduling-unit-names"
                                    onChange={(event) => update({ restrictedUnits: settings.restrictedUnits.map((item, position) => (position === index ? { ...item, name: event.target.value } : item)) })} />
                            </div>
                            <div className="min-w-0 flex-1 basis-60 space-y-1">
                                <Label htmlFor={`restricted-${index}-rule`} className={labelClass}>Quem pode ir</Label>
                                <Input id={`restricted-${index}-rule`} value={unit.rule} maxLength={300} placeholder="Só crianças e adolescentes em acolhimento institucional"
                                    onChange={(event) => update({ restrictedUnits: settings.restrictedUnits.map((item, position) => (position === index ? { ...item, rule: event.target.value } : item)) })} />
                            </div>
                            <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${unit.name || 'unidade restrita'}`}
                                onClick={() => update({ restrictedUnits: settings.restrictedUnits.filter((_, position) => position !== index) })}>
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </li>
                    ))}
                </ul>
                <datalist id="scheduling-unit-names">{allUnits.map((unit) => <option key={unit} value={unit} />)}</datalist>
                <Button type="button" variant="outline" size="sm" disabled={settings.restrictedUnits.length >= 10}
                    onClick={() => update({ restrictedUnits: [...settings.restrictedUnits, { name: '', rule: '' }] })}>
                    <Plus className="h-4 w-4" /> Adicionar unidade restrita
                </Button>
            </Block>

            <ProfessionalRecords professionals={saved.professionals} clinicaTotal={saved.provider === 'clinica_total'} />

            <Block id="scheduling-hours" icon={Clock} title="Horários de atendimento" description="Horário da clínica. Os horários livres saem destes intervalos, um atrás do outro, pela duração do serviço. Um profissional com horário próprio segue o dele.">
                <WeekHours hours={settings.hours} onChange={(hours) => update({ hours })} />
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                        <Label htmlFor="scheduling-notice" className={labelClass}>Antecedência mínima (horas)</Label>
                        <Input id="scheduling-notice" type="number" inputMode="numeric" min={0} max={SCHEDULING_LIMITS.maxNoticeHours} value={settings.minNoticeHours}
                            onChange={(event) => update({ minNoticeHours: Math.max(0, Math.min(SCHEDULING_LIMITS.maxNoticeHours, Math.trunc(Number(event.target.value) || 0))) })} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="scheduling-horizon" className={labelClass}>Mostrar horários dos próximos (dias)</Label>
                        <Input id="scheduling-horizon" type="number" inputMode="numeric" min={1} max={SCHEDULING_LIMITS.maxHorizonDays} value={settings.horizonDays}
                            onChange={(event) => update({ horizonDays: Math.max(1, Math.min(SCHEDULING_LIMITS.maxHorizonDays, Math.trunc(Number(event.target.value) || 1))) })} />
                    </div>
                </div>
                <p className="text-metadata-ui text-muted-foreground">Fuso horário: {settings.timeZone.replace('_', ' ')}.</p>
            </Block>

            <Block id="scheduling-agent" icon={CalendarClock} title="Assistente" description="Se o assistente do WhatsApp pode marcar sozinho.">
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <Label htmlFor="scheduling-agent-book" className="ds-type-body font-medium text-foreground">O assistente pode agendar</Label>
                        <p id="scheduling-agent-book-help" className="text-metadata-ui text-muted-foreground">
                            Ele consulta os horários livres, confirma com o contato e marca. Remarcar e cancelar continuam com a equipe. Com a agenda simulada, só em conversas simuladas.
                        </p>
                    </div>
                    <Switch id="scheduling-agent-book" aria-describedby="scheduling-agent-book-help" checked={settings.agentCanBook} onCheckedChange={(checked) => update({ agentCanBook: checked })} />
                </div>
            </Block>

            <Block id="scheduling-reminder" icon={BellRing} title="Lembrete antes do horário" description="Mensagem automática pelo WhatsApp. O contato confirma respondendo CONFIRMO, e a confirmação aparece na conversa.">
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <Label htmlFor="scheduling-reminder-on" className="ds-type-body font-medium text-foreground">Enviar lembrete</Label>
                        <p id="scheduling-reminder-help" className="text-metadata-ui text-muted-foreground">
                            Dentro das 24 horas da última mensagem do contato vai como texto. Fora delas, o WhatsApp só aceita um modelo aprovado pela Meta.
                        </p>
                    </div>
                    <Switch id="scheduling-reminder-on" aria-describedby="scheduling-reminder-help" checked={settings.reminder.enabled} onCheckedChange={(checked) => setReminder({ enabled: checked })} />
                </div>
                {settings.reminder.enabled && (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="space-y-1">
                            <Label htmlFor="scheduling-reminder-hours" className={labelClass}>Quando</Label>
                            <ThemeSelect id="scheduling-reminder-hours" value={String(settings.reminder.hoursBefore)} onChange={(event) => setReminder({ hoursBefore: Number(event.target.value) })} className="h-10 w-full">
                                {REMINDER_HOURS.map((hours) => <option key={hours} value={hours}>{`${hours} horas antes`}</option>)}
                            </ThemeSelect>
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="scheduling-reminder-send-hour" className={labelClass}>Horário do envio</Label>
                            <ThemeSelect id="scheduling-reminder-send-hour" value={String(settings.reminder.sendHour)} onChange={(event) => setReminder({ sendHour: Number(event.target.value) })} className="h-10 w-full">
                                {REMINDER_SEND_HOURS.map((hour) => <option key={hour} value={hour}>{`${hour}h`}</option>)}
                            </ThemeSelect>
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="scheduling-reminder-template" className={labelClass}>Modelo aprovado (opcional)</Label>
                            <Input id="scheduling-reminder-template" value={settings.reminder.templateName || ''} placeholder="lembrete_consulta" aria-describedby="scheduling-reminder-template-help"
                                onChange={(event) => setReminder({ templateName: event.target.value.trim().toLowerCase() || null })} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="scheduling-reminder-language" className={labelClass}>Idioma do modelo</Label>
                            <Input id="scheduling-reminder-language" value={settings.reminder.templateLanguage} placeholder="pt_BR" onChange={(event) => setReminder({ templateLanguage: event.target.value.trim() })} />
                        </div>
                        <p id="scheduling-reminder-template-help" className="text-metadata-ui text-muted-foreground sm:col-span-2 lg:col-span-4">
                            Nome do modelo criado no WhatsApp Manager, com três valores no corpo: serviço, profissional, data e hora. Sem modelo, o lembrete só sai para quem escreveu nas últimas 24 horas.
                        </p>
                    </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                    <Button type="button" variant="outline" size="sm" onClick={runReminders} disabled={running || !saved.reminder.enabled}>
                        {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar lembretes pendentes agora
                    </Button>
                    <span className="text-metadata-ui text-muted-foreground">
                        {saved.reminder.enabled ? 'Com o agendador do servidor ligado, o envio é automático.' : 'Ligue e salve o lembrete para enviar.'}
                    </span>
                </div>
            </Block>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                {issues.length > 0 ? (
                    <ul role="status" className="space-y-1 text-metadata-ui text-muted-foreground">
                        {issues.map((issue) => <li key={issue}>{issue}</li>)}
                    </ul>
                ) : <span />}
                <Button type="button" onClick={save} disabled={saving}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar agenda
                </Button>
            </div>
        </div>
    );
}
