'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import Link from 'next/link';
import { BadgeCheck, Bot, Building2, CalendarClock, CalendarDays, CalendarX2, Check, CheckCircle2, ChevronLeft, ChevronRight, Columns3, FlaskConical, Info, Repeat, Search, UserRound, UserX, Video, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { PageHeader } from '@/components/layout/PageHeader';
import { endWeeklySeries, markAppointmentAttendance, markAppointmentPaid, removeWaitlistEntry, type AgendaWeek } from '@/app/(dashboard)/agenda/actions';
import { firstFitPerEntry, type WaitlistEntry } from '@/config/waitlist';
import { SchedulingSheet } from '@/components/inbox/SchedulingSheet';
import {
    AGENDA_WEEKDAY_SHORT, NO_AGENDA_FILTERS, agendaColumns, agendaDays, agendaItems, agendaServices, agendaUnits, agendaWeekLabel, agendaWeekStart, freeKindOf, freeWindows,
    matchesAgendaFilters, matchesAgendaShow, professionalKeyOf, shiftAgendaWeek, visibleAgendaDays,
    type AgendaDay, type AgendaFilters, type AgendaItem, type AgendaShow, type FreeWindow,
} from '@/config/agenda';
import {
    APPOINTMENT_ATTENDANCE_LABELS, APPOINTMENT_MODALITY_LABELS, DEFAULT_SCHEDULING_SETTINGS, SLOT_KIND_HELP, SLOT_KIND_LABELS, canMarkAttendance, formatSlotHour, formatSlotTime, seriesHolesIn,
    type AppointmentAttendance, type SchedulingSettings, type SlotKind, type WeeklySeries,
} from '@/config/scheduling';
import type { AgendaAppointment } from '@/config/agenda';

/** One colour per professional, from the person palette (same hue in both themes). */
const PROFESSIONAL_TONES = [
    { border: 'border-l-person-1', dot: 'bg-person-1' },
    { border: 'border-l-person-2', dot: 'bg-person-2' },
    { border: 'border-l-person-3', dot: 'bg-person-3' },
    { border: 'border-l-person-4', dot: 'bg-person-4' },
    { border: 'border-l-person-5', dot: 'bg-person-5' },
] as const;

const agendaHref = (weekStart: string) => `/agenda?semana=${weekStart}`;

export function AgendaView({ week }: { week: AgendaWeek }) {
    const settings: SchedulingSettings = useMemo(() => ({ ...DEFAULT_SCHEDULING_SETTINGS, ...week.settings }), [week.settings]);
    const now = useMemo(() => Date.parse(week.serverNow), [week.serverNow]);
    const appointments = useMemo(() => week.appointments ?? [], [week.appointments]);
    const days = useMemo(() => agendaDays(week.weekStart, settings, now), [week.weekStart, settings, now]);
    const shown = useMemo(() => visibleAgendaDays(days, appointments), [days, appointments]);
    // Day: one column per professional, to see side by side who is free. Week: one column per day.
    const [view, setView] = useState<'day' | 'week'>('day');
    const [pickedDay, setPickedDay] = useState<string | null>(null);
    const [filters, setFilters] = useState<AgendaFilters>(NO_AGENDA_FILTERS);
    const [show, setShow] = useState<AgendaShow>('all');
    const router = useRouter();
    // Appointment being moved to another time, through the booking sheet of its lead.
    const [moving, setMoving] = useState<AgendaAppointment | null>(null);

    // Professionals from the settings, plus any name found only on older records.
    const professionals = useMemo(() => {
        const list = settings.professionals.map((professional) => ({
            key: professional.id, name: professional.name,
            about: [professional.profession, professional.acceptsNewPatients === false ? 'não recebe novos pacientes' : '', professional.attendsInPerson === false ? 'só online' : '', professional.notes].filter(Boolean).join(' · '),
        }));
        for (const item of appointments) {
            const key = professionalKeyOf(item, settings);
            if (!list.some((entry) => entry.key === key)) list.push({ key, name: item.professionalName, about: '' });
        }
        return list;
    }, [settings, appointments]);
    const toneOf = (key: string) => PROFESSIONAL_TONES[Math.max(0, professionals.findIndex((item) => item.key === key)) % PROFESSIONAL_TONES.length];
    const units = useMemo(() => agendaUnits(settings, appointments), [settings, appointments]);
    const services = useMemo(() => agendaServices(settings, appointments), [settings, appointments]);
    const series = useMemo(() => week.series ?? [], [week.series]);
    const external = week.source === 'clinica_total';
    const filtered = filters.professional !== null || filters.unit !== null || filters.service !== null;

    // Everything of each day that passes the filters, before the "Mostrar" choice (so the counts stay visible).
    const byDay = useMemo(() => new Map(shown.map((day) => [day.date, agendaItems(settings, day, appointments, { now, showFree: true, free: week.free })
        .filter((item) => matchesAgendaFilters(item, settings, filters))])), [shown, settings, appointments, now, week.free, filters]);
    const kindOf = (item: Extract<AgendaItem, { kind: 'free' }>): SlotKind | undefined => freeKindOf(item, series, settings.timeZone, external);
    const activeDay = shown.find((day) => day.date === pickedDay) ?? shown.find((day) => day.isToday) ?? shown[0] ?? null;
    const scope = view === 'day' ? (activeDay ? byDay.get(activeDay.date) ?? [] : []) : [...byDay.values()].flat();
    const counts = {
        booked: scope.filter((item) => item.kind === 'appointment').length,
        single_date: scope.filter((item) => item.kind === 'free' && kindOf(item) === 'single_date').length,
        every_week: scope.filter((item) => item.kind === 'free' && kindOf(item) === 'every_week').length,
    };
    const itemsOf = (day: AgendaDay) => (byDay.get(day.date) ?? []).filter((item) => matchesAgendaShow(item, show, kindOf));
    const entry = (item: AgendaItem, hideProfessional = false) => (
        <AgendaEntry item={item} timeZone={settings.timeZone} tone={toneOf(item.professionalKey).border} now={now} series={series} fromClinicaTotal={external}
            freeKind={item.kind === 'free' ? kindOf(item) : undefined} hideProfessional={hideProfessional} onChanged={() => router.refresh()} onReschedule={setMoving} />
    );
    const itemKey = (item: AgendaItem) => item.kind === 'appointment' ? item.appointment.id : `${item.window.professionalId}-${item.start}`;

    const thisWeek = agendaWeekStart(now, settings.timeZone);
    const label = agendaWeekLabel(days);
    const booked = appointments.filter((item) => item.status === 'confirmed').length;

    const navigation = (
        <nav aria-label="Semanas" className="flex items-center gap-1">
            <Button asChild variant="outline" size="icon-sm"><Link href={agendaHref(shiftAgendaWeek(week.weekStart, -1))} aria-label="Semana anterior"><ChevronLeft className="h-4 w-4" /></Link></Button>
            <Button asChild variant={week.weekStart === thisWeek ? 'default' : 'outline'} size="sm"><Link href={agendaHref(thisWeek)} aria-current={week.weekStart === thisWeek ? 'page' : undefined}>Esta semana</Link></Button>
            <Button asChild variant="outline" size="icon-sm"><Link href={agendaHref(shiftAgendaWeek(week.weekStart, 1))} aria-label="Próxima semana"><ChevronRight className="h-4 w-4" /></Link></Button>
        </nav>
    );

    if (settings.provider === 'none') {
        return (
            <>
                <PageHeader title="Agenda" description="Horários da clínica por semana e por profissional." />
                <section className="flex flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
                    <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><CalendarDays aria-hidden="true" className="h-6 w-6" /></span>
                    <h2 className="ds-type-section-title font-semibold text-foreground">A agenda ainda não está ligada</h2>
                    <p className="max-w-xl ds-type-body text-muted-foreground">Cadastre serviços, profissionais e horários de atendimento para ver a semana aqui e oferecer horários nas conversas.</p>
                    <Button asChild><Link href="/settings?tab=scheduling">Configurar a agenda</Link></Button>
                </section>
            </>
        );
    }

    return (
        <>
            <PageHeader title="Agenda" description={`${label} · ${booked === 1 ? '1 horário marcado' : `${booked} horários marcados`}`}>
                <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="outline" size="sm"><Link href="/minha-agenda"><UserRound className="h-4 w-4" /> Dia do profissional</Link></Button>
                    {navigation}
                </div>
            </PageHeader>

            {settings.provider === 'clinica_total' && (
                <p role="note" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border bg-card px-3 py-2 ds-type-label text-muted-foreground">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    {week.source === 'clinica_total'
                        ? <span>Agenda lida do Clínica Total, a agenda oficial. Para marcar, desmarcar ou registrar presença, use o Clínica Total; aqui atualiza ao abrir a página.</span>
                        : <span>A agenda oficial é o Clínica Total, que ainda não está conectado. Marque os horários lá; aqui aparecem os marcados pelo CRM. <Link href="/settings?tab=scheduling" className="font-medium underline underline-offset-4">Conectar em Configurações</Link></span>}
                </p>
            )}
            {settings.provider === 'simulated' && (
                <p role="note" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle px-3 py-2 ds-type-label text-foreground">
                    <FlaskConical aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning-readable" />
                    <span>Agenda simulada: os horários ficam guardados no CRM até a agenda oficial da clínica ser conectada. <Link href="/settings?tab=scheduling" className="font-medium underline underline-offset-4">Ver configuração</Link></span>
                </p>
            )}

            <section aria-label="Filtros da agenda" data-qa-region="agenda-filters" className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-3 shadow-[var(--shadow-card)]">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                    <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(14rem,1.4fr)_minmax(10rem,1fr)_minmax(10rem,1fr)]">
                        <ProfessionalPicker options={professionals} value={filters.professional} dotOf={(key) => toneOf(key).dot}
                            onChange={(professional) => setFilters((current) => ({ ...current, professional }))} />
                        {units.length > 0 && (
                            <FilterField id="agenda-unit" label="Unidade">
                                <ThemeSelect id="agenda-unit" value={filters.unit ?? ''} onChange={(event) => setFilters((current) => ({ ...current, unit: event.target.value || null }))}>
                                    <option value="">Todas as unidades</option>
                                    {units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                                </ThemeSelect>
                            </FilterField>
                        )}
                        {services.length > 0 && (
                            <FilterField id="agenda-service" label="Serviço">
                                <ThemeSelect id="agenda-service" value={filters.service ?? ''} onChange={(event) => setFilters((current) => ({ ...current, service: event.target.value || null }))}>
                                    <option value="">Todos os serviços</option>
                                    {services.map((service) => <option key={service} value={service}>{service}</option>)}
                                </ThemeSelect>
                            </FilterField>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {filtered && (
                            <Button type="button" variant="ghost" size="sm" onClick={() => setFilters(NO_AGENDA_FILTERS)}><X className="h-4 w-4" /> Limpar filtros</Button>
                        )}
                        <div role="group" aria-label="Ver por" className="flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border bg-muted p-0.5">
                            {([['day', 'Dia', Columns3], ['week', 'Semana', CalendarDays]] as const).map(([value, text, Icon]) => (
                                <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}
                                    className={`focus-ring inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3 py-1.5 ds-type-label font-semibold transition-colors ${view === value ? 'bg-background text-foreground shadow-control-ui' : 'text-muted-foreground hover:text-foreground'}`}>
                                    <Icon aria-hidden="true" className="h-4 w-4" /> {text}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
                <div role="group" aria-label="Mostrar" className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 ds-type-label font-medium text-muted-foreground">Mostrar:</span>
                    <ShowChip active={show === 'all'} onClick={() => setShow('all')}>Tudo</ShowChip>
                    <ShowChip active={show === 'booked'} onClick={() => setShow('booked')}>Marcados <Count value={counts.booked} /></ShowChip>
                    <ShowChip active={show === 'single_date'} onClick={() => setShow('single_date')} title={SLOT_KIND_HELP.single_date}
                        tone="border-warning bg-warning-subtle text-foreground">
                        <span aria-hidden="true" className="size-2.5 rounded-full bg-warning" /> {SLOT_KIND_LABELS.single_date} <Count value={counts.single_date} />
                    </ShowChip>
                    <ShowChip active={show === 'every_week'} onClick={() => setShow('every_week')} title={SLOT_KIND_HELP.every_week}
                        tone="border-success bg-success-subtle text-foreground">
                        <span aria-hidden="true" className="size-2.5 rounded-full bg-success" /> {SLOT_KIND_LABELS.every_week} <Count value={counts.every_week} />
                    </ShowChip>
                </div>
            </section>

            {week.appointments === null && (
                <p role="status" className="rounded-[var(--radius-control)] border border-destructive bg-destructive-subtle px-3 py-2 ds-type-label text-destructive-readable">
                    A agenda não respondeu agora. Os horários marcados podem estar incompletos; tente de novo em instantes.
                </p>
            )}

            {view === 'day' ? (
                <>
                    <nav aria-label="Dias da semana" className="-mx-1 flex gap-1 overflow-x-auto px-1 py-1">
                        {shown.map((day) => {
                            const on = day.date === activeDay?.date;
                            return (
                                <button key={day.date} type="button" aria-pressed={on} onClick={() => setPickedDay(day.date)}
                                    className={`focus-ring flex shrink-0 items-baseline gap-1.5 rounded-[var(--radius-control)] border px-3 py-1.5 transition-colors ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted'}`}>
                                    <span className="ds-type-label font-semibold uppercase">{AGENDA_WEEKDAY_SHORT[day.weekday]}</span>
                                    <span className="ds-type-body font-semibold">{Number(day.date.slice(8))}</span>
                                    {day.isToday && <span className={`ds-type-label ${on ? '' : 'text-primary'}`}>hoje</span>}
                                </button>
                            );
                        })}
                    </nav>
                    {activeDay && (() => {
                        const columns = agendaColumns(itemsOf(activeDay), professionals);
                        return (
                            <div data-qa-region="agenda-day" aria-label={`Profissionais em ${AGENDA_WEEKDAY_SHORT[activeDay.weekday]} ${Number(activeDay.date.slice(8))}`}
                                className="flex flex-col gap-3 md:flex-row md:items-start md:overflow-x-auto md:pb-2">
                                {columns.map((column) => {
                                    const about = professionals.find((item) => item.key === column.key)?.about;
                                    const booked = column.items.filter((item) => item.kind === 'appointment').length;
                                    const free = column.items.length - booked;
                                    return (
                                        <section key={column.key} aria-labelledby={`agenda-col-${column.key}`}
                                            className="flex min-w-0 flex-col rounded-[var(--radius-panel)] border border-border bg-muted/40 p-2 md:w-64 md:shrink-0">
                                            <header className="px-1.5 pb-2 pt-1">
                                                <h2 id={`agenda-col-${column.key}`} className="flex items-center gap-2 ds-type-body font-semibold text-foreground">
                                                    <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${toneOf(column.key).dot}`} />
                                                    <span className="truncate" title={column.name}>{column.name}</span>
                                                </h2>
                                                <p className="ds-type-label text-muted-foreground">
                                                    {[booked ? `${booked} ${booked === 1 ? 'marcado' : 'marcados'}` : '', free ? `${free} ${free === 1 ? 'vaga' : 'vagas'}` : ''].filter(Boolean).join(' · ')}
                                                    {about ? <span className="block truncate" title={about}>{about}</span> : null}
                                                </p>
                                            </header>
                                            <ol className="space-y-2">
                                                {column.items.map((item) => <li key={itemKey(item)}>{entry(item, true)}</li>)}
                                            </ol>
                                        </section>
                                    );
                                })}
                                {columns.length === 0 && <EmptyAgenda filtered={filtered || show !== 'all'} closed={!activeDay.open} onClear={() => { setFilters(NO_AGENDA_FILTERS); setShow('all'); }} />}
                            </div>
                        );
                    })()}
                </>
            ) : (
                <div data-qa-region="agenda-week" className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:auto-cols-fr xl:items-stretch xl:grid-flow-col xl:grid-cols-none">
                    {shown.map((day) => {
                        const items = itemsOf(day);
                        const dayNumber = Number(day.date.slice(8));
                        return (
                            <section key={day.date} aria-labelledby={`agenda-day-${day.date}`}
                                className={`flex min-w-0 flex-col rounded-[var(--radius-panel)] border p-2 ${day.isToday ? 'border-primary/50 bg-primary/5' : 'border-border bg-muted/40'}`}>
                                <h2 id={`agenda-day-${day.date}`} className="flex items-baseline gap-2 px-1.5 pb-2 pt-1">
                                    <span className="ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">{AGENDA_WEEKDAY_SHORT[day.weekday]}</span>
                                    <span className="ds-type-section-title font-semibold text-foreground">{dayNumber}</span>
                                    {day.isToday && <span className="rounded-full bg-primary px-2 py-0.5 ds-type-label font-semibold text-primary-foreground">hoje</span>}
                                </h2>
                                <ol className="space-y-2">
                                    {items.map((item) => <li key={itemKey(item)}>{entry(item)}</li>)}
                                    {items.length === 0 && (
                                        <li className="px-2 py-6 text-center ds-type-label text-muted-foreground">{!day.open ? 'Fechado.' : filtered || show !== 'all' ? 'Nada com esses filtros.' : 'Nada marcado.'}</li>
                                    )}
                                </ol>
                            </section>
                        );
                    })}
                </div>
            )}
            {shown.length === 0 && (
                <p className="flex items-center justify-center gap-2 rounded-[var(--radius-panel)] border border-dashed border-border p-8 ds-type-body text-muted-foreground">
                    <CalendarX2 aria-hidden="true" className="h-5 w-5" /> Nenhum dia de atendimento nesta semana.
                </p>
            )}
            {moving?.leadId && (
                <SchedulingSheet
                    open
                    onOpenChange={(open) => { if (!open) setMoving(null); }}
                    target={{ leadId: moving.leadId }}
                    contactName={moving.leadName || 'Contato'}
                    rescheduleId={moving.id}
                    onChanged={() => router.refresh()}
                />
            )}
            <WaitlistPanel week={week} settings={settings} days={days} appointments={appointments} now={now} onChanged={() => router.refresh()} />
        </>
    );
}

function FilterField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={id} className="ds-type-label font-medium text-muted-foreground">{label}</label>
            {children}
        </div>
    );
}

function Count({ value }: { value: number }) {
    return <span className="rounded-full bg-background/80 px-1.5 ds-type-label font-semibold tabular-nums text-foreground">{value}</span>;
}

function ShowChip({ active, onClick, title, tone, children }: { active: boolean; onClick: () => void; title?: string; tone?: string; children: ReactNode }) {
    return (
        <button type="button" aria-pressed={active} title={title} onClick={onClick}
            className={`focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 ds-type-label font-semibold transition-colors ${active
                ? 'border-primary bg-primary text-primary-foreground'
                : tone ?? 'border-border bg-card text-foreground hover:bg-muted'}`}>
            {children}
        </button>
    );
}

function EmptyAgenda({ filtered, closed, onClear }: { filtered: boolean; closed: boolean; onClear: () => void }) {
    return (
        <div className="flex w-full flex-col items-center gap-2 rounded-[var(--radius-panel)] border border-dashed border-border p-8 text-center ds-type-body text-muted-foreground">
            <CalendarX2 aria-hidden="true" className="h-5 w-5" />
            {filtered ? 'Nada neste dia com esses filtros.' : closed ? 'Fechado neste dia.' : 'Nada marcado neste dia.'}
            {filtered && <Button type="button" variant="outline" size="sm" onClick={onClear}>Limpar filtros</Button>}
        </div>
    );
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "Profissional" field: type part of the name and pick one, or leave empty for everyone. */
function ProfessionalPicker({ options, value, onChange, dotOf }: {
    options: { key: string; name: string; about: string }[]; value: string | null; onChange: (key: string | null) => void; dotOf: (key: string) => string;
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    const selected = options.find((item) => item.key === value) ?? null;
    const matches = useMemo(() => options.filter((item) => plain(item.name).includes(plain(query.trim()))), [options, query]);
    // The first row ("Todos") is index 0; professionals follow.
    const rows: ({ key: null; name: string; about: string } | (typeof options)[number])[] = [{ key: null, name: 'Todos os profissionais', about: '' }, ...matches];
    const choose = (key: string | null) => { onChange(key); setOpen(false); setQuery(''); };
    return (
        <div className="relative flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-input`} className="ds-type-label font-medium text-muted-foreground">Profissional</label>
            <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <ThemeInput id={`${id}-input`} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off"
                    aria-activedescendant={open && rows[active] ? `${id}-opt-${active}` : undefined}
                    className="pl-8 pr-8" placeholder={selected ? selected.name : 'Todos os profissionais'}
                    value={open ? query : selected?.name ?? ''}
                    onFocus={() => { setOpen(true); setQuery(''); setActive(0); }}
                    onBlur={() => setOpen(false)}
                    onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(event.target.value.trim() ? 1 : 0); }}
                    onKeyDown={(event) => {
                        if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((current) => Math.min(rows.length - 1, current + 1)); }
                        else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((current) => Math.max(0, current - 1)); }
                        else if (event.key === 'Enter' && open) { event.preventDefault(); const row = rows[active]; if (row) choose(row.key); }
                        else if (event.key === 'Escape') { setOpen(false); setQuery(''); }
                    }} />
                {selected && !open && (
                    <button type="button" aria-label="Mostrar todos os profissionais" onClick={() => choose(null)}
                        className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[var(--radius-control)] p-1 text-muted-foreground hover:text-foreground">
                        <X aria-hidden="true" className="h-4 w-4" />
                    </button>
                )}
            </div>
            {open && (
                <ul id={`${id}-list`} role="listbox" aria-label="Profissionais"
                    className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-[var(--radius-control)] border border-border bg-popover p-1 text-popover-foreground shadow-[var(--shadow-card)]">
                    {rows.map((row, index) => (
                        <li key={row.key ?? 'all'} id={`${id}-opt-${index}`} role="option" aria-selected={row.key === value}
                            onMouseDown={(event) => { event.preventDefault(); choose(row.key); }} onMouseEnter={() => setActive(index)}
                            className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 ds-type-body ${index === active ? 'bg-muted' : ''} ${row.key === value ? 'font-semibold' : ''}`}>
                            <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${row.key ? dotOf(row.key) : 'bg-border'}`} />
                            <span className="min-w-0 flex-1 truncate">{row.name}</span>
                            {row.about && <span className="hidden truncate ds-type-label text-muted-foreground sm:inline">{row.about}</span>}
                        </li>
                    ))}
                    {matches.length === 0 && <li className="px-2 py-1.5 ds-type-label text-muted-foreground">Nenhum profissional com esse nome.</li>}
                </ul>
            )}
        </div>
    );
}

/** Who waits for an earlier time and the first free time of this week that fits each one. */
function WaitlistPanel({ week, settings, days, appointments, now, onChanged }: {
    week: AgendaWeek; settings: SchedulingSettings; days: AgendaDay[]; appointments: AgendaAppointment[]; now: number; onChanged: () => void;
}) {
    const [booking, setBooking] = useState<WaitlistEntry | null>(null);
    const [removing, setRemoving] = useState<string | null>(null);
    const entries = week.waitlist;
    const fits = useMemo(() => {
        if (!entries?.length) return new Map<string, FreeWindow>();
        const windows = week.free ?? days.flatMap((day) => freeWindows(settings, day, appointments, now));
        return firstFitPerEntry(entries, windows, settings, now);
    }, [entries, week.free, days, settings, appointments, now]);
    const when = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: settings.timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

    const remove = async (entry: WaitlistEntry) => {
        setRemoving(entry.id);
        const result = await removeWaitlistEntry(entry.id);
        setRemoving(null);
        if (!result.success) { toast.error(result.error); return; }
        toast.success(`${entry.leadName} saiu da lista de espera.`);
        onChanged();
    };

    return (
        <section id="lista-de-espera" aria-labelledby="agenda-waitlist" data-qa-region="agenda-waitlist" className="scroll-mt-20 rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)]">
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-3 pt-4">
                <h2 id="agenda-waitlist" className="ds-type-section-title font-semibold text-foreground">Lista de espera</h2>
                <span className="ds-type-label text-muted-foreground">{entries ? `${entries.length} ${entries.length === 1 ? 'pessoa' : 'pessoas'} · quem chegou antes aparece primeiro` : ''}</span>
            </header>
            {entries === null ? (
                <p className="border-t border-border px-4 py-6 text-center ds-type-body text-muted-foreground">Não foi possível carregar a lista de espera agora.</p>
            ) : entries.length === 0 ? (
                <p className="border-t border-border px-4 py-6 text-center ds-type-body text-muted-foreground">Ninguém na lista. Para colocar alguém, use Agendar na conversa ou na ficha.</p>
            ) : (
                <ul>
                    {entries.map((entry) => {
                        const fit = fits.get(entry.id);
                        return (
                            <li key={entry.id} className="flex flex-col gap-2 border-t border-border px-4 py-3 md:flex-row md:items-center md:justify-between">
                                <div className="min-w-0 space-y-0.5">
                                    <Link href={`/leads?lead=${entry.leadId}`} className="focus-ring block truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{entry.leadName}</Link>
                                    <p className="ds-type-label text-muted-foreground">
                                        {entry.serviceName || 'Qualquer serviço'} · {entry.professionalName || 'qualquer profissional'}{entry.preference ? ` · ${entry.preference}` : ''}
                                    </p>
                                    <p className={`ds-type-label font-medium ${fit ? 'text-success-readable' : 'text-muted-foreground'}`}>
                                        {fit ? `Cabe: ${when(fit.start)} com ${fit.professionalName}` : 'Nenhum horário livre que sirva nesta semana.'}
                                    </p>
                                </div>
                                <div className="flex shrink-0 gap-2">
                                    <Button type="button" size="sm" variant={fit ? 'default' : 'outline'} onClick={() => setBooking(entry)}>
                                        <CalendarClock className="h-4 w-4" /> Agendar
                                    </Button>
                                    <Button type="button" size="sm" variant="ghost" disabled={removing === entry.id} onClick={() => void remove(entry)}>Tirar da lista</Button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
            {booking && (
                <SchedulingSheet
                    open
                    onOpenChange={(open) => { if (!open) { setBooking(null); onChanged(); } }}
                    target={{ leadId: booking.leadId }}
                    contactName={booking.leadName}
                    onChanged={onChanged}
                />
            )}
        </section>
    );
}

/** Look of a free time, by kind: amber for "only this date", green for "every week". */
const FREE_TONE: Readonly<Record<SlotKind, string>> = Object.freeze({
    single_date: 'border-warning border-l-warning bg-warning-subtle',
    every_week: 'border-success border-l-success bg-success-subtle',
});

function AgendaEntry({ item, timeZone, tone, now, series, fromClinicaTotal, freeKind, hideProfessional = false, onChanged, onReschedule }: {
    item: AgendaItem; timeZone: string; tone: string; now: number; series: WeeklySeries[]; fromClinicaTotal: boolean; freeKind?: SlotKind;
    hideProfessional?: boolean; onChanged: () => void; onReschedule: (appointment: AgendaAppointment) => void;
}) {
    const [saving, setSaving] = useState(false);
    const [confirmEnd, setConfirmEnd] = useState(false);
    const time = `${formatSlotHour(item.start, timeZone)}–${formatSlotHour(item.end, timeZone)}`;
    if (item.kind === 'free' && fromClinicaTotal) {
        // A free slot of the Clínica Total, classified by the weeks around it (see clinicaTotalSlotKinds).
        const kind = item.window.kind;
        const oneOff = kind === 'single_date';
        return (
            <div title={kind ? SLOT_KIND_HELP[kind] : undefined} className={`rounded-[var(--radius-control)] border border-l-4 border-dashed px-2.5 py-1.5 ds-type-label ${kind ? FREE_TONE[kind] : `bg-card/60 ${tone}`}`}>
                <p className="font-semibold text-foreground">Livre <span className="font-normal text-muted-foreground">{time}</span></p>
                {!hideProfessional && <p className="text-muted-foreground [overflow-wrap:anywhere]">{item.window.professionalName}</p>}
                <p className={`mt-0.5 flex items-center gap-1 ${oneOff ? 'font-medium text-warning-readable' : kind ? 'font-medium text-success-readable' : 'text-muted-foreground'}`}>
                    {kind && <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${oneOff ? 'bg-warning' : 'bg-success'}`} />}
                    {kind ? SLOT_KIND_LABELS[kind] : 'Vaga no Clínica Total'}
                </p>
            </div>
        );
    }
    if (item.kind === 'free') {
        const holes = seriesHolesIn(series, { professionalId: item.window.professionalId, start: Date.parse(item.start), end: Date.parse(item.end) }, timeZone);
        return (
            <div title={SLOT_KIND_HELP[freeKind ?? (holes.length ? 'single_date' : 'every_week')]} className={`rounded-[var(--radius-control)] border border-l-4 border-dashed px-2.5 py-1.5 ds-type-label ${FREE_TONE[holes.length ? 'single_date' : 'every_week']}`}>
                <p className="font-semibold text-foreground">Livre <span className="font-normal text-muted-foreground">{time}</span></p>
                {!hideProfessional && <p className="text-muted-foreground [overflow-wrap:anywhere]">{item.window.professionalName}</p>}
                <p className={`mt-0.5 flex items-center gap-1 ${holes.length ? 'font-medium text-warning-readable' : 'font-medium text-success-readable'}`}>
                    <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${holes.length ? 'bg-warning' : 'bg-success'}`} />
                    {holes.length ? `${SLOT_KIND_LABELS.single_date} às ${holes.join(', ')}` : SLOT_KIND_LABELS.every_week}
                </p>
            </div>
        );
    }
    const appointment = item.appointment;
    const past = Date.parse(appointment.end) < now;
    const person = appointment.leadName || 'Contato';
    // Read from the Clínica Total: presence, changes and payment are handled there.
    const external = appointment.source === 'clinica_total';
    const markable = !external && canMarkAttendance(appointment, now);
    const mark = async (attendance: AppointmentAttendance | null) => {
        setSaving(true);
        try {
            const result = await markAppointmentAttendance(appointment.id, attendance);
            if (!result.success) { toast.error(result.error); return; }
            const message = attendance === 'attended'
                ? (result.leadMoved ? 'Presença registrada. A pessoa avançou na jornada.' : 'Presença registrada.')
                : attendance === 'no_show' ? 'Falta registrada.' : (result.leadMoved ? 'Marcação desfeita. A pessoa voltou para a etapa anterior.' : 'Marcação desfeita.');
            // A wrong tap is undone from the same message, without looking for the button.
            toast.success(message, attendance ? { duration: 10_000, action: { label: 'Desfazer', onClick: () => void mark(null) } } : undefined);
            onChanged();
        } catch {
            toast.error('Não foi possível registrar agora.');
        } finally { setSaving(false); }
    };
    const endSeries = async () => {
        if (!appointment.seriesId) return;
        setSaving(true);
        try {
            const result = await endWeeklySeries(appointment.seriesId);
            if (!result.success) { toast.error(result.error); return; }
            toast.success(result.cancelled ? `Horário fixo encerrado. ${result.cancelled} ${result.cancelled === 1 ? 'data cancelada' : 'datas canceladas'}.` : 'Horário fixo encerrado.');
            setConfirmEnd(false);
            onChanged();
        } catch {
            toast.error('Não foi possível encerrar agora.');
        } finally { setSaving(false); }
    };
    const confirmPayment = async () => {
        setSaving(true);
        try {
            const result = await markAppointmentPaid(appointment.id);
            if (!result.success) { toast.error(result.error); return; }
            toast.success('Pagamento confirmado.');
            onChanged();
        } catch {
            toast.error('Não foi possível registrar agora.');
        } finally { setSaving(false); }
    };
    return (
        <article className={`rounded-[var(--radius-control)] border border-l-4 border-border bg-card px-2.5 py-2 shadow-[var(--shadow-card)] ${tone}`}>
            <p className="flex items-baseline justify-between gap-2 ds-type-label">
                <span className="font-semibold text-foreground">{time}</span>
                {past && !appointment.attendance && <span className="text-muted-foreground">passou</span>}
                {appointment.attendance && (
                    <span className={appointment.attendance === 'attended' ? 'font-medium text-success-readable' : 'font-medium text-destructive'}>
                        {APPOINTMENT_ATTENDANCE_LABELS[appointment.attendance]}
                    </span>
                )}
            </p>
            <p className="mt-0.5 ds-type-body font-semibold text-foreground [overflow-wrap:anywhere]">
                {appointment.leadId
                    ? <Link href={`/leads?lead=${appointment.leadId}`} className="focus-ring rounded-[var(--radius-control)] hover:underline">{person}</Link>
                    : person}
            </p>
            <p className="ds-type-label text-muted-foreground [overflow-wrap:anywhere]">{hideProfessional ? appointment.serviceName : `${appointment.serviceName} · ${appointment.professionalName}`}</p>
            {(appointment.modality || appointment.seriesId || appointment.unit) && (
                <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 ds-type-label text-muted-foreground">
                    {appointment.modality && (
                        <span className="inline-flex items-center gap-1">
                            {appointment.modality === 'online' ? <Video aria-hidden="true" className="h-3.5 w-3.5" /> : <Building2 aria-hidden="true" className="h-3.5 w-3.5" />}
                            {APPOINTMENT_MODALITY_LABELS[appointment.modality]}
                        </span>
                    )}
                    {appointment.unit && <span>{appointment.unit}</span>}
                    {appointment.seriesId && <span className="inline-flex items-center gap-1"><Repeat aria-hidden="true" className="h-3.5 w-3.5" />toda semana</span>}
                </p>
            )}
            {(appointment.contactConfirmed || appointment.bookedBy === 'agent') && (
                <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 ds-type-label">
                    {appointment.contactConfirmed && <span className="inline-flex items-center gap-1 text-success-readable"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />confirmou</span>}
                    {appointment.bookedBy === 'agent' && <span className="inline-flex items-center gap-1 text-muted-foreground"><Bot aria-hidden="true" className="h-3.5 w-3.5" />pelo assistente</span>}
                </p>
            )}
            {appointment.status === 'confirmed' && appointment.payment === 'pending' && (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 ds-type-label">
                    <span className="font-medium text-warning-readable">
                        {`Aguardando pagamento${appointment.paymentDueAt ? ` até ${formatSlotTime(appointment.paymentDueAt, timeZone)}` : ''}`}
                    </span>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={saving} onClick={() => void confirmPayment()}>
                        <BadgeCheck className="h-3.5 w-3.5" /> Marcar pago
                    </Button>
                </div>
            )}
            {appointment.status === 'confirmed' && appointment.payment === 'paid' && (
                <p className="mt-1 ds-type-label font-medium text-success-readable">Pago</p>
            )}
            {appointment.status === 'cancelled' && appointment.cancelCharged && (
                <p className="mt-1 ds-type-label font-medium text-destructive">Cancelado em cima da hora: cobrado</p>
            )}
            {markable && !appointment.attendance && (
                <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label={`Presença de ${person}`}>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={saving} onClick={() => void mark('attended')}>
                        <Check className="h-3.5 w-3.5" /> Veio
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={saving} onClick={() => void mark('no_show')}>
                        <UserX className="h-3.5 w-3.5" /> Faltou
                    </Button>
                </div>
            )}
            {appointment.attendance && !external && (
                <button type="button" className="focus-ring mt-1 rounded-[var(--radius-control)] ds-type-label text-muted-foreground underline-offset-4 hover:underline" disabled={saving} onClick={() => void mark(null)}>
                    Desfazer marcação
                </button>
            )}
            {!markable && !external && appointment.status === 'confirmed' && appointment.leadId && (
                <Button type="button" size="sm" variant="ghost" className="mt-1 -ml-2 h-7 px-2" onClick={() => onReschedule(appointment)}>
                    <CalendarClock className="h-3.5 w-3.5" /> Remarcar
                </Button>
            )}
            {appointment.seriesId && !external && appointment.status === 'confirmed' && !past && (
                confirmEnd ? (
                    <div className="mt-1 space-y-1 rounded-[var(--radius-control)] bg-muted/60 p-2 ds-type-label">
                        <p className="text-foreground">Encerrar o horário fixo? As próximas datas serão canceladas e o horário fica livre toda semana.</p>
                        <div className="flex gap-1">
                            <Button type="button" size="sm" variant="destructive" className="h-7 px-2" disabled={saving} onClick={() => void endSeries()}>Encerrar</Button>
                            <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={() => setConfirmEnd(false)}>Voltar</Button>
                        </div>
                    </div>
                ) : (
                    <button type="button" className="focus-ring mt-1 block rounded-[var(--radius-control)] ds-type-label text-muted-foreground underline-offset-4 hover:underline" onClick={() => setConfirmEnd(true)}>
                        Encerrar horário fixo
                    </button>
                )
            )}
        </article>
    );
}
