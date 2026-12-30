'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import Link from 'next/link';
import { Bot, Building2, CalendarClock, CalendarDays, CalendarX2, Check, CheckCircle2, ChevronLeft, ChevronRight, FlaskConical, Info, Repeat, UserRound, UserX, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { changeAppointmentRoom, endWeeklySeries, getAttendanceCharge, markAppointmentAttendance, previewEndWeeklySeries, removeWaitlistEntry, sendAppointmentVideoLink, type AgendaWeek } from '@/app/(dashboard)/agenda/actions';
import { firstFitPerEntry, waitlistPreferenceLabel, type WaitlistEntry } from '@/config/waitlist';
import { SchedulingSheet } from '@/components/inbox/SchedulingSheet';
import { AgendaBooking } from '@/components/agenda/AgendaBooking';
import { WaitlistOffers } from '@/components/agenda/WaitlistOffers';
import { ExternalAgendaActions, ExternalAgendaBooking } from '@/components/agenda/ExternalAgendaActions';
import { appointmentChargeable } from '@/config/payment';
import { AgendaClosedTimes } from '@/components/agenda/AgendaClosedTimes';
import { AppointmentPriceEditor } from '@/components/agenda/AppointmentPriceEditor';
import { AppointmentPlanPanel } from '@/components/agenda/AppointmentPlanPanel';
import { BillingReviewLink } from '@/components/agenda/BillingReviewLink';
import { UndoAttendanceDialog } from '@/components/agenda/UndoAttendanceDialog';
import { announceRebuild } from '@/components/financeiro/announce-rebuild';
import { StatementSettlementLink } from '@/components/financeiro/StatementSettlementLink';
import { AgendaFiltersBar, PROFESSIONAL_TONES, VIEW_ICONS, VIEW_LABELS, agendaProfessionalOptions, useAgendaFilters } from '@/components/agenda/AgendaFilters';
import {
    AGENDA_WEEKDAY_SHORT, NO_AGENDA_FILTERS, agendaColumns, agendaDays, agendaItems, agendaServices, agendaUnits, agendaWeekLabel, agendaWeekStart, freeKindOf, freeWindows,
    matchesAgendaFilters, matchesAgendaShow, professionalKeyOf, shiftAgendaWeek, unitUncertain, unlinkedProfessionals, visibleAgendaDays,
    type AgendaDay, type AgendaItem, type FreeWindow,
} from '@/config/agenda';
import {
    APPOINTMENT_ATTENDANCE_LABELS, type ClinicRoom, APPOINTMENT_MODALITY_LABELS, DEFAULT_SCHEDULING_SETTINGS, SLOT_KIND_HELP, SLOT_KIND_LABELS, canMarkAttendance, formatSlotHour, formatSlotTime, seriesHolesIn, videoLinkFor,
    type AppointmentAttendance, type SchedulingSettings, type SlotKind, type WeeklySeries,
} from '@/config/scheduling';
import type { AgendaAppointment } from '@/config/agenda';
import { MINOR_PENDING_LABEL } from '@/config/patient-minor';

const agendaHref = (weekStart: string) => `/agenda?semana=${weekStart}`;

export function AgendaView({ week, initialView = 'day', initialDay = null }: { week: AgendaWeek; initialView?: 'day' | 'week'; initialDay?: string | null }) {
    const settings: SchedulingSettings = useMemo(() => ({ ...DEFAULT_SCHEDULING_SETTINGS, ...week.settings }), [week.settings]);
    const now = useMemo(() => Date.parse(week.serverNow), [week.serverNow]);
    const appointments = useMemo(() => week.appointments ?? [], [week.appointments]);
    const days = useMemo(() => agendaDays(week.weekStart, settings, now), [week.weekStart, settings, now]);
    const shown = useMemo(() => visibleAgendaDays(days, appointments, week.free), [days, appointments, week.free]);
    // Day: one column per professional, to see side by side who is free. Week: one column per day.
    const [view, setView] = useState<'day' | 'week'>(initialView);
    const [pickedDay, setPickedDay] = useState<string | null>(initialDay);
    const dayColumnsRef = useRef<HTMLDivElement>(null);
    const [dayColumnsNavigation, setDayColumnsNavigation] = useState({ hasPrevious: false, hasNext: false });
    const { filters, setFilters, show, setShow } = useAgendaFilters();
    const router = useRouter();
    // Appointment being moved to another time, through the booking sheet of its lead.
    const [moving, setMoving] = useState<AgendaAppointment | null>(null);
    const [bookingSlot, setBookingSlot] = useState<FreeWindow | null>(null);
    const [managing, setManaging] = useState<AgendaAppointment | null>(null);
    const [cancelling, setCancelling] = useState<AgendaAppointment | null>(null);

    // Professionals from the settings, plus any name found only on older records.
    const professionals = useMemo(() => agendaProfessionalOptions(settings, appointments.map((item) => ({ key: professionalKeyOf(item, settings), name: item.professionalName }))), [settings, appointments]);
    const toneOf = (key: string) => PROFESSIONAL_TONES[Math.max(0, professionals.findIndex((item) => item.key === key)) % PROFESSIONAL_TONES.length];
    const units = useMemo(() => agendaUnits(settings, appointments), [settings, appointments]);
    const services = useMemo(() => agendaServices(settings, appointments), [settings, appointments]);
    const series = useMemo(() => week.series ?? [], [week.series]);
    const external = week.source === 'clinica_total';
    const filtered = filters.professional !== null || filters.unit !== null || filters.service !== null;

    // Everything of each day that passes the filters, before the "Mostrar" choice (so the counts stay visible).
    const byDay = useMemo(() => new Map(shown.map((day) => [day.date, agendaItems(settings, day, appointments, { now, showFree: true, free: week.free, blocks: week.blocks })
        .filter((item) => matchesAgendaFilters(item, settings, filters))])), [shown, settings, appointments, now, week.free, week.blocks, filters]);
    const kindOf = (item: Extract<AgendaItem, { kind: 'free' }>): SlotKind | undefined => freeKindOf(item, series, settings.timeZone, external);
    const activeDay = shown.find((day) => day.date === pickedDay) ?? shown.find((day) => day.isToday) ?? shown[0] ?? null;
    useEffect(() => {
        const container = dayColumnsRef.current;
        if (!container) return;
        const update = () => {
            const maxScrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
            const next = { hasPrevious: container.scrollLeft > 1, hasNext: container.scrollLeft < maxScrollLeft - 1 };
            setDayColumnsNavigation((current) => current.hasPrevious === next.hasPrevious && current.hasNext === next.hasNext ? current : next);
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(container);
        Array.from(container.children).forEach((child) => observer.observe(child));
        container.addEventListener('scroll', update, { passive: true });
        return () => { observer.disconnect(); container.removeEventListener('scroll', update); };
    }, [view, activeDay?.date, professionals.length, filters, show]);
    const scrollAgendaProfessionals = (direction: -1 | 1) => {
        const container = dayColumnsRef.current;
        if (!container) return;
        const current = container.scrollLeft;
        const maxScrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
        const step = Math.max(256, Math.round(container.clientWidth * 0.8));
        const target = Math.max(0, Math.min(maxScrollLeft, current + direction * step));
        const containerLeft = container.getBoundingClientRect().left;
        const columnStarts = Array.from(container.children, (column) =>
            (column as HTMLElement).getBoundingClientRect().left - containerLeft + current,
        );
        const aligned = columnStarts
            .filter((left) => direction > 0 ? left > current + 1 && left <= maxScrollLeft : left < current - 1)
            .reduce<number | null>((closest, left) => {
                if (closest === null || Math.abs(left - target) < Math.abs(closest - target)) return left;
                return closest;
            }, null);
        container.scrollTo({ left: aligned ?? target, behavior: 'smooth' });
    };
    const scope = view === 'day' ? (activeDay ? byDay.get(activeDay.date) ?? [] : []) : [...byDay.values()].flat();
    // Under the unit filter, times whose unit is unknown are shown but not counted (they would count in every unit).
    const uncertainOf = (item: AgendaItem) => unitUncertain({ professionalKey: item.professionalKey, unit: item.kind === 'appointment' ? item.appointment.unit : item.window.unit }, settings, filters);
    const counted = scope.filter((item) => !uncertainOf(item));
    const counts = {
        booked: counted.filter((item) => item.kind === 'appointment').length,
        single_date: counted.filter((item) => item.kind === 'free' && kindOf(item) === 'single_date').length,
        every_week: counted.filter((item) => item.kind === 'free' && kindOf(item) === 'every_week').length,
    };
    const notes = { uncertain: scope.length - counted.length, unlinked: unlinkedProfessionals(settings), truncated: week.truncated };
    const itemsOf = (day: AgendaDay) => (byDay.get(day.date) ?? []).filter((item) => matchesAgendaShow(item, show, kindOf));
    const entry = (item: AgendaItem, hideProfessional = false, compact = false) => (
        <AgendaEntry item={item} timeZone={settings.timeZone} tone={toneOf(item.professionalKey).border} now={now} series={series} fromClinicaTotal={external}
            freeKind={item.kind === 'free' ? kindOf(item) : undefined} hideProfessional={hideProfessional} compact={compact} rooms={settings.rooms}
            videoUrl={item.kind === 'appointment' ? videoLinkFor(settings.professionals, item.appointment) : null} onChanged={() => router.refresh()} onReschedule={setMoving} onCancel={setCancelling} onManage={setManaging} onBook={setBookingSlot} />
    );
    const itemKey = (item: AgendaItem) => item.kind === 'appointment' ? item.appointment.id : `${item.window.professionalId}-${item.start}`;

    const thisWeek = agendaWeekStart(now, settings.timeZone);
    const label = agendaWeekLabel(days);
    const booked = week.appointments === null ? null : appointments.filter((item) => item.status === 'confirmed').length;
    const filtersBar = (
        <AgendaFiltersBar professionals={professionals} units={units} services={services} filters={filters} setFilters={setFilters} show={show} setShow={setShow}
            counts={week.appointments === null ? { booked: null, single_date: null, every_week: null } : counts}
            scopeLabel={view === 'day'
                ? activeDay ? `o dia ${AGENDA_WEEKDAY_SHORT[activeDay.weekday]} ${Number(activeDay.date.slice(8))}/${activeDay.date.slice(5, 7)}` : 'dia selecionado'
                : `a semana ${label}`}
            filtersLoaded={week.appointments !== null}
            view={view} toneOf={toneOf} notes={notes} views={[
                { value: 'day', label: VIEW_LABELS.day, Icon: VIEW_ICONS.day, onSelect: () => setView('day') },
                { value: 'week', label: VIEW_LABELS.week, Icon: VIEW_ICONS.week, onSelect: () => setView('week') },
                { value: 'month', label: VIEW_LABELS.month, Icon: VIEW_ICONS.month, href: `/agenda?mes=${(activeDay?.date ?? week.weekStart).slice(0, 7)}` },
            ]} />
    );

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
                <PageHeader title="Agenda" description="Horários da clínica por semana e por profissional."><BillingReviewLink /></PageHeader>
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
            <PageHeader title="Agenda" description={`${label} · total da semana: ${booked === null ? 'indisponível' : `${booked} ${booked === 1 ? 'horário marcado' : 'horários marcados'}`}`}>
                <div className="flex flex-wrap items-center gap-2">
                    <BillingReviewLink />
                    <Button asChild variant="outline" size="sm"><Link href="/minha-agenda"><UserRound className="h-4 w-4" /> Dia do profissional</Link></Button>
                    {navigation}
                </div>
            </PageHeader>

            {week.minorCheckFailed && <p role="status" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle px-3 py-2 ds-type-label text-foreground">
                Não foi possível conferir as autorizações de menores: a falta de aviso não significa que estão em dia.
            </p>}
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

            {filtersBar}

            {week.appointments === null && (
                <p role="status" className="rounded-[var(--radius-control)] border border-destructive bg-destructive-subtle px-3 py-2 ds-type-label text-destructive-readable">
                    A agenda não respondeu agora. Os horários marcados podem estar incompletos; tente de novo em instantes.
                </p>
            )}

            {view === 'day' ? (
                <>
                    <div className="flex min-w-0 items-center justify-between gap-2">
                        <nav aria-label="Dias da semana" className="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1 py-1">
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
                        {(dayColumnsNavigation.hasPrevious || dayColumnsNavigation.hasNext) && (
                            <nav aria-label="Navegação entre profissionais" className="flex shrink-0 items-center gap-1">
                                <Button type="button" variant="outline" size="icon-sm" aria-controls="agenda-professional-columns" aria-label="Profissionais anteriores" title="Profissionais anteriores"
                                    disabled={!dayColumnsNavigation.hasPrevious} onClick={() => scrollAgendaProfessionals(-1)}>
                                    <ChevronLeft aria-hidden="true" />
                                </Button>
                                <Button type="button" variant="outline" size="icon-sm" aria-controls="agenda-professional-columns" aria-label="Próximos profissionais" title="Próximos profissionais"
                                    disabled={!dayColumnsNavigation.hasNext} onClick={() => scrollAgendaProfessionals(1)}>
                                    <ChevronRight aria-hidden="true" />
                                </Button>
                            </nav>
                        )}
                    </div>
                    <p className="ds-type-label text-muted-foreground md:hidden">Deslize os dias para ver outras datas.</p>
                    {activeDay && <AgendaClosedTimes blocks={week.blocks} from={activeDay.from} to={activeDay.to} timeZone={settings.timeZone} professional={filters.professional} />}
                    {activeDay && (() => {
                        const columns = agendaColumns(itemsOf(activeDay), professionals);
                        return (
                            <>
                                <div id="agenda-professional-columns" ref={dayColumnsRef} role="region" tabIndex={0} data-qa-region="agenda-day" data-more-horizontal={dayColumnsNavigation.hasNext || undefined} aria-label={`Profissionais em ${AGENDA_WEEKDAY_SHORT[activeDay.weekday]} ${Number(activeDay.date.slice(8))}`}
                                    className="focus-ring flex min-w-0 flex-col gap-3 md:flex-row md:items-start md:overflow-x-auto md:pb-2">
                                    {columns.map((column) => {
                                        const about = professionals.find((item) => item.key === column.key)?.about;
                                        const booked = column.items.filter((item) => item.kind === 'appointment').length;
                                        const free = column.items.length - booked;
                                        return (
                                            <section key={column.key} aria-labelledby={`agenda-col-${column.key}`}
                                                className="flex min-w-0 flex-col rounded-[var(--radius-panel)] border border-border bg-muted/40 p-2 md:w-64 md:shrink-0">
                                                <header className="px-1.5 pb-1.5 pt-1">
                                                    <h2 id={`agenda-col-${column.key}`} className="flex items-center gap-2 ds-type-body font-semibold text-foreground">
                                                        <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${toneOf(column.key).dot}`} />
                                                        <span className="truncate" title={column.name}>{column.name}</span>
                                                    </h2>
                                                    <p className="ds-type-label text-muted-foreground">
                                                        {[booked ? `${booked} ${booked === 1 ? 'marcado' : 'marcados'}` : '', free ? `${free} ${free === 1 ? 'vaga' : 'vagas'}` : ''].filter(Boolean).join(' · ')}
                                                        {about ? <span className="block truncate" title={about}>{about}</span> : null}
                                                    </p>
                                                </header>
                                                <ol className="space-y-2 md:space-y-1.5">
                                                    {column.items.map((item) => <li key={itemKey(item)}>{entry(item, true, true)}</li>)}
                                                </ol>
                                            </section>
                                        );
                                    })}
                                    {columns.length === 0 && <EmptyAgenda filtered={filtered || show !== 'all'} closed={!activeDay.open} onClear={() => { setFilters(() => NO_AGENDA_FILTERS); setShow('all'); }} />}
                                </div>
                            </>
                        );
                    })()}
                </>
            ) : (
                <div data-qa-region="agenda-week" className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:auto-cols-fr xl:items-stretch xl:grid-flow-col xl:grid-cols-none">
                    {days.map((day) => {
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
                                <div className="px-1 pb-2 empty:hidden"><AgendaClosedTimes blocks={week.blocks} from={day.from} to={day.to} timeZone={settings.timeZone} professional={filters.professional} /></div>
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
            {managing?.leadId && <SchedulingSheet open onOpenChange={(open) => { if (!open) setManaging(null); }}
                target={{ leadId: managing.leadId }} contactName={managing.leadName || 'Contato'} onChanged={() => router.refresh()} />}
            {cancelling?.leadId && <SchedulingSheet open onOpenChange={(open) => { if (!open) setCancelling(null); }}
                target={{ leadId: cancelling.leadId }} contactName={cancelling.leadName || 'Contato'} cancelId={cancelling.id} onChanged={() => router.refresh()} />}
            {bookingSlot && <AgendaBooking slot={bookingSlot} onClose={() => setBookingSlot(null)} onChanged={() => router.refresh()} />}
            <WaitlistOffers slots={week.openSlots} timeZone={settings.timeZone} onChanged={() => router.refresh()} />
            <WaitlistPanel week={week} settings={settings} days={days} appointments={appointments} now={now} onChanged={() => router.refresh()} />
        </>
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

/** Who waits for an earlier time and the first free time of this week that fits each one. */
function WaitlistPanel({ week, settings, days, appointments, now, onChanged }: {
    week: AgendaWeek; settings: SchedulingSettings; days: AgendaDay[]; appointments: AgendaAppointment[]; now: number; onChanged: () => void;
}) {
    const [booking, setBooking] = useState<WaitlistEntry | null>(null);
    const [removing, setRemoving] = useState<string | null>(null);
    const entries = week.waitlist;
    const fits = useMemo(() => {
        if (!entries?.length) return new Map<string, FreeWindow>();
        const windows = week.free ?? days.flatMap((day) => freeWindows(settings, day, appointments, now, week.blocks ?? []));
        return firstFitPerEntry(entries, windows, settings, now);
    }, [entries, week.free, week.blocks, days, settings, appointments, now]);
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
                                        {entry.serviceName || 'Qualquer serviço'} · {entry.professionalName || 'qualquer profissional'}{waitlistPreferenceLabel(entry) ? ` · ${waitlistPreferenceLabel(entry)}` : ''}{entry.notifyConsent ? '' : ' · sem autorização de aviso por WhatsApp'}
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

function AgendaEntry({ item, timeZone, rooms, videoUrl, tone, now, series, fromClinicaTotal, freeKind, hideProfessional = false, compact = false, onChanged, onReschedule, onCancel, onManage, onBook }: {
    item: AgendaItem; timeZone: string; rooms: ClinicRoom[]; videoUrl: string | null; tone: string; now: number; series: WeeklySeries[]; fromClinicaTotal: boolean; freeKind?: SlotKind;
    hideProfessional?: boolean; compact?: boolean; onChanged: () => void; onReschedule: (appointment: AgendaAppointment) => void; onCancel: (appointment: AgendaAppointment) => void; onManage: (appointment: AgendaAppointment) => void; onBook: (slot: FreeWindow) => void;
}) {
    const [saving, setSaving] = useState(false);
    const [confirmEnd, setConfirmEnd] = useState(false);
    // What ending the fixed time would do, read from the database; sent back unchanged so any difference aborts.
    const [endPlan, setEndPlan] = useState<{ decisions: Record<string, boolean>; free: number; charged: number } | null>(null);
    const [undoCharge, setUndoCharge] = useState<'open' | 'paid' | null>(null);
    const [manualLink, setManualLink] = useState<{ url: string; notice: string } | null>(null);
    const time = `${formatSlotHour(item.start, timeZone)}–${formatSlotHour(item.end, timeZone)}`;
    if (item.kind === 'free' && fromClinicaTotal) {
        // A free slot of the Clínica Total, classified by the weeks around it (see clinicaTotalSlotKinds).
        const kind = item.window.kind;
        const oneOff = kind === 'single_date';
        return (
            <details className={`rounded-[var(--radius-control)] border border-l-4 border-dashed px-2.5 py-1.5 ds-type-label ${kind ? FREE_TONE[kind] : `bg-card/60 ${tone}`}`}>
                <summary className="focus-ring cursor-pointer font-semibold">Livre {time}
                    {!hideProfessional && <span className="block text-muted-foreground [overflow-wrap:anywhere]">{item.window.professionalName}</span>}
                    <span className={`mt-0.5 flex items-center gap-1 ${oneOff ? 'text-warning-readable' : kind ? 'text-success-readable' : 'text-muted-foreground'}`}>
                        {kind && <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${oneOff ? 'bg-warning' : 'bg-success'}`} />}
                        {kind ? SLOT_KIND_LABELS[kind] : 'Vaga no Clínica Total'}
                    </span>
                </summary>
                <ExternalAgendaBooking />
            </details>
        );
    }
    if (item.kind === 'free') {
        const holes = seriesHolesIn(series, { professionalId: item.window.professionalId, start: Date.parse(item.start), end: Date.parse(item.end) }, timeZone);
        return (
            <details className={`rounded-[var(--radius-control)] border border-l-4 border-dashed px-2.5 py-1.5 ds-type-label ${FREE_TONE[holes.length ? 'single_date' : 'every_week']}`}>
                <summary className="focus-ring cursor-pointer font-semibold">Livre {time}
                    {!hideProfessional && <span className="block text-muted-foreground [overflow-wrap:anywhere]">{item.window.professionalName}</span>}
                    <span title={SLOT_KIND_HELP[freeKind ?? (holes.length ? 'single_date' : 'every_week')]} className={`mt-0.5 flex items-center gap-1 ${holes.length ? 'text-warning-readable' : 'text-success-readable'}`}>
                        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${holes.length ? 'bg-warning' : 'bg-success'}`} />
                        {holes.length ? `${SLOT_KIND_LABELS.single_date} às ${holes.join(', ')}` : SLOT_KIND_LABELS.every_week}
                    </span>
                </summary>
                <Button type="button" size="sm" className="mt-2" onClick={() => onBook(item.window)}>Agendar neste horário</Button>
            </details>
        );
    }
    const appointment = item.appointment;
    const past = Date.parse(appointment.end) < now;
    const person = appointment.leadName || 'Contato';
    // Read from the Clínica Total: presence, changes and payment are handled there.
    const external = appointment.source === 'clinica_total';
    const markable = !external && canMarkAttendance(appointment, now);
    const sendLink = async () => {
        setSaving(true); setManualLink(null);
        try {
            const result = await sendAppointmentVideoLink(appointment.id);
            if (!result.ok) toast.error(result.message);
            else if (result.mode === 'crm') toast.success('Link enviado ao paciente.');
            else setManualLink({ url: result.url, notice: result.notice });
        } catch {
            toast.error('Não foi possível enviar o link.');
        } finally { setSaving(false); }
    };
    const mark = async (attendance: AppointmentAttendance | null) => {
        setSaving(true);
        try {
            const result = await markAppointmentAttendance(appointment.id, attendance);
            if (!result.success) { toast.error(result.error); return; }
            const message = attendance === 'attended'
                ? (result.leadMoved ? 'Presença registrada. A pessoa avançou na jornada.' : 'Presença registrada.')
                : attendance === 'no_show' ? 'Falta registrada.' : (result.leadMoved ? 'Marcação desfeita. A pessoa voltou para a etapa anterior.' : 'Marcação desfeita.');
            // A wrong tap is undone from the same message, without looking for the button.
            toast.success(message, attendance ? { duration: 10_000, action: { label: 'Desfazer', onClick: () => void undo() } } : undefined);
            if (result.charges) announceRebuild(result.charges);
            onChanged();
        } catch {
            toast.error('Não foi possível registrar agora.');
        } finally { setSaving(false); }
    };
    // Undoing a marked presence asks first when the consultation is already in a charge.
    const undo = async () => {
        setSaving(true);
        try {
            const result = await getAttendanceCharge(appointment.id);
            if (!result.success) { toast.error(result.error); return; }
            if (result.charge) setUndoCharge(result.charge);
            else await mark(null);
        } catch {
            toast.error('Não foi possível conferir agora.');
        } finally { setSaving(false); }
    };
    const planEnd = async () => {
        if (!appointment.seriesId) return;
        setSaving(true);
        try {
            const result = await previewEndWeeklySeries(appointment.seriesId);
            if (!result.success) { toast.error(result.error); return; }
            setEndPlan({ decisions: result.decisions, free: result.free, charged: result.charged });
            setConfirmEnd(true);
        } catch {
            toast.error('Não foi possível conferir agora.');
        } finally { setSaving(false); }
    };
    const endSeries = async () => {
        if (!appointment.seriesId || !endPlan) return;
        setSaving(true);
        try {
            const result = await endWeeklySeries(appointment.seriesId, endPlan.decisions);
            if (!result.success) { toast.error(result.error); setConfirmEnd(false); setEndPlan(null); return; }
            const total = result.free + result.charged;
            toast.success(total
                ? `Horário fixo encerrado. ${total} ${total === 1 ? 'data cancelada' : 'datas canceladas'}${result.charged ? `, ${result.charged} com cobrança` : ''}.`
                : 'Horário fixo encerrado.');
            setConfirmEnd(false); setEndPlan(null);
            onChanged();
        } catch {
            toast.error('Não foi possível encerrar agora.');
        } finally { setSaving(false); }
    };
    return (
        <details className={`rounded-[var(--radius-control)] border border-l-4 border-border bg-card shadow-[var(--shadow-card)] ${tone}`}>
            <summary className="focus-ring cursor-pointer list-none rounded-[var(--radius-control)] px-2.5 py-2" aria-label={`Abrir ações de ${person}, ${time}`}>
                <span className="block ds-type-label font-semibold">{time}</span>
                <span className="block ds-type-body font-semibold [overflow-wrap:anywhere]">{person}</span>
                <span className="block ds-type-label text-muted-foreground">{hideProfessional ? appointment.serviceName : `${appointment.serviceName} · ${appointment.professionalName}`}</span>
                <span className="block ds-type-label text-muted-foreground">{appointment.attendance ? APPOINTMENT_ATTENDANCE_LABELS[appointment.attendance] : appointment.status === 'cancelled' ? 'Cancelado' : 'Marcado'}</span>
                {appointment.status === 'confirmed' && appointment.payment === 'pending' && <span className="block ds-type-label text-warning-readable">Aguardando pagamento</span>}
                {appointment.status === 'confirmed' && appointment.payment === 'paid' && <span className="block ds-type-label text-success-readable">Pago</span>}
                {appointment.minorPending && <span className="block ds-type-label font-medium text-warning-readable">{MINOR_PENDING_LABEL}</span>}
                {appointment.status === 'cancelled' && appointment.cancelCharged && <span className="block ds-type-label text-destructive">Cancelado com cobrança</span>}
                {past && !appointment.attendance && <span className="block ds-type-label text-muted-foreground">passou</span>}
            {(appointment.modality || appointment.seriesId || appointment.unit || appointment.roomId) && (
                <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 ds-type-label text-muted-foreground">
                    {appointment.modality && (
                        <span className="inline-flex items-center gap-1">
                            {appointment.modality === 'online' ? <Video aria-hidden="true" className="h-3.5 w-3.5" /> : <Building2 aria-hidden="true" className="h-3.5 w-3.5" />}
                            {APPOINTMENT_MODALITY_LABELS[appointment.modality]}
                        </span>
                    )}
                    {appointment.unit && <span>{appointment.unit}</span>}
                    {appointment.roomId && <span>{rooms.find((room) => room.id === appointment.roomId)?.name ?? 'Sala'}</span>}
                    {appointment.seriesId && <span className="inline-flex items-center gap-1"><Repeat aria-hidden="true" className="h-3.5 w-3.5" />toda semana</span>}
                </p>
            )}
            {(appointment.contactConfirmed || appointment.bookedBy === 'agent') && (
                <p className={`${compact ? 'mt-0.5' : 'mt-1'} flex flex-wrap gap-x-2 gap-y-0.5 ds-type-label`}>
                    {appointment.contactConfirmed && <span className="inline-flex items-center gap-1 text-success-readable"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />confirmou</span>}
                    {appointment.bookedBy === 'agent' && <span className="inline-flex items-center gap-1 text-muted-foreground"><Bot aria-hidden="true" className="h-3.5 w-3.5" />pelo assistente</span>}
                </p>
            )}
            </summary>
        <article className={`border-t border-border px-2.5 ${compact ? 'py-2 md:py-1.5 md:px-2' : 'py-2'}`}>
            {appointment.leadId && <Button asChild size="sm" variant="outline" className="h-7 px-2"><Link href={`/leads?lead=${appointment.leadId}`}>Abrir ficha</Link></Button>}
            {appointment.leadId && !external && <Button type="button" size="sm" variant="outline" className="ml-1 h-7 px-2" onClick={() => onManage(appointment)}>Gerenciar agendamento</Button>}
            {external && <ExternalAgendaActions canManage />}
            {appointment.status === 'confirmed' && appointment.modality === 'online' && !external && !appointment.isSimulated && !past && (videoUrl ? (
                <div className="mt-1 space-y-1">
                    <div className="flex flex-wrap gap-1">
                        <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={saving} onClick={() => void sendLink()}>
                            <Video className="h-3.5 w-3.5" /> Enviar link da consulta
                        </Button>
                        <Button asChild size="sm" variant="outline" className="h-7 px-2"><a href={videoUrl} target="_blank" rel="noopener noreferrer">Abrir sala</a></Button>
                    </div>
                    {manualLink && <p role="status" className="ds-type-label text-warning-readable">
                        {manualLink.notice} <a className="focus-ring rounded-[var(--radius-control)] font-medium text-primary underline underline-offset-4" href={manualLink.url} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp com a mensagem pronta</a>
                    </p>}
                </div>
            ) : <p className="mt-1 ds-type-label text-muted-foreground">Sem link de teleconsulta: cadastre no profissional, em Configurações.</p>)}
            {appointment.status === 'confirmed' && appointment.payment === 'pending' && (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 ds-type-label">
                    <span className="font-medium text-warning-readable">
                        {`Aguardando pagamento${appointment.paymentDueAt ? ` até ${formatSlotTime(appointment.paymentDueAt, timeZone)}` : ''}`}
                    </span>
                    {appointment.proofReceived && <span className="text-muted-foreground">Comprovante recebido, aguardando extrato</span>}
                    <StatementSettlementLink className="h-7 px-2" />
                </div>
            )}
            {!external && appointment.status === 'confirmed' && !appointment.attendance && (
                <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label={`Presença de ${person}`}>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={saving || !markable} title={!markable ? 'Disponível após o início do horário.' : undefined} onClick={() => void mark('attended')}>
                        <Check className="h-3.5 w-3.5" /> Veio
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={saving || !markable} title={!markable ? 'Disponível após o início do horário.' : undefined} onClick={() => void mark('no_show')}>
                        <UserX className="h-3.5 w-3.5" /> Faltou{appointment.noShowChargeable && !appointment.isSimulated && ' (cobrável)'}
                    </Button>
                </div>
            )}
            {appointment.status === 'confirmed' && !external && !appointment.isSimulated && rooms.length > 0 && appointment.modality !== 'online' && appointment.place !== 'professional_office' && (
                <label className="mt-1 flex items-center gap-2 ds-type-label text-muted-foreground">Sala
                    <select value={appointment.roomId ?? ''} disabled={saving} className="rounded-[var(--radius-control)] border border-input bg-background px-2 py-1 text-foreground"
                        onChange={(event) => void (async () => {
                            setSaving(true);
                            try {
                                const result = await changeAppointmentRoom(appointment.id, event.target.value || null);
                                if (result.success) { toast.success('Sala atualizada.'); onChanged(); } else toast.error(result.error);
                            } catch { toast.error('Não foi possível trocar a sala.'); } finally { setSaving(false); }
                        })()}>
                        <option value="">Sem sala</option>
                        {rooms.filter((room) => room.active && (!appointment.unit || room.unit === appointment.unit)).map((room) => <option key={room.id} value={room.id}>{room.unit} · {room.name}</option>)}
                    </select>
                </label>
            )}
            {appointment.attendance && !external && (
                <button type="button" className="focus-ring mt-1 rounded-[var(--radius-control)] ds-type-label text-muted-foreground underline-offset-4 hover:underline" disabled={saving} onClick={() => void undo()}>
                    Desfazer marcação
                </button>
            )}
            {appointmentChargeable(appointment.status, appointment.attendance === 'no_show' && !appointment.noShowChargeable ? null : appointment.attendance, appointment.cancelCharged, appointment.changeKind) && !external && !appointment.isSimulated && appointment.leadId && (
                <AppointmentPriceEditor key={appointment.id} appointmentId={appointment.id} />
            )}
            {!external && !appointment.isSimulated && appointment.status === 'confirmed' && appointment.leadId && <AppointmentPlanPanel key={`plan-${appointment.id}`} appointmentId={appointment.id} />}
            {!markable && !external && appointment.status === 'confirmed' && appointment.leadId && (
                <div className="mt-1 flex flex-wrap gap-1">
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2" onClick={() => onReschedule(appointment)}>
                        <CalendarClock className="h-3.5 w-3.5" /> Remarcar
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2" onClick={() => onCancel(appointment)}>Cancelar</Button>
                </div>
            )}
            {appointment.seriesId && !external && appointment.status === 'confirmed' && !past && (
                confirmEnd && endPlan ? (
                    <div className="mt-1 space-y-1 rounded-[var(--radius-control)] bg-muted/60 p-2 ds-type-label">
                        <p className="text-foreground">
                            Encerrar o horário fixo? {endPlan.free + endPlan.charged
                                ? `${endPlan.free} ${endPlan.free === 1 ? 'data sai' : 'datas saem'} sem cobrança.`
                                : 'Nenhuma data futura sem pagamento.'}
                        </p>
                        {endPlan.charged > 0 && (
                            <p role="status" className="font-medium text-warning-readable">
                                {`${endPlan.charged} ${endPlan.charged === 1 ? 'data está' : 'datas estão'} dentro do prazo e ${endPlan.charged === 1 ? 'será cobrada' : 'serão cobradas'} conforme a regra da clínica.`}
                            </p>
                        )}
                        <p className="text-muted-foreground">As datas já pagas não são canceladas aqui: cancele cada uma para registrar crédito ou devolução.</p>
                        <div className="flex gap-1">
                            <Button type="button" size="sm" variant="destructive" className="h-7 px-2" disabled={saving} onClick={() => void endSeries()}>Encerrar</Button>
                            <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={() => { setConfirmEnd(false); setEndPlan(null); }}>Voltar</Button>
                        </div>
                    </div>
                ) : (
                    <button type="button" className="focus-ring mt-1 block rounded-[var(--radius-control)] ds-type-label text-muted-foreground underline-offset-4 hover:underline disabled:opacity-60" disabled={saving} onClick={() => void planEnd()}>
                        Encerrar horário fixo
                    </button>
                )
            )}
            <UndoAttendanceDialog charge={undoCharge} onClose={() => setUndoCharge(null)} onConfirm={() => { setUndoCharge(null); void mark(null); }} />
        </article>
        </details>
    );
}
