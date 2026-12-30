'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
    BellRing, Building2, CalendarClock, ChevronRight, Clock, Info, Laptop, Loader2, Lock, Mic, Plus, RefreshCw, Save, Search, Send, ShieldCheck, Stethoscope, Trash2, UserRound, Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { BlockReasonsEditor } from '@/components/settings/BlockReasonsEditor';
import { runSchedulingReminders, saveSchedulingSettings } from '@/app/(dashboard)/settings/scheduling-actions';
import { saveProfessionalProfile } from '@/app/(dashboard)/settings/professional-profile-actions';
import { ClinicaTotalConnection } from '@/components/settings/ClinicaTotalConnection';
import { ProfessionalRecordFields, recordFilled, recordSuggestions, useProfessionalProfiles, type RecordSuggestions } from '@/components/settings/ProfessionalRecords';
import { PaymentSettings } from '@/components/settings/PaymentSettings';
import { SessionNotesSettings } from '@/components/settings/SessionNotesSettings';
import { cn } from '@/lib/utils';
import { CARE_FLOW_REMINDER_HOURS } from '@/config/care-flows';
import { EMPTY_PROFESSIONAL_RECORD, unregisteredProfessionalPlans, type ProfessionalProfile, type ProfessionalRecord } from '@/config/professional-profile';
import type { ServiceAgentService, ServiceAgentUnit } from '@/config/service-agent';
import { clinicKnowledgeGaps } from '@/config/clinic-knowledge';
import {
    CLINIC_ROOM_LIMITS, CLINIC_UNIT_LIMITS, CLINIC_UNIT_MODALITIES, HEALTH_PLAN_LIMITS, CLINIC_UNIT_MODALITY_LABELS, DEFAULT_SCHEDULING_SETTINGS, PROFESSIONAL_MAX_AGE, PROFESSIONAL_NOTES_MAX,
    ONLINE_SWITCH_LIMITS, REMINDER_SEND_HOURS, SCHEDULING_DURATIONS, SCHEDULING_LIMITS, SCHEDULING_PROVIDERS, SCHEDULING_PROVIDER_LABELS, SERVICE_DETAILS_MAX, SERVICE_FORMAT_LABELS, SERVICE_LIMITS, SERVICE_PRICE_PERIOD_LABELS, WEEKDAY_LABELS,
    VIDEO_URL_MAX, cleanVideoUrl, newProfessional, reminderTimingLabel, schedulingIssues, type ClinicRoom, type ClinicUnit, type ClinicUnitModality, type HealthPlan, type SchedulingProfessional, type SchedulingServiceItem, type SchedulingSettings as Settings,
} from '@/config/scheduling';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const ageValue = (value: string) => (value === '' ? null : Math.max(0, Math.min(PROFESSIONAL_MAX_AGE, Math.trunc(Number(value)))));
const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Monday first, as people read a week; settings keep Sunday at index 0. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
/** "Seg, Ter, Qui" for the days with hours, or "sem horários". */
const weekSummary = (hours: Settings['hours']) => WEEK_ORDER.filter((day) => hours[day]?.length).map((day) => WEEKDAY_LABELS[day].slice(0, 3)).join(', ') || 'sem horários';

const PROVIDER_HELP: Record<Settings['provider'], string> = {
    crm: 'A agenda do próprio CRM é a oficial. Recepção, assistente e profissionais marcam e acompanham tudo aqui.',
    clinica_total: 'O Clínica Total continua sendo a agenda oficial. Com a chave salva abaixo, o CRM mostra a agenda de lá; marcar e desmarcar continuam no Clínica Total.',
    simulated: 'Horários gerados pelas regras desta tela, para testar o atendimento. Só agenda em conversas simuladas.',
    none: 'Ninguém agenda pelo CRM. O assistente coleta o pedido e passa para a equipe.',
};
/** Official agendas first, then the test one and off. */
const PROVIDER_ORDER: Settings['provider'][] = ['crm', 'clinica_total', 'simulated', 'none'];
const PROVIDER_BADGE: Partial<Record<Settings['provider'], string>> = { clinica_total: 'Só leitura' };

/** Parts of Configurações → Agenda, each on its own page. */
export const SCHEDULING_AREAS = ['official', 'services', 'plans', 'units', 'professionals', 'hours', 'reminder', 'alerts', 'payment', 'audio'] as const;
export type SchedulingArea = typeof SCHEDULING_AREAS[number];
const AREA_LABELS: Record<SchedulingArea, string> = {
    official: 'Agenda oficial', services: 'Serviços', plans: 'Planos de saúde', units: 'Unidades', professionals: 'Profissionais',
    hours: 'Horários', reminder: 'Lembrete', alerts: 'Avisos', payment: 'Pagamento', audio: 'Anotações por áudio',
};
const AREA_ICONS: Record<SchedulingArea, typeof Clock> = {
    official: CalendarClock, services: Stethoscope, plans: ShieldCheck, units: Building2, professionals: UserRound,
    hours: Clock, reminder: BellRing, alerts: Laptop, payment: Wallet, audio: Mic,
};
/** Parts saved with the "Salvar agenda" button; Pagamento and Áudio have their own. */
const AGENDA_AREAS = new Set<SchedulingArea>(['official', 'services', 'plans', 'units', 'professionals', 'hours', 'reminder', 'alerts']);
export const isSchedulingArea = (value: unknown): value is SchedulingArea => typeof value === 'string' && (SCHEDULING_AREAS as readonly string[]).includes(value);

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

/** The hours of one place (online or the professional's office): its own grid, or following the one it falls back to. */
function PlaceWeekHours({ title, hours, followsLabel, followsHours, label, onChange }: {
    title: string; hours: Week | null; followsLabel: string | null; followsHours: Week; label: string; onChange: (next: Week | null) => void;
}) {
    return (
        <div className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
            <p className="ds-type-body font-semibold text-foreground">{title}</p>
            <p className="ds-type-body text-foreground">{hours ? `Horário próprio: ${weekSummary(hours)}.` : followsLabel ? `Segue ${followsLabel}.` : 'Sem horário: não atende neste local.'}</p>
            {hours ? (
                <>
                    <WeekHours hours={hours} label={`${label} ${title}`.trim()} onChange={onChange} />
                    <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>{followsLabel ? `Voltar a seguir ${followsLabel}` : 'Remover o horário (não atender neste local)'}</Button>
                </>
            ) : (
                <Button type="button" variant="outline" size="sm" onClick={() => onChange(followsHours.map((day) => [...day]))}>
                    <Clock className="h-4 w-4" /> {followsLabel ? 'Usar horário próprio' : 'Cadastrar horário'}
                </Button>
            )}
        </div>
    );
}

/** What an older assistant configuration had and the agenda did not: brought in once, saved with the agenda. */
/** One line for the closed "Regras do plano" block. */
function planRulesSummary(plan: HealthPlan): string {
    const rules = [plan.requiresCard && 'carteirinha', plan.requiresPassword && 'senha', plan.requiresToken && 'token', plan.requiresReferral && 'encaminhamento',
        plan.monthlySessionLimit ? `${plan.monthlySessionLimit} sessões/mês` : false, plan.waitingPeriods?.length ? 'carência' : false, plan.paymentDeadlineDays ? `paga em ${plan.paymentDeadlineDays} dias` : false].filter(Boolean);
    return rules.length ? rules.join(', ') : 'nenhuma regra';
}

type Legacy = { services: ServiceAgentService[]; units: ServiceAgentUnit[]; insurance?: string[] };
function withLegacy(settings: Settings, legacy: Legacy | null | undefined): Settings {
    if (!legacy || (!legacy.services.length && !legacy.units.length && !legacy.insurance?.length)) return settings;
    const services = [...settings.services];
    for (const service of legacy.services) {
        if (services.length >= SCHEDULING_LIMITS.services) break;
        services.push({ id: newId('s'), name: service.name, durationMinutes: 50, details: service.details });
    }
    const units = [...settings.units];
    for (const unit of legacy.units) {
        if (units.length >= CLINIC_UNIT_LIMITS.units) break;
        units.push({ name: unit.name, address: unit.address, modality: unit.modality, hours: unit.hours, restricted: false, rule: '' });
    }
    const healthPlans = [...settings.healthPlans];
    for (const name of legacy.insurance ?? []) {
        if (healthPlans.length >= HEALTH_PLAN_LIMITS.plans) break;
        healthPlans.push({ id: newId('pl'), name, coveragePending: true });
    }
    return { ...settings, services, units, healthPlans };
}

/** One plan on one service: covers it or not, and what the insurer pays per session. */
function PlanPriceRow({ id, label, entry, coveragePending = false, onChange }: {
    id: string; label: string; entry: { clinicSessionPrice: number | null } | undefined; coveragePending?: boolean;
    onChange: (next: { clinicSessionPrice: number | null } | null) => void;
}) {
    return (
        <li className="grid gap-2 py-2 sm:grid-cols-[minmax(10rem,1fr)_minmax(14rem,auto)] sm:items-center">
            <label className="flex min-w-0 items-center gap-2 ds-type-body text-foreground">
                <Checkbox checked={Boolean(entry)} onCheckedChange={(value) => onChange(value === true ? { clinicSessionPrice: entry?.clinicSessionPrice ?? null } : null)} aria-label={`${label}: atende por este plano`} />
                <span className="min-w-0 break-words">{label}</span>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-metadata-ui text-muted-foreground">
                <span className="min-w-0 flex-1">Valor que o plano paga à clínica por sessão</span>
                <span aria-hidden="true">R$</span>
                <Input id={id} type="number" min={0} max={SERVICE_LIMITS.price} step="0.01" inputMode="decimal" className="w-28" disabled={!entry}
                    aria-label={`Valor que ${label} paga à clínica por sessão`} placeholder={entry || coveragePending ? 'A confirmar' : 'Não atende'} value={entry?.clinicSessionPrice ?? ''}
                    onChange={(event) => onChange({ clinicSessionPrice: event.target.value === '' ? null : Number(event.target.value) })} />
            </label>
        </li>
    );
}

export function SchedulingSettings({ initial, canManage, legacy = null, initialArea = null, area: controlledArea = null, onAreaChange }: {
    initial: Settings | null; canManage: boolean;
    /** Services and units still saved only in the assistant (before they moved here). */
    legacy?: Legacy | null;
    initialArea?: string | null;
    /**
     * The service layout lists the areas in its own settings menu: it passes
     * the open area here and this component drops its inner menu. The state
     * of every area stays in this component, so one "Salvar agenda" still saves them all.
     */
    area?: string | null;
    onAreaChange?: (area: SchedulingArea) => void;
}) {
    const start = initial ?? DEFAULT_SCHEDULING_SETTINGS;
    const [saved, setSaved] = useState<Settings>(start);
    const [settings, setSettings] = useState<Settings>(() => withLegacy(start, legacy));
    const broughtIn = (legacy?.services.length ?? 0) + (legacy?.units.length ?? 0) + (legacy?.insurance?.length ?? 0);
    const [ownArea, setAreaState] = useState<SchedulingArea>(isSchedulingArea(initialArea) ? initialArea : 'official');
    const controlled = isSchedulingArea(controlledArea);
    const area: SchedulingArea = isSchedulingArea(controlledArea) ? controlledArea : ownArea;
    const [saving, setSaving] = useState(false);
    const [running, setRunning] = useState(false);
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const issues = useMemo(() => schedulingIssues(settings), [settings]);
    const dirty = useMemo(() => JSON.stringify(settings) !== JSON.stringify(saved), [settings, saved]);
    const records = useProfessionalProfiles(saved.professionals, saved.provider === 'clinica_total');
    const existingPlans = useMemo(() => unregisteredProfessionalPlans(records.profiles?.values() ?? [], settings.healthPlans), [records.profiles, settings.healthPlans]);
    const update = (patch: Partial<Settings>) => setSettings((current) => ({ ...current, ...patch }));

    useEffect(() => {
        if (!dirty) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);

    if (!canManage) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-foreground">
                Só administradores podem ver e alterar a agenda.
            </p>
        );
    }

    const setArea = (next: SchedulingArea) => {
        if (controlled) { onAreaChange?.(next); return; }
        setAreaState(next);
        const url = new URL(window.location.href);
        url.searchParams.set('tab', 'scheduling');
        url.searchParams.set('area', next);
        window.history.replaceState(null, '', url.toString());
    };
    const setService = (id: string, patch: Partial<Settings['services'][number]>) =>
        update({ services: settings.services.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
    /** A plan on a service: null takes the plan off the service. */
    const setPlanPrice = (serviceId: string, planId: string, next: { clinicSessionPrice: number | null } | null) => setSettings((current) => ({
        ...current,
        services: current.services.map((item) => {
            if (item.id !== serviceId) return item;
            const others = (item.planPrices ?? []).filter((entry) => entry.planId !== planId);
            if (!next) return { ...item, planPrices: others };
            // Keep the plans in the order of the list.
            const all = [...others, { planId, clinicSessionPrice: next.clinicSessionPrice }];
            return { ...item, planPrices: current.healthPlans.map((plan) => all.find((entry) => entry.planId === plan.id)).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry)) };
        }),
    }));
    const setPlan = (id: string, patch: Partial<HealthPlan>) => setSettings((current) => ({ ...current, healthPlans: current.healthPlans.map((plan) => (plan.id === id ? { ...plan, ...patch } : plan)) }));
    const removePlan = (id: string) => setSettings((current) => ({
        ...current,
        healthPlans: current.healthPlans.filter((plan) => plan.id !== id),
        services: current.services.map((item) => ({ ...item, planPrices: (item.planPrices ?? []).filter((entry) => entry.planId !== id) })),
    }));
    const planEntry = (service: SchedulingServiceItem, planId: string) => (service.planPrices ?? []).find((entry) => entry.planId === planId);
    const removeService = (id: string) => update({
        services: settings.services.filter((item) => item.id !== id),
        professionals: settings.professionals.map((item) => ({ ...item, serviceIds: item.serviceIds.filter((serviceId) => serviceId !== id) })),
    });
    const setRoom = (id: string, patch: Partial<ClinicRoom>) =>
        setSettings((current) => ({ ...current, rooms: current.rooms.map((room) => (room.id === id ? { ...room, ...patch } : room)) }));
    const removeRoom = (id: string) => setSettings((current) => ({
        ...current,
        rooms: current.rooms.filter((room) => room.id !== id),
        professionals: current.professionals.map((item) => ({ ...item, preferredRoomIds: item.preferredRoomIds.filter((roomId) => roomId !== id) })),
    }));
    const setProfessional = (id: string, patch: Partial<SchedulingProfessional>) =>
        setSettings((current) => ({ ...current, professionals: current.professionals.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
    const setUnit = (index: number, patch: Partial<ClinicUnit>) => setSettings((current) => {
        const before = current.units[index];
        const units = current.units.map((item, position) => (position === index ? { ...item, ...patch } : item));
        // A new name follows the unit on every professional who attends there.
        const renamed = patch.name !== undefined && before && before.name !== patch.name;
        const professionals = renamed
            ? current.professionals.map((item) => ({ ...item, units: item.units.map((unit) => (unit === before.name ? patch.name! : unit)) }))
            : current.professionals;
        // The rooms of the unit follow its new name.
        const rooms = renamed ? current.rooms.map((room) => (room.unit === before.name ? { ...room, unit: patch.name! } : room)) : current.rooms;
        return { ...current, units, professionals, rooms };
    });
    const removeUnit = (index: number) => setSettings((current) => {
        const name = current.units[index]?.name;
        return {
            ...current,
            units: current.units.filter((_, position) => position !== index),
            professionals: current.professionals.map((item) => ({ ...item, units: item.units.filter((unit) => unit !== name) })),
            rooms: current.rooms.filter((room) => room.unit !== name),
        };
    });

    const save = async (): Promise<Settings | null> => {
        if (settings.services.some((item) => !item.name.trim()) || settings.professionals.some((item) => !item.name.trim()) || settings.units.some((item) => !item.name.trim()) || settings.healthPlans.some((item) => !item.name.trim())) {
            toast.error('Dê um nome a cada serviço, plano, unidade e profissional, ou remova a linha.');
            return null;
        }
        setSaving(true);
        try {
            const result = await saveSchedulingSettings(settings);
            if (!result.success) { toast.error(result.error); return null; }
            setSettings(result.value);
            setSaved(result.value);
            return result.value;
        } catch {
            toast.error('Não foi possível salvar agora.');
            return null;
        } finally {
            setSaving(false);
        }
    };
    const saveAgenda = async () => { if (await save()) toast.success('Agenda salva.'); };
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

    const unitNames = settings.units.map((unit) => unit.name).filter(Boolean);
    const searched = fold(query.trim());
    const visibleProfessionals = settings.professionals.filter((item) => !searched || fold(`${item.name} ${item.profession}`).includes(searched));
    const opened = settings.professionals.find((item) => item.id === openId) ?? null;
    const reminderOptions = [...new Set([...CARE_FLOW_REMINDER_HOURS, settings.reminder.hoursBefore])];
    // What the assistant still cannot explain: shown on the first part and on the part to fill.
    const gaps = clinicKnowledgeGaps(settings);

    return (
        <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-4', !controlled && 'lg:grid-cols-[13rem_minmax(0,1fr)]')} data-qa-region="scheduling-settings">
            {!controlled && <nav aria-label="Partes da agenda" className="min-w-0 lg:sticky lg:top-2 lg:self-start">
                <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
                    {SCHEDULING_AREAS.map((item) => {
                        const Icon = AREA_ICONS[item];
                        return (
                            <li key={item} className="shrink-0">
                                <button type="button" aria-current={area === item ? 'page' : undefined} onClick={() => setArea(item)}
                                    className={cn('focus-ring flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-left ds-type-body transition-colors',
                                        area === item ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                                    <Icon aria-hidden="true" className={cn('size-4 shrink-0', area === item && 'text-primary')} />{AREA_LABELS[item]}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </nav>}

            <div className="min-w-0 space-y-6">
                {broughtIn > 0 && dirty && (
                    <p role="status" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-info bg-info-subtle p-3 ds-type-body text-foreground">
                        <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                        Serviços, planos e unidades agora ficam só aqui. Trouxemos {broughtIn === 1 ? '1 item' : `${broughtIn} itens`} que estavam no Agente de IA: confira e salve a agenda.
                    </p>
                )}

                {gaps.length > 0 && (area === 'official' || gaps.some((gap) => gap.area === area)) && (
                    <div role="note" aria-label="Falta preencher" className="space-y-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-body text-foreground">
                        <p className="flex items-center gap-2 font-semibold"><Info aria-hidden="true" className="h-4 w-4 shrink-0" /> Falta preencher para o assistente responder bem</p>
                        <ul className="space-y-1.5">
                            {gaps.filter((gap) => area === 'official' || gap.area === area).map((gap) => (
                                <li key={gap.text} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <span>{gap.text}</span>
                                    {gap.area !== area && (
                                        <button type="button" className="focus-ring rounded-[var(--radius-control)] ds-type-label font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setArea(gap.area)}>
                                            Abrir {AREA_LABELS[gap.area]}
                                        </button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                <div hidden={area !== 'official'}>
                    <Block id="scheduling-provider" icon={CalendarClock} title="Agenda oficial" description="Onde os horários são consultados e marcados. No dia da troca do Clínica Total para a agenda do CRM, basta marcar Agenda do CRM e salvar.">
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
                </div>

                <div hidden={area !== 'services'}>
                    <Block id="scheduling-services" icon={Stethoscope} title="Serviços" description="A lista única de serviços: o que pode ser agendado, quanto tempo ocupa e o que o assistente conta sobre ele.">
                        {settings.services.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhum serviço ainda. Exemplo: Avaliação inicial, 50 minutos.</p>}
                        <ul className="space-y-3">
                            {settings.services.map((service, index) => (
                                <li key={service.id} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
                                    <div className="flex flex-wrap items-end gap-2">
                                        <div className="min-w-0 flex-1 basis-48 space-y-1">
                                            <Label htmlFor={`service-${service.id}`} className={labelClass}>{`Serviço ${index + 1}`}</Label>
                                            <Input id={`service-${service.id}`} value={service.name} maxLength={SCHEDULING_LIMITS.name} placeholder="Avaliação inicial" onChange={(event) => setService(service.id, { name: event.target.value })} />
                                        </div>
                                        <div className="w-36 space-y-1">
                                            <Label htmlFor={`service-${service.id}-duration`} className={labelClass}>Duração</Label>
                                            <ThemeSelect id={`service-${service.id}-duration`} value={String(service.durationMinutes)} onChange={(event) => setService(service.id, { durationMinutes: Number(event.target.value) })} className="h-10 w-full">
                                                {[...new Set([...SCHEDULING_DURATIONS, service.durationMinutes])].sort((a, b) => a - b).map((value) => <option key={value} value={value}>{value >= 180 ? `${value} min (turno)` : `${value} min`}</option>)}
                                            </ThemeSelect>
                                        </div>
                                        <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${service.name || `serviço ${index + 1}`}`} onClick={() => removeService(service.id)}>
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                        <div className="space-y-1">
                                            <Label htmlFor={`service-${service.id}-format`} className={labelClass}>Formato</Label>
                                            <ThemeSelect id={`service-${service.id}-format`} className="h-10 w-full" value={service.format ?? 'individual'}
                                                onChange={(event) => setService(service.id, event.target.value === 'group' ? { format: 'group', staffPerSession: service.staffPerSession && service.staffPerSession > 1 ? service.staffPerSession : 2 } : { format: 'individual', capacity: null, sessionHours: null })}>
                                                {(['individual', 'group'] as const).map((value) => <option key={value} value={value}>{SERVICE_FORMAT_LABELS[value]}</option>)}
                                            </ThemeSelect>
                                        </div>
                                        <div className="space-y-1">
                                            <Label htmlFor={`service-${service.id}-price`} className={labelClass}>Valor particular (R$)</Label>
                                            <div className="flex gap-2">
                                                <Input id={`service-${service.id}-price`} type="number" min={0} max={SERVICE_LIMITS.price} step="0.01" inputMode="decimal" className="min-w-0" value={service.price ?? ''}
                                                    onChange={(event) => setService(service.id, { price: event.target.value === '' ? null : Number(event.target.value) })} />
                                                <ThemeSelect aria-label={`Valor de ${service.name || 'serviço'} cobrado`} className="h-10 w-32 shrink-0" value={service.pricePeriod ?? 'session'}
                                                    onChange={(event) => setService(service.id, { pricePeriod: event.target.value === 'month' ? 'month' : 'session' })}>
                                                    {(['session', 'month'] as const).map((value) => <option key={value} value={value}>{SERVICE_PRICE_PERIOD_LABELS[value]}</option>)}
                                                </ThemeSelect>
                                            </div>
                                        </div>
                                        <div className="space-y-1 sm:col-span-2">
                                            <Label htmlFor={`service-${service.id}-requires`} className={labelClass}>Antes, precisa de</Label>
                                            <ThemeSelect id={`service-${service.id}-requires`} className="h-10 w-full" value={service.requiresServiceId ?? ''}
                                                onChange={(event) => setService(service.id, { requiresServiceId: event.target.value || null })}>
                                                <option value="">Nada antes</option>
                                                {settings.services.filter((item) => item.id !== service.id && item.name.trim()).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                            </ThemeSelect>
                                        </div>
                                    </div>
                                    {service.format === 'group' && (
                                        <div className="space-y-2 rounded-[var(--radius-control)] border border-border p-2">
                                            <div className="grid gap-2 sm:grid-cols-2">
                                                <div className="space-y-1">
                                                    <Label htmlFor={`service-${service.id}-capacity`} className={labelClass}>Pacientes por sessão (máximo)</Label>
                                                    <Input id={`service-${service.id}-capacity`} type="number" min={1} max={SERVICE_LIMITS.capacity} inputMode="numeric" value={service.capacity ?? ''}
                                                        onChange={(event) => setService(service.id, { capacity: event.target.value === '' ? null : Math.max(1, Math.min(SERVICE_LIMITS.capacity, Math.trunc(Number(event.target.value)))) })} />
                                                </div>
                                                <div className="space-y-1">
                                                    <Label htmlFor={`service-${service.id}-staff`} className={labelClass}>Profissionais por sessão</Label>
                                                    <Input id={`service-${service.id}-staff`} type="number" min={1} max={SERVICE_LIMITS.staff} inputMode="numeric" value={service.staffPerSession ?? 2}
                                                        onChange={(event) => setService(service.id, { staffPerSession: Math.max(1, Math.min(SERVICE_LIMITS.staff, Math.trunc(Number(event.target.value) || 1))) })} />
                                                </div>
                                            </div>
                                            <details>
                                                <summary className="cursor-pointer ds-type-label font-medium text-foreground">Turnos das sessões <span className="font-normal text-muted-foreground">· {service.sessionHours ? 'próprios' : 'horário da clínica'}</span></summary>
                                                {service.sessionHours ? (
                                                    <>
                                                        <WeekHours hours={service.sessionHours} label={service.name || 'Serviço'} onChange={(sessionHours) => setService(service.id, { sessionHours })} />
                                                        <Button type="button" variant="ghost" size="sm" onClick={() => setService(service.id, { sessionHours: null })}>Voltar ao horário da clínica</Button>
                                                    </>
                                                ) : (
                                                    <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setService(service.id, { sessionHours: settings.hours.map((day) => [...day]) })}>Definir turnos</Button>
                                                )}
                                            </details>
                                            <p className="text-metadata-ui text-muted-foreground">Em grupo, o assistente explica como funciona e passa para a equipe combinar a entrada no grupo.</p>
                                        </div>
                                    )}
                                    <div className="space-y-1 rounded-[var(--radius-control)] border border-border p-2" data-qa-region="service-plan-prices">
                                        <p className={labelClass}>Planos de saúde</p>
                                        {settings.healthPlans.length === 0 ? (
                                            <p className="text-metadata-ui text-muted-foreground">
                                                Só particular. Para atender por plano, cadastre os planos em{' '}
                                                <button type="button" className="focus-ring rounded-[var(--radius-control)] font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setArea('plans')}>Planos de saúde</button>.
                                            </p>
                                        ) : (
                                            <>
                                                <ul className="divide-y divide-border">
                                                    {settings.healthPlans.map((plan) => (
                                                        <PlanPriceRow key={plan.id} id={`service-${service.id}-plan-${plan.id}`} label={plan.name || 'Plano sem nome'} entry={planEntry(service, plan.id)}
                                                            onChange={(next) => setPlanPrice(service.id, plan.id, next)} />
                                                    ))}
                                                </ul>
                                                <p className="text-metadata-ui text-muted-foreground">Marque os planos que cobrem este serviço e cadastre o valor que a clínica recebe por sessão. O botão de coparticipação no cadastro do plano decide se esse mesmo valor será cobrado do paciente via Pix.</p>
                                            </>
                                        )}
                                    </div>
                                    <div className="space-y-1">
                                        <Label htmlFor={`service-${service.id}-details`} className={labelClass}>O que o assistente conta (opcional)</Label>
                                        <Input id={`service-${service.id}-details`} value={service.details ?? ''} maxLength={SERVICE_DETAILS_MAX} placeholder="Para quem é, online ou presencial"
                                            onChange={(event) => setService(service.id, { details: event.target.value })} />
                                    </div>
                                </li>
                            ))}
                        </ul>
                        <Button type="button" variant="outline" size="sm" disabled={settings.services.length >= SCHEDULING_LIMITS.services}
                            onClick={() => update({ services: [...settings.services, { id: newId('s'), name: '', durationMinutes: 50, details: '' }] })}>
                            <Plus className="h-4 w-4" /> Adicionar serviço
                        </Button>
                        <p className="text-metadata-ui text-muted-foreground">O valor só é informado se, em Agente de IA → Diretrizes, ele puder falar de valores.</p>
                    </Block>
                </div>

                <div hidden={area !== 'plans'}>
                    <Block id="scheduling-plans" icon={ShieldCheck} title="Planos de saúde" description="Cadastre o valor por sessão que a clínica efetivamente recebe do convênio. A coparticipação, quando ativada, cobra esse mesmo valor do paciente via Pix.">
                        {existingPlans.length > 0 && (
                            <div className="space-y-2 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3" role="status">
                                <p className="ds-type-body text-foreground">Convênios encontrados nos cadastros dos profissionais: {existingPlans.join(', ')}.</p>
                                <p className="text-metadata-ui text-muted-foreground">Adicione-os à lista central, confira os serviços e valores e salve a agenda. Os dados originais dos profissionais serão mantidos.</p>
                                <Button type="button" variant="outline" size="sm" disabled={settings.healthPlans.length >= HEALTH_PLAN_LIMITS.plans || !existingPlans.some((name) => name.length <= SCHEDULING_LIMITS.name)}
                                    onClick={() => setSettings((current) => ({ ...current, healthPlans: [...current.healthPlans, ...unregisteredProfessionalPlans(records.profiles?.values() ?? [], current.healthPlans).filter((name) => name.length <= SCHEDULING_LIMITS.name).slice(0, HEALTH_PLAN_LIMITS.plans - current.healthPlans.length).map((name) => ({ id: newId('pl'), name, coveragePending: true }))] }))}>
                                    Adicionar convênios existentes
                                </Button>
                                {existingPlans.some((name) => name.length > SCHEDULING_LIMITS.name) && <p className="text-metadata-ui text-muted-foreground">Nomes maiores que o limite da Agenda não serão adicionados automaticamente e permanecem preservados nos cadastros de origem.</p>}
                                {settings.healthPlans.length >= HEALTH_PLAN_LIMITS.plans && <p className="text-metadata-ui text-muted-foreground">A Agenda atingiu o limite de convênios; os nomes restantes continuam preservados nos cadastros de origem.</p>}
                            </div>
                        )}
                        {settings.healthPlans.length === 0 && existingPlans.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhum plano cadastrado na Agenda.</p>}
                        <ul className="space-y-3">
                            {settings.healthPlans.map((plan, index) => {
                                const covered = settings.services.filter((service) => planEntry(service, plan.id)).length;
                                return (
                                    <li key={plan.id} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
                                        <div className="flex flex-wrap items-end gap-2">
                                            <div className="min-w-0 flex-1 basis-48 space-y-1">
                                                <Label htmlFor={`plan-${plan.id}`} className={labelClass}>{`Plano ${index + 1}`}</Label>
                                                <Input id={`plan-${plan.id}`} value={plan.name} maxLength={SCHEDULING_LIMITS.name} placeholder="Nome do plano" onChange={(event) => setPlan(plan.id, { name: event.target.value })} />
                                            </div>
                                            <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${plan.name || `plano ${index + 1}`}`} onClick={() => removePlan(plan.id)}>
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3">
                                            <div className="max-w-2xl space-y-1">
                                                <Label htmlFor={`plan-${plan.id}-copay-pix`} className="ds-type-body font-medium text-foreground">Cobrar do paciente via Pix o valor por sessão do plano</Label>
                                                <p className="text-metadata-ui text-muted-foreground">Quando ativada, cada consulta realizada e ainda não paga acrescenta ao Pix o mesmo valor por sessão cadastrado para o serviço e plano. Desativada, esse valor não é cobrado do paciente.</p>
                                            </div>
                                            <Switch id={`plan-${plan.id}-copay-pix`} checked={plan.copayInPix === true} onCheckedChange={(value) => setPlan(plan.id, { copayInPix: value })} />
                                        </div>
                                        <details>
                                            <summary className="cursor-pointer ds-type-label font-medium text-foreground">
                                                Regras do plano <span className="font-normal text-muted-foreground">· {planRulesSummary(plan)}</span>
                                            </summary>
                                            <div className="space-y-3 pt-2">
                                                {([
                                                    ['requiresCard', 'Pede carteirinha', 'A consulta avisa quando o paciente não tem a carteirinha cadastrada.'],
                                                    ['requiresPassword', 'Pede senha', 'A senha fica no cadastro do paciente.'],
                                                    ['requiresToken', 'Pede token a cada sessão', 'A Recepção registra o token de cada consulta antes de ela ser faturada.'],
                                                    ['requiresReferral', 'Pede encaminhamento médico', 'Precisa do encaminhamento com CID e assinatura conferida, recebido pelo WhatsApp.'],
                                                ] as const).map(([key, title, help]) => (
                                                    <div key={key} className="flex flex-wrap items-center justify-between gap-3">
                                                        <div className="max-w-xl space-y-0.5">
                                                            <Label htmlFor={`plan-${plan.id}-${key}`} className="ds-type-body font-medium text-foreground">{title}</Label>
                                                            <p className="text-metadata-ui text-muted-foreground">{help}</p>
                                                        </div>
                                                        <Switch id={`plan-${plan.id}-${key}`} checked={plan[key] === true} onCheckedChange={(value) => setPlan(plan.id, { [key]: value })} />
                                                    </div>
                                                ))}
                                                <div className="space-y-1">
                                                    <Label htmlFor={`plan-${plan.id}-limit`} className="ds-type-body font-medium text-foreground">Limite de sessões por mês</Label>
                                                    <Input id={`plan-${plan.id}-limit`} type="number" min={1} max={HEALTH_PLAN_LIMITS.monthlySessions} className="w-28" value={plan.monthlySessionLimit ?? ''} placeholder="Sem limite"
                                                        onChange={(event) => { const value = Number(event.target.value); setPlan(plan.id, { monthlySessionLimit: event.target.value && Number.isInteger(value) && value >= 1 ? Math.min(value, HEALTH_PLAN_LIMITS.monthlySessions) : null }); }} />
                                                    <p className="text-metadata-ui text-muted-foreground">Passou do limite, o sistema avisa e a Recepção confirma que a sessão extra é particular.</p>
                                                </div>
                                                <div className="space-y-1">
                                                    <Label htmlFor={`plan-${plan.id}-deadline`} className="ds-type-body font-medium text-foreground">Prazo de pagamento do plano (dias após a sessão)</Label>
                                                    <Input id={`plan-${plan.id}-deadline`} type="number" min={1} max={HEALTH_PLAN_LIMITS.paymentDays} className="w-28" value={plan.paymentDeadlineDays ?? ''} placeholder="Sem prazo"
                                                        onChange={(event) => { const value = Number(event.target.value); setPlan(plan.id, { paymentDeadlineDays: event.target.value && Number.isInteger(value) && value >= 1 ? Math.min(value, HEALTH_PLAN_LIMITS.paymentDays) : undefined }); }} />
                                                    <p className="text-metadata-ui text-muted-foreground">Depois desse prazo, a sessão que o plano ainda não pagou aparece como “em atraso” em Financeiro → Convênios.</p>
                                                </div>
                                                <div className="space-y-1">
                                                    <p className="ds-type-body font-medium text-foreground">Carência por serviço (dias a partir do início do plano)</p>
                                                    {settings.services.length === 0 ? <p className="text-metadata-ui text-muted-foreground">Cadastre os serviços primeiro.</p> : (
                                                        <ul className="space-y-1">
                                                            {settings.services.map((service) => {
                                                                const period = (plan.waitingPeriods ?? []).find((item) => item.serviceId === service.id);
                                                                return (
                                                                    <li key={service.id} className="flex flex-wrap items-center justify-between gap-2">
                                                                        <Label htmlFor={`plan-${plan.id}-wait-${service.id}`} className="ds-type-body text-foreground">{service.name || 'Serviço sem nome'}</Label>
                                                                        <Input id={`plan-${plan.id}-wait-${service.id}`} type="number" min={1} max={HEALTH_PLAN_LIMITS.waitingDays} className="w-28" value={period?.days ?? ''} placeholder="Sem carência"
                                                                            onChange={(event) => {
                                                                                const value = Number(event.target.value);
                                                                                const others = (plan.waitingPeriods ?? []).filter((item) => item.serviceId !== service.id);
                                                                                setPlan(plan.id, { waitingPeriods: event.target.value && Number.isInteger(value) && value >= 1 ? [...others, { serviceId: service.id, days: Math.min(value, HEALTH_PLAN_LIMITS.waitingDays) }] : others });
                                                                            }} />
                                                                    </li>
                                                                );
                                                            })}
                                                        </ul>
                                                    )}
                                                    <p className="text-metadata-ui text-muted-foreground">Em carência, o sistema avisa e a Recepção confirma o atendimento particular.</p>
                                                </div>
                                            </div>
                                        </details>
                                        <details>
                                            <summary className="cursor-pointer ds-type-label font-medium text-foreground">
                                                Serviços e valor pago pelo plano <span className="font-normal text-muted-foreground">· {plan.coveragePending ? 'cobertura a revisar' : covered === 0 ? 'nenhum serviço marcado' : covered === 1 ? '1 serviço' : `${covered} serviços`}</span>
                                            </summary>
                                            {settings.services.length === 0
                                                ? <p className="pt-2 text-metadata-ui text-muted-foreground">Cadastre os serviços primeiro.</p>
                                                : (
                                                    <ul className="divide-y divide-border pt-1">
                                                        {settings.services.map((service) => (
                                                            <PlanPriceRow key={service.id} id={`plan-${plan.id}-service-${service.id}`} label={service.name || 'Serviço sem nome'} entry={planEntry(service, plan.id)} coveragePending={plan.coveragePending}
                                                                onChange={(next) => setPlanPrice(service.id, plan.id, next)} />
                                                        ))}
                                                    </ul>
                                                )}
                                            {plan.coveragePending && <div className="space-y-2 pt-2"><p className="text-metadata-ui text-muted-foreground">A cobertura dos serviços ainda não foi confirmada. Marque os serviços cobertos e revise os valores antes de concluir.</p><Button type="button" variant="outline" size="sm" onClick={() => setPlan(plan.id, { coveragePending: false })}>Concluir revisão das coberturas</Button></div>}
                                        </details>
                                    </li>
                                );
                            })}
                        </ul>
                        <Button type="button" variant="outline" size="sm" disabled={settings.healthPlans.length >= HEALTH_PLAN_LIMITS.plans}
                            onClick={() => update({ healthPlans: [...settings.healthPlans, { id: newId('pl'), name: '', copayInPix: false }] })}>
                            <Plus className="h-4 w-4" /> Adicionar plano
                        </Button>
                        <p className="text-metadata-ui text-muted-foreground">O valor particular de cada serviço fica em Serviços. Com a coparticipação ativada, o Pix do paciente cobra o valor por sessão cadastrado no plano. O controle não confirma pagamentos no banco.</p>
                    </Block>
                </div>

                <div hidden={area !== 'units'}>
                    <Block id="scheduling-units" icon={Building2} title="Unidades" description="Onde a clínica atende. A lista vale para a agenda, os profissionais, o assistente e as Respostas prontas.">
                        {settings.units.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhuma unidade ainda.</p>}
                        <ul className="space-y-3">
                            {settings.units.map((unit, index) => {
                                const attending = settings.professionals.filter((item) => item.units.includes(unit.name)).length;
                                return (
                                    <li key={index} className="space-y-3 rounded-[var(--radius-control)] border border-border bg-card p-3">
                                        <div className="flex flex-wrap items-end gap-2">
                                            <div className="min-w-0 flex-1 basis-48 space-y-1">
                                                <Label htmlFor={`unit-${index}`} className={labelClass}>Nome</Label>
                                                <Input id={`unit-${index}`} value={unit.name} maxLength={SCHEDULING_LIMITS.name} placeholder="Zona Sul" onChange={(event) => setUnit(index, { name: event.target.value })} />
                                            </div>
                                            <div className="w-52 space-y-1">
                                                <Label htmlFor={`unit-${index}-modality`} className={labelClass}>Atendimento</Label>
                                                <ThemeSelect id={`unit-${index}-modality`} value={unit.modality} onChange={(event) => setUnit(index, { modality: event.target.value as ClinicUnitModality })} className="h-10 w-full">
                                                    {CLINIC_UNIT_MODALITIES.map((modality) => <option key={modality} value={modality}>{CLINIC_UNIT_MODALITY_LABELS[modality]}</option>)}
                                                </ThemeSelect>
                                            </div>
                                            <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${unit.name || `unidade ${index + 1}`}`} onClick={() => removeUnit(index)}>
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <div className="space-y-1">
                                                <Label htmlFor={`unit-${index}-address`} className={labelClass}>Endereço</Label>
                                                <Input id={`unit-${index}-address`} value={unit.address} maxLength={CLINIC_UNIT_LIMITS.address} placeholder="Rua, número e bairro" onChange={(event) => setUnit(index, { address: event.target.value })} />
                                            </div>
                                            <div className="space-y-1">
                                                <Label htmlFor={`unit-${index}-hours`} className={labelClass}>Horário</Label>
                                                <Input id={`unit-${index}-hours`} value={unit.hours} maxLength={CLINIC_UNIT_LIMITS.hours} placeholder="Segunda a sexta, 8h às 20h" onChange={(event) => setUnit(index, { hours: event.target.value })} />
                                            </div>
                                        </div>
                                        <label className="flex items-start gap-2 ds-type-body text-foreground">
                                            <Switch checked={unit.restricted} onCheckedChange={(value) => setUnit(index, { restricted: value })} aria-label={`${unit.name || 'Unidade'} é restrita`} />
                                            <span>Restrita<span className="block text-metadata-ui text-muted-foreground">O assistente nunca oferece esta unidade ao público geral.</span></span>
                                        </label>
                                        {unit.restricted && (
                                            <div className="space-y-1">
                                                <Label htmlFor={`unit-${index}-rule`} className={labelClass}>Quem pode ir</Label>
                                                <Input id={`unit-${index}-rule`} value={unit.rule} maxLength={CLINIC_UNIT_LIMITS.rule} placeholder="Só crianças e adolescentes em acolhimento institucional"
                                                    onChange={(event) => setUnit(index, { rule: event.target.value })} />
                                            </div>
                                        )}
                                        <div className="space-y-2 rounded-[var(--radius-control)] border border-border p-2">
                                            <p className="ds-type-label font-medium text-foreground">Salas</p>
                                            {unit.name && settings.rooms.filter((room) => room.unit === unit.name).length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhuma sala. Sem salas, a agenda não limita os atendimentos desta unidade.</p>}
                                            {unit.name && settings.rooms.filter((room) => room.unit === unit.name).map((room) => (
                                                <div key={room.id} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-background p-2">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <Label htmlFor={`room-${room.id}`} className="sr-only">Nome da sala</Label>
                                                        <Input id={`room-${room.id}`} value={room.name} maxLength={CLINIC_ROOM_LIMITS.name} placeholder="Sala 1" className="min-w-0 flex-1 basis-40"
                                                            onChange={(event) => setRoom(room.id, { name: event.target.value })} />
                                                        <label className="flex items-center gap-2 ds-type-label"><Switch checked={room.active} onCheckedChange={(value) => setRoom(room.id, { active: value })} aria-label={`${room.name || 'Sala'} ativa`} />Ativa</label>
                                                        <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${room.name || 'sala'}`} onClick={() => removeRoom(room.id)}><Trash2 className="h-4 w-4" /></Button>
                                                    </div>
                                                    {settings.services.length > 0 && (
                                                        <fieldset className="space-y-1">
                                                            <legend className="text-metadata-ui text-muted-foreground">Serviços desta sala (nenhum marcado: todos)</legend>
                                                            <div className="grid gap-2 sm:grid-cols-2">
                                                                {settings.services.map((service) => (
                                                                    <CheckCard key={service.id} id={`room-${room.id}-${service.id}`} label={service.name || 'Serviço sem nome'}
                                                                        checked={room.serviceIds.includes(service.id)}
                                                                        onChange={(on) => setRoom(room.id, { serviceIds: on ? [...room.serviceIds, service.id] : room.serviceIds.filter((value) => value !== service.id) })} />
                                                                ))}
                                                            </div>
                                                        </fieldset>
                                                    )}
                                                </div>
                                            ))}
                                            <Button type="button" variant="outline" size="sm" disabled={!unit.name || settings.rooms.length >= CLINIC_ROOM_LIMITS.rooms}
                                                onClick={() => update({ rooms: [...settings.rooms, { id: newId('r'), name: '', unit: unit.name, serviceIds: [], active: true }] })}>
                                                <Plus className="h-4 w-4" /> Adicionar sala
                                            </Button>
                                        </div>
                                        <p className="text-metadata-ui text-muted-foreground">{attending === 1 ? '1 profissional atende aqui.' : `${attending} profissionais atendem aqui.`}</p>
                                    </li>
                                );
                            })}
                        </ul>
                        <Button type="button" variant="outline" size="sm" disabled={settings.units.length >= CLINIC_UNIT_LIMITS.units}
                            onClick={() => update({ units: [...settings.units, { name: '', address: '', modality: 'in_person', hours: '', restricted: false, rule: '' }] })}>
                            <Plus className="h-4 w-4" /> Adicionar unidade
                        </Button>
                    </Block>
                </div>

                <div hidden={area !== 'professionals'}>
                    <Block id="scheduling-professionals" icon={UserRound} title="Profissionais" description="Quem atende. Clique em um nome para ver e mudar tudo dele: serviços, unidades, idades, horário e cadastro completo.">
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="relative min-w-0 flex-1 basis-56">
                                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                                <Label htmlFor="professional-search" className="sr-only">Buscar profissional</Label>
                                <Input id="professional-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar pelo nome" className="pl-9" />
                            </div>
                            {saved.provider === 'clinica_total' && (
                                <Button type="button" variant="outline" size="sm" disabled={records.syncing} onClick={() => void records.sync()}>
                                    {records.syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Atualizar do Clínica Total
                                </Button>
                            )}
                            <Button type="button" size="sm" disabled={settings.professionals.length >= SCHEDULING_LIMITS.professionals}
                                onClick={() => {
                                    const id = newId('p');
                                    update({ professionals: [...settings.professionals, newProfessional(id, '', settings.services.map((item) => item.id))] });
                                    setOpenId(id);
                                }}>
                                <Plus className="h-4 w-4" /> Adicionar profissional
                            </Button>
                        </div>
                        {records.error && <p role="alert" className="text-metadata-ui text-destructive">{records.error}</p>}
                        <p className="text-metadata-ui text-muted-foreground" role="status">
                            {settings.professionals.length === 0 ? 'Nenhum profissional ainda.' : `${visibleProfessionals.length} de ${settings.professionals.length} profissionais`}
                        </p>
                        <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-control)] border border-border bg-card">
                            {visibleProfessionals.map((professional) => {
                                const services = settings.services.filter((item) => professional.serviceIds.includes(item.id)).length;
                                const filled = recordFilled(records.profiles?.get(professional.id)?.record);
                                return (
                                    <li key={professional.id}>
                                        <button type="button" onClick={() => setOpenId(professional.id)}
                                            className="focus-ring flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted">
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate ds-type-body font-medium text-foreground">
                                                    {professional.name || 'Sem nome'}{professional.profession ? <span className="font-normal text-muted-foreground"> · {professional.profession}</span> : null}
                                                </span>
                                                <span className="block truncate text-metadata-ui text-muted-foreground">
                                                    {[
                                                        `${services} ${services === 1 ? 'serviço' : 'serviços'}`,
                                                        professional.units.length ? professional.units.join(', ') : 'todas as unidades',
                                                        professional.hours ? weekSummary(professional.hours) : 'horário da clínica',
                                                        `cadastro ${filled} de 6`,
                                                    ].join(' · ')}
                                                </span>
                                            </span>
                                            {!professional.acceptsNewPatients && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-metadata-ui font-semibold text-muted-foreground">Sem novos pacientes</span>}
                                            {professional.attendsInPerson === false && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-metadata-ui font-semibold text-muted-foreground">Só online</span>}
                                            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </Block>
                </div>

                <div hidden={area !== 'hours'}>
                    <Block id="scheduling-hours" icon={Clock} title="Horários de atendimento" description="Horário da clínica. Os horários livres saem destes intervalos, pela duração do serviço. Um profissional com horário próprio segue o dele.">
                        <p className="ds-type-body font-semibold text-foreground">Atendimento na clínica</p>
                        <WeekHours hours={settings.hours} label="Clínica" onChange={(hours) => update({ hours })} />
                        <p className="text-metadata-ui text-muted-foreground">O horário online é de cada profissional: cadastre na ficha dele, aba Horários.</p>
                        <PlaceWeekHours title="Consultório do profissional" hours={settings.placeHours.office} followsLabel="o horário da clínica" followsHours={settings.hours} label="Clínica,"
                            onChange={(hours) => update({ placeHours: { office: hours } })} />
                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-1">
                                <Label htmlFor="scheduling-notice" className={labelClass}>Antecedência mínima: retorno e remarcação (horas)</Label>
                                <Input id="scheduling-notice" type="number" inputMode="numeric" min={0} max={SCHEDULING_LIMITS.maxNoticeHours} value={settings.minNoticeHours}
                                    onChange={(event) => update({ minNoticeHours: Math.max(0, Math.min(SCHEDULING_LIMITS.maxNoticeHours, Math.trunc(Number(event.target.value) || 0))) })} />
                            </div>
                            <div className="space-y-1">
                                <Label htmlFor="scheduling-horizon" className={labelClass}>Mostrar horários dos próximos (dias)</Label>
                                <Input id="scheduling-horizon" type="number" inputMode="numeric" min={1} max={SCHEDULING_LIMITS.maxHorizonDays} value={settings.horizonDays}
                                    onChange={(event) => update({ horizonDays: Math.max(1, Math.min(SCHEDULING_LIMITS.maxHorizonDays, Math.trunc(Number(event.target.value) || 1))) })} />
                            </div>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-3">
                            <div className="space-y-1">
                                <Label htmlFor="scheduling-new-notice" className={labelClass}>Antecedência para paciente novo (horas)</Label>
                                <Input id="scheduling-new-notice" type="number" inputMode="numeric" min={0} max={SCHEDULING_LIMITS.maxNoticeHours} value={settings.newPatientNoticeHours}
                                    onChange={(event) => update({ newPatientNoticeHours: Math.max(0, Math.min(SCHEDULING_LIMITS.maxNoticeHours, Math.trunc(Number(event.target.value) || 0))) })} />
                            </div>
                            <div className="space-y-1">
                                <Label htmlFor="scheduling-offer-size" className={labelClass}>Horários mostrados ao paciente novo</Label>
                                <Input id="scheduling-offer-size" type="number" inputMode="numeric" min={1} max={SCHEDULING_LIMITS.agentSlots} value={settings.offerSize}
                                    onChange={(event) => update({ offerSize: Math.max(1, Math.min(SCHEDULING_LIMITS.agentSlots, Math.trunc(Number(event.target.value) || 1))) })} />
                            </div>
                            <div className="space-y-1">
                                <Label htmlFor="scheduling-rotation-days" className={labelClass}>Rodízio: dias a partir do primeiro horário</Label>
                                <Input id="scheduling-rotation-days" type="number" inputMode="numeric" min={1} max={SCHEDULING_LIMITS.maxRotationDays} value={settings.rotationWindowDays}
                                    onChange={(event) => update({ rotationWindowDays: Math.max(1, Math.min(SCHEDULING_LIMITS.maxRotationDays, Math.trunc(Number(event.target.value) || 1))) })} />
                            </div>
                        </div>
                        <p className="text-metadata-ui text-muted-foreground">
                            O paciente novo vê horários de vários profissionais qualificados, em rodízio: quem recebeu um paciente novo há mais tempo aparece primeiro. A antecedência dele é maior para o profissional se organizar.
                        </p>
                        <p className="text-metadata-ui text-muted-foreground">Fuso horário: {settings.timeZone.replace('_', ' ')}.</p>
                    </Block>
                    <div className="mt-4"><BlockReasonsEditor reasons={settings.blockReasons} disabled={!canManage} onChange={(blockReasons) => update({ blockReasons })} /></div>
                </div>

                <div hidden={area !== 'reminder'}>
                    <Block id="scheduling-reminder" icon={BellRing} title="Lembrete antes do horário" description="Mensagem automática pelo WhatsApp. O contato confirma respondendo CONFIRMO, e a confirmação aparece na agenda. É o fluxo Confirmação de presença.">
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
                            <div className="grid gap-4 sm:grid-cols-2">
                                <div className="space-y-1">
                                    <Label htmlFor="scheduling-reminder-hours" className={labelClass}>Quando</Label>
                                    <ThemeSelect id="scheduling-reminder-hours" value={String(settings.reminder.hoursBefore)} onChange={(event) => setReminder({ hoursBefore: Number(event.target.value) })} className="h-10 w-full">
                                        {reminderOptions.map((hours) => <option key={hours} value={hours}>{reminderTimingLabel(hours)}</option>)}
                                    </ThemeSelect>
                                </div>
                                <div className="space-y-1">
                                    <Label htmlFor="scheduling-reminder-send-hour" className={labelClass}>Horário do envio</Label>
                                    <ThemeSelect id="scheduling-reminder-send-hour" value={String(settings.reminder.sendHour)} onChange={(event) => setReminder({ sendHour: Number(event.target.value) })} className="h-10 w-full">
                                        {REMINDER_SEND_HOURS.map((hour) => <option key={hour} value={hour}>{`às ${hour}h`}</option>)}
                                    </ThemeSelect>
                                </div>
                                <details className="rounded-[var(--radius-control)] border border-border sm:col-span-2">
                                    <summary className="cursor-pointer px-3 py-2 ds-type-label font-medium text-foreground">Modelo aprovado pela Meta (opcional)</summary>
                                    <div className="grid gap-4 border-t border-border p-3 sm:grid-cols-2">
                                        <div className="space-y-1">
                                            <Label htmlFor="scheduling-reminder-template" className={labelClass}>Nome do modelo</Label>
                                            <Input id="scheduling-reminder-template" value={settings.reminder.templateName || ''} placeholder="lembrete_consulta" aria-describedby="scheduling-reminder-template-help"
                                                onChange={(event) => setReminder({ templateName: event.target.value.trim().toLowerCase() || null })} />
                                        </div>
                                        <div className="space-y-1">
                                            <Label htmlFor="scheduling-reminder-language" className={labelClass}>Idioma do modelo</Label>
                                            <Input id="scheduling-reminder-language" value={settings.reminder.templateLanguage} placeholder="pt_BR" onChange={(event) => setReminder({ templateLanguage: event.target.value.trim() })} />
                                        </div>
                                        <p id="scheduling-reminder-template-help" className="text-metadata-ui text-muted-foreground sm:col-span-2">
                                            Nome do modelo criado no WhatsApp Manager, com três valores no corpo: serviço, profissional, data e hora. Sem modelo, o lembrete só sai para quem escreveu nas últimas 24 horas.
                                        </p>
                                        <div className="space-y-1 sm:col-span-2">
                                            <Label htmlFor="scheduling-reminder-online-template" className={labelClass}>Modelo para consulta online</Label>
                                            <Input id="scheduling-reminder-online-template" value={settings.reminder.onlineTemplateName || ''} placeholder="lembrete_consulta_online" aria-describedby="scheduling-reminder-online-help"
                                                onChange={(event) => setReminder({ onlineTemplateName: event.target.value.trim().toLowerCase() || null })} />
                                            <p id="scheduling-reminder-online-help" className="text-metadata-ui text-muted-foreground">
                                                Quatro valores: serviço, profissional, data e hora, link. Sem ele, fora das 24 horas o lembrete sai sem o link.
                                            </p>
                                        </div>
                                    </div>
                                </details>
                            </div>
                        )}
                        <div className="space-y-1">
                            <Label htmlFor="scheduling-offer-template" className={labelClass}>Modelo para oferta de vaga</Label>
                            <Input id="scheduling-offer-template" value={settings.reminder.offerTemplateName || ''} placeholder="vaga_aberta" aria-describedby="scheduling-offer-help"
                                onChange={(event) => setReminder({ offerTemplateName: event.target.value.trim().toLowerCase() || null })} />
                            <p id="scheduling-offer-help" className="text-metadata-ui text-muted-foreground">
                                Usado ao oferecer um horário que abriu (Agenda → Vagas abertas). Dois valores no corpo, dia e hora, e um botão de resposta rápida &quot;Quero este horário&quot;. Mesmo idioma do modelo de lembrete. Sem modelo, a oferta só sai para quem escreveu nas últimas 24 horas.
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            <Button type="button" variant="outline" size="sm" onClick={runReminders} disabled={running || !saved.reminder.enabled}>
                                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar lembretes pendentes agora
                            </Button>
                            <span className="text-metadata-ui text-muted-foreground">
                                {saved.reminder.enabled ? 'O envio é automático todos os dias.' : 'Ligue e salve o lembrete para enviar.'}
                            </span>
                        </div>
                    </Block>
                </div>

                <div hidden={area !== 'alerts'}>
                    <Block id="scheduling-online-switch" icon={Laptop} title="Mudou para online" description="Aviso na tela Hoje quando um paciente que vinha presencial faz sessões seguidas online. A recepção pergunta o motivo e registra.">
                        <OnlineSwitchFields value={settings.onlineSwitch} onChange={(onlineSwitch) => update({ onlineSwitch })} />
                    </Block>
                </div>

                <div hidden={area !== 'payment'}><PaymentSettings canManage={canManage} /></div>
                <div hidden={area !== 'audio'}><SessionNotesSettings canManage={canManage} /></div>

                {AGENDA_AREAS.has(area) && (
                    <div className="sticky bottom-0 z-10 flex flex-col gap-3 rounded-[var(--radius-panel)] border border-border bg-card/95 p-3 shadow-[var(--shadow-card)] backdrop-blur sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 space-y-1">
                            {dirty && <p role="status" className="ds-type-body font-medium text-warning-readable">Alterações não salvas</p>}
                            {issues.length > 0 && (
                                <ul className="space-y-1 text-metadata-ui text-muted-foreground">
                                    {issues.map((issue) => <li key={issue}>{issue}</li>)}
                                </ul>
                            )}
                            {!dirty && !issues.length && <p className="text-metadata-ui text-muted-foreground">Tudo salvo.</p>}
                        </div>
                        <Button type="button" onClick={() => void saveAgenda()} disabled={saving || !dirty}>
                            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar agenda
                        </Button>
                    </div>
                )}
            </div>

            {opened && (
                <ProfessionalPanel
                    key={opened.id}
                    professional={opened}
                    savedProfessional={saved.professionals.find((item) => item.id === opened.id) ?? null}
                    settings={settings}
                    unitNames={unitNames}
                    profile={records.profiles?.get(opened.id) ?? null}
                    suggestions={recordSuggestions(records.profiles?.values())}
                    saving={saving}
                    onChange={(patch) => setProfessional(opened.id, patch)}
                    onRevert={(previous) => setSettings((current) => ({
                        ...current,
                        professionals: previous
                            ? current.professionals.map((item) => (item.id === opened.id ? previous : item))
                            : current.professionals.filter((item) => item.id !== opened.id),
                    }))}
                    onRemove={() => { update({ professionals: settings.professionals.filter((item) => item.id !== opened.id) }); setOpenId(null); toast.info('Profissional removido. Salve a agenda para confirmar.'); }}
                    onSave={async (record) => {
                        const next = await save();
                        if (!next) return false;
                        if (record) {
                            const result = await saveProfessionalProfile(opened.id, record).catch(() => null);
                            if (!result || !result.success) { toast.error(result && !result.success ? result.error : 'Não foi possível salvar o cadastro.'); return false; }
                            records.store(opened.id, result.value);
                        }
                        toast.success(`${opened.name} salvo.`);
                        return true;
                    }}
                    onClose={() => setOpenId(null)}
                />
            )}
        </div>
    );
}

type PanelTab = 'basics' | 'care' | 'hours' | 'record';
const PANEL_TABS: { value: PanelTab; label: string; icon: typeof Clock }[] = [
    { value: 'basics', label: 'Dados', icon: UserRound },
    { value: 'care', label: 'O que atende', icon: Stethoscope },
    { value: 'hours', label: 'Horário', icon: Clock },
    { value: 'record', label: 'Cadastro', icon: Lock },
];
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** A switch with its title and a one-line help, in a bordered row. */
function OptionRow({ title, help, children }: { title: string; help: string; children: ReactNode }) {
    return (
        <label className="flex items-start gap-3 rounded-[var(--radius-control)] border border-border p-3 ds-type-body text-foreground">
            {children}
            <span>{title}<span className="block text-metadata-ui text-muted-foreground">{help}</span></span>
        </label>
    );
}

/** A large checkbox card, easy to tap; highlighted when marked. */
function CheckCard({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
    return (
        <Label htmlFor={id} className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border px-3 py-2 ds-type-body font-normal text-foreground transition-colors',
            checked ? 'border-primary bg-primary/10' : 'border-border hover:bg-surface-raised')}>
            <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
            {label}
        </Label>
    );
}

/** "De __ a __ anos" written as a sentence. */
function AgeRange({ id, title, minLabel, maxLabel, min, max, help, onChange }: {
    id: string; title: string; minLabel: string; maxLabel: string; min: number | null; max: number | null; help: string;
    onChange: (min: number | null, max: number | null) => void;
}) {
    return (
        <div className="rounded-[var(--radius-control)] border border-border p-3">
            <div className="flex flex-wrap items-center gap-2 ds-type-body text-foreground">
                <span>{title}</span>
                <Label htmlFor={`${id}-min`} className="sr-only">{minLabel}</Label>
                <Input id={`${id}-min`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="—"
                    value={min ?? ''} onChange={(event) => onChange(ageValue(event.target.value), max)} />
                <span>a</span>
                <Label htmlFor={`${id}-max`} className="sr-only">{maxLabel}</Label>
                <Input id={`${id}-max`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="—"
                    value={max ?? ''} onChange={(event) => onChange(min, ageValue(event.target.value))} />
                <span>anos</span>
            </div>
            <p className="mt-1 text-metadata-ui text-muted-foreground">{help}</p>
        </div>
    );
}

/** One professional, everything in one panel: who, what, where, for whom, when and the complete record. */
function ProfessionalPanel({ professional, savedProfessional, settings, unitNames, profile, suggestions, saving, onChange, onRevert, onRemove, onSave, onClose }: {
    professional: SchedulingProfessional;
    savedProfessional: SchedulingProfessional | null;
    settings: Settings;
    unitNames: string[];
    profile: ProfessionalProfile | null;
    suggestions: RecordSuggestions;
    saving: boolean;
    onChange: (patch: Partial<SchedulingProfessional>) => void;
    onRevert: (previous: SchedulingProfessional | null) => void;
    onRemove: () => void;
    onSave: (record: ProfessionalRecord | null) => Promise<boolean>;
    onClose: () => void;
}) {
    // How the professional and the record were when the panel opened: Cancelar goes back to them.
    const [snapshot] = useState(professional);
    const [firstRecord] = useState<ProfessionalRecord>(profile?.record ?? EMPTY_PROFESSIONAL_RECORD);
    const [record, setRecord] = useState<ProfessionalRecord>(firstRecord);
    const recordChanged = JSON.stringify(record) !== JSON.stringify(firstRecord);
    const changed = recordChanged || JSON.stringify(professional) !== JSON.stringify(snapshot);
    const id = professional.id;
    const label = professional.name || 'Profissional';

    const close = () => {
        if (changed && !window.confirm('Descartar as mudanças deste profissional?')) return;
        // A professional just added and never saved leaves the list; one already saved goes back to how it was.
        if (!savedProfessional && !snapshot.name) onRevert(null);
        else if (changed) onRevert(snapshot);
        onClose();
    };
    const [tab, setTab] = useState<PanelTab>('basics');
    const save = async () => {
        if (!professional.name.trim()) { setTab('basics'); toast.error('Escreva o nome do profissional.'); return; }
        if (await onSave(recordChanged ? record : null)) onClose();
    };
    const toggle = (list: string[], item: string, on: boolean) => (on ? [...list, item] : list.filter((value) => value !== item));
    const ageRange = (min: number | null, max: number | null, empty: string) => (min === null && max === null ? empty
        : min !== null && max !== null ? `${min} a ${max} anos` : min !== null ? `a partir de ${min} anos` : `até ${max} anos`);
    const summaries: Record<PanelTab, string> = {
        basics: professional.acceptsNewPatients ? 'Recebe novos' : 'Não recebe novos',
        care: [
            plural(professional.serviceIds.filter((item) => settings.services.some((service) => service.id === item)).length, 'serviço', 'serviços'),
            professional.units.length ? plural(professional.units.length, 'unidade', 'unidades') : 'todas as unidades',
        ].join(' · '),
        hours: professional.hours ? weekSummary(professional.hours) : 'Da clínica',
        record: recordFilled(record) ? 'Preenchido' : 'Vazio',
    };

    return (
        <Sheet open onOpenChange={(open) => { if (!open) close(); }}>
            <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-2xl" showCloseButton={false}>
                <div className="px-5 pt-4">
                    <SheetTitle className="ds-type-section-title text-foreground">{professional.name || 'Novo profissional'}</SheetTitle>
                    <SheetDescription className="text-metadata-ui text-muted-foreground">
                        {professional.profession || 'Profissional'} · mude o que precisar nas abas e salve no fim.
                    </SheetDescription>
                </div>
                <Tabs value={tab} onValueChange={(value) => setTab(value as PanelTab)} className="min-h-0 flex-1 gap-0">
                    <div className="border-b border-border px-5 pt-2">
                        <TabsList variant="line" className="grid w-full grid-cols-4 gap-0 border-b-0">
                            {PANEL_TABS.map(({ value, label: tabLabel, icon: Icon }) => (
                                <TabsTrigger key={value} value={value}
                                    className="flex h-auto flex-col items-center gap-0.5 rounded-none border-b-2 border-transparent px-1 py-2 whitespace-normal data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">
                                    <span className="flex items-center gap-1.5"><Icon aria-hidden="true" className="hidden size-4 sm:block" />{tabLabel}</span>
                                    <span className="hidden max-w-full truncate text-metadata-ui font-normal text-muted-foreground sm:block">{summaries[value]}</span>
                                </TabsTrigger>
                            ))}
                        </TabsList>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                        <TabsContent value="basics" className="space-y-4">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="flex flex-col gap-1">
                                    <Label htmlFor={`professional-${id}`} className={labelClass}>Nome</Label>
                                    <Input id={`professional-${id}`} value={professional.name} maxLength={SCHEDULING_LIMITS.name} placeholder="Nome como o contato deve ler" onChange={(event) => onChange({ name: event.target.value })} />
                                </div>
                                <div className="flex flex-col gap-1">
                                    <Label htmlFor={`professional-${id}-profession`} className={labelClass}>Profissão</Label>
                                    <Input id={`professional-${id}-profession`} value={professional.profession} maxLength={SCHEDULING_LIMITS.name} placeholder="Psicóloga" onChange={(event) => onChange({ profession: event.target.value })} />
                                </div>
                                <div className="flex flex-col gap-1 sm:col-span-2">
                                    <Label htmlFor={`professional-${id}-phone`} className={labelClass}>WhatsApp do profissional</Label>
                                    <Input id={`professional-${id}-phone`} type="tel" inputMode="tel" value={professional.phone} maxLength={25} placeholder="(11) 98888-7777" aria-describedby={`professional-${id}-phone-help`}
                                        className="sm:max-w-xs" onChange={(event) => onChange({ phone: event.target.value })} />
                                    <p id={`professional-${id}-phone-help`} className="text-metadata-ui text-muted-foreground">Quando escreve deste número, fala direto com a equipe, sem o assistente.</p>
                                </div>
                            </div>
                            <OptionRow title="Recebe novos pacientes" help="Desligado: a agenda continua, mas não é oferecido a quem está chegando.">
                                <Switch checked={professional.acceptsNewPatients} onCheckedChange={(value) => onChange({ acceptsNewPatients: value })} aria-label={`${label} recebe novos pacientes`} />
                            </OptionRow>
                            <div className="flex flex-col gap-1">
                                <Label htmlFor={`professional-${id}-notes`} className={labelClass}>Observações para a equipe</Label>
                                <Textarea id={`professional-${id}-notes`} rows={3} maxLength={PROFESSIONAL_NOTES_MAX} value={professional.notes} placeholder="Ex.: experiência com autismo"
                                    onChange={(event) => onChange({ notes: event.target.value })} />
                            </div>
                        </TabsContent>

                        <TabsContent value="care" className="space-y-5">
                            <fieldset className="space-y-2">
                                <legend className="ds-type-body font-semibold text-foreground">Quais serviços faz</legend>
                                {settings.services.length > 0 ? (
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {settings.services.map((service) => (
                                            <CheckCard key={service.id} id={`professional-${id}-${service.id}`} label={service.name || 'Serviço sem nome'}
                                                checked={professional.serviceIds.includes(service.id)}
                                                onChange={(on) => onChange({ serviceIds: toggle(professional.serviceIds, service.id, on) })} />
                                        ))}
                                    </div>
                                ) : <p className="text-metadata-ui text-muted-foreground">Cadastre os serviços em Agenda → Serviços.</p>}
                            </fieldset>

                            <fieldset className="space-y-2">
                                <legend className="ds-type-body font-semibold text-foreground">Em quais unidades</legend>
                                {unitNames.length > 0 ? (
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {unitNames.map((unit) => (
                                            <CheckCard key={unit} id={`professional-${id}-unit-${unit.replace(/[^a-z0-9]+/gi, '-')}`} label={unit}
                                                checked={professional.units.includes(unit)}
                                                onChange={(on) => onChange({ units: toggle(professional.units, unit, on) })} />
                                        ))}
                                    </div>
                                ) : <p className="text-metadata-ui text-muted-foreground">Cadastre as unidades em Agenda → Unidades.</p>}
                                {unitNames.length > 0 && professional.units.length === 0 && <p className="text-metadata-ui text-muted-foreground">Nenhuma marcada: atende em todas.</p>}
                            </fieldset>

                            {settings.rooms.some((room) => room.active) && (
                                <fieldset className="space-y-2">
                                    <legend className="ds-type-body font-semibold text-foreground">Sala preferida</legend>
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {settings.rooms.filter((room) => room.active && (!professional.units.length || professional.units.includes(room.unit))).map((room) => (
                                            <CheckCard key={room.id} id={`professional-${id}-room-${room.id}`} label={`${room.unit} · ${room.name}`}
                                                checked={professional.preferredRoomIds.includes(room.id)}
                                                onChange={(on) => onChange({ preferredRoomIds: toggle(professional.preferredRoomIds, room.id, on) })} />
                                        ))}
                                    </div>
                                    <p className="text-metadata-ui text-muted-foreground">A agenda tenta primeiro estas salas; sem nenhuma marcada, usa a primeira livre.</p>
                                </fieldset>
                            )}

                            <fieldset className="space-y-2">
                                <legend className="ds-type-body font-semibold text-foreground">Presencial e online</legend>
                                <OptionRow title="Atende presencial" help="Desligado: só online, nunca oferecido numa unidade.">
                                    <Switch checked={professional.attendsInPerson} onCheckedChange={(value) => onChange({ attendsInPerson: value })} aria-label={`${label} atende presencial`} />
                                </OptionRow>
                                <div className="rounded-[var(--radius-control)] border border-border p-3">
                                    <div className="flex flex-wrap items-center gap-2 ds-type-body text-foreground">
                                        <Label htmlFor={`professional-${id}-online`} className="ds-type-body text-foreground">Atende online a partir de</Label>
                                        <Input id={`professional-${id}-online`} type="number" inputMode="numeric" min={0} max={PROFESSIONAL_MAX_AGE} className="w-20" placeholder="—"
                                            value={professional.onlineMinAge ?? ''} onChange={(event) => onChange({ onlineMinAge: ageValue(event.target.value) })} aria-describedby={`professional-${id}-online-help`} />
                                        <span>anos</span>
                                    </div>
                                    <p id={`professional-${id}-online-help`} className="mt-1 text-metadata-ui text-muted-foreground">Em branco: não atende online.</p>
                                </div>
                                <div className="space-y-1 rounded-[var(--radius-control)] border border-border p-3">
                                    <Label htmlFor={`professional-${id}-video`} className="ds-type-body text-foreground">Link da sala de teleconsulta</Label>
                                    <Input id={`professional-${id}-video`} type="url" inputMode="url" maxLength={VIDEO_URL_MAX} placeholder="https://meet.google.com/..."
                                        value={professional.videoUrl ?? ''} onChange={(event) => onChange({ videoUrl: event.target.value || null })} aria-describedby={`professional-${id}-video-help`} />
                                    <p id={`professional-${id}-video-help`} className="text-metadata-ui text-muted-foreground">
                                        Vai no lembrete das consultas online. A sala é sempre a mesma: ligue a sala de espera do serviço de vídeo.
                                    </p>
                                    {professional.videoUrl && !cleanVideoUrl(professional.videoUrl) && <p role="alert" className="text-metadata-ui text-destructive-readable">Use um endereço que comece com https://, sem espaços. Do contrário o link não é salvo.</p>}
                                </div>
                            </fieldset>

                            <fieldset className="space-y-2">
                                <legend className="ds-type-body font-semibold text-foreground">Idade dos pacientes</legend>
                                <AgeRange id={`professional-${id}-age`} title="Atende de" minLabel="Idade mínima" maxLabel="Idade máxima"
                                    min={professional.ageMin} max={professional.ageMax} help={`Em branco: qualquer idade. Hoje: ${ageRange(professional.ageMin, professional.ageMax, 'qualquer idade')}.`}
                                    onChange={(ageMin, ageMax) => onChange({ ageMin, ageMax })} />
                                <AgeRange id={`professional-${id}-pref`} title="Prefere de" minLabel="Idade preferencial mínima" maxLabel="Idade preferencial máxima"
                                    min={professional.preferredAgeMin} max={professional.preferredAgeMax} help="Quem está nesta faixa recebe este profissional primeiro. Os outros continuam podendo marcar."
                                    onChange={(preferredAgeMin, preferredAgeMax) => onChange({ preferredAgeMin, preferredAgeMax })} />
                            </fieldset>
                        </TabsContent>

                        <TabsContent value="hours" className="space-y-3">
                            <p className="ds-type-body font-semibold text-foreground">Atendimento na clínica</p>
                            <p className="ds-type-body text-foreground">
                                {professional.hours ? `Horário próprio: ${weekSummary(professional.hours)}.` : 'Segue o horário da clínica.'}
                            </p>
                            {professional.hours ? (
                                <>
                                    <WeekHours hours={professional.hours} label={label} onChange={(hours) => onChange({ hours })} />
                                    <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ hours: null })}>Voltar ao horário da clínica</Button>
                                </>
                            ) : (
                                <Button type="button" variant="outline" size="sm" onClick={() => onChange({ hours: settings.hours.map((day) => [...day]) })}>
                                    <Clock className="h-4 w-4" /> Usar horário próprio
                                </Button>
                            )}
                            <PlaceWeekHours title="Atendimento online" hours={professional.placeHours?.online ?? null} followsLabel={null} followsHours={professional.hours ?? settings.hours} label={label}
                                onChange={(hours) => onChange({ placeHours: { online: hours, office: professional.placeHours?.office ?? null } })} />
                            {professional.onlineMinAge === null && (professional.placeHours?.online ?? null) !== null && (
                                <p role="note" className="text-metadata-ui text-warning-readable">Falta a idade mínima online (aba O que atende, bloco Presencial e online): sem ela o assistente não oferece online.</p>
                            )}
                            <PlaceWeekHours title="Consultório do profissional" hours={professional.placeHours?.office ?? null}
                                followsLabel={settings.placeHours.office ? 'o horário do consultório da clínica' : 'o horário da clínica'}
                                followsHours={settings.placeHours.office ?? professional.hours ?? settings.hours} label={label}
                                onChange={(hours) => onChange({ placeHours: { online: professional.placeHours?.online ?? null, office: hours } })} />
                            {settings.provider === 'clinica_total' && professional.clinicaTotalId ? (
                                <p className="text-metadata-ui text-muted-foreground">Enquanto o Clínica Total for a agenda oficial, este horário é copiado de lá todo dia.</p>
                            ) : null}
                        </TabsContent>

                        <TabsContent value="record" className="space-y-3">
                            <p className="flex items-center gap-2 text-metadata-ui text-muted-foreground">
                                <Lock aria-hidden="true" className="size-4" /> Cadastro completo · só administradores veem.
                            </p>
                            <ProfessionalRecordFields professional={professional} profile={profile} record={record} suggestions={suggestions} plans={settings.healthPlans}
                                onPlansChange={(healthPlanIds) => onChange({ healthPlanIds })} onChange={setRecord} />
                        </TabsContent>
                    </div>
                </Tabs>
                <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
                    <Button type="button" variant="ghost" className="text-destructive" onClick={() => { if (window.confirm(`Remover ${label} da agenda?`)) onRemove(); }}>
                        <Trash2 className="h-4 w-4" /> Remover
                    </Button>
                    <span className="flex-1" />
                    <Button type="button" variant="outline" onClick={close}>Cancelar</Button>
                    <Button type="button" onClick={() => void save()} disabled={saving}>
                        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar
                    </Button>
                </div>
            </SheetContent>
        </Sheet>
    );
}

/** Sessions in a row that trigger "Mudou para online" and the reasons the reception picks from. */
function OnlineSwitchFields({ value, onChange }: { value: Settings['onlineSwitch']; onChange: (next: Settings['onlineSwitch']) => void }) {
    const [text, setText] = useState(value.reasons.join('\n'));
    const sessionOptions = Array.from({ length: ONLINE_SWITCH_LIMITS.maxSessions - ONLINE_SWITCH_LIMITS.minSessions + 1 }, (_, index) => ONLINE_SWITCH_LIMITS.minSessions + index);
    return (
        <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
                <Label htmlFor="scheduling-online-switch-sessions" className={labelClass}>Avisar quando</Label>
                <ThemeSelect id="scheduling-online-switch-sessions" value={String(value.sessions)} onChange={(event) => onChange({ ...value, sessions: Number(event.target.value) })} className="h-10 w-full">
                    <option value="0">Desligado</option>
                    {sessionOptions.map((count) => <option key={count} value={count}>{`${count} sessões seguidas online`}</option>)}
                </ThemeSelect>
                <p className="text-metadata-ui text-muted-foreground">Conta sessões feitas e já marcadas. Só vale para horários com presencial ou online informado.</p>
            </div>
            <div className="space-y-1.5">
                <Label htmlFor="scheduling-online-switch-reasons" className={labelClass}>Motivos (um por linha)</Label>
                <Textarea id="scheduling-online-switch-reasons" rows={6} value={text}
                    onChange={(event) => {
                        setText(event.target.value);
                        const reasons = event.target.value.split('\n').map((line) => line.trim().slice(0, ONLINE_SWITCH_LIMITS.reason)).filter(Boolean).slice(0, ONLINE_SWITCH_LIMITS.reasons);
                        onChange({ ...value, reasons });
                    }} />
            </div>
        </div>
    );
}
