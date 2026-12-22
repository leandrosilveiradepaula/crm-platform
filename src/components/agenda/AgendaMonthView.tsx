'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { CalendarX2, ChevronLeft, ChevronRight, Info, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import type { AgendaMonth } from '@/app/(dashboard)/agenda/actions';
import {
    AGENDA_WEEKDAY_SHORT, agendaMonthLabel, agendaMonthStart, agendaServices, agendaUnits, agendaWeekStart, matchesMonthEntry, shiftAgendaMonth, unitUncertain, unlinkedProfessionals,
    type AgendaDay, type AgendaShow,
} from '@/config/agenda';
import { DEFAULT_SCHEDULING_SETTINGS, type SchedulingSettings } from '@/config/scheduling';
import { AgendaFiltersBar, PROFESSIONAL_TONES, VIEW_ICONS, VIEW_LABELS, agendaProfessionalOptions, useAgendaFilters } from '@/components/agenda/AgendaFilters';
import { BillingReviewLink } from '@/components/agenda/BillingReviewLink';

const monthHref = (month: string) => `/agenda?mes=${month}`;
const dayHref = (date: string, view: 'day' | 'week' = 'day') => `/agenda?semana=${date}${view === 'week' ? '&ver=semana' : `&dia=${date}`}`;
/** Monday first, like the week. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

interface DayCount { booked: number; single_date: number; every_week: number; free: number; uncertain: number }
const emptyCount = (): DayCount => ({ booked: 0, single_date: 0, every_week: 0, free: 0, uncertain: 0 });

/**
 * The month of the agenda: per day, how many times are booked and how many
 * are free (only this date or every week), with the same filters as the day
 * and week. A day opens that day, one column per professional.
 */
export function AgendaMonthView({ month }: { month: AgendaMonth }) {
    const settings: SchedulingSettings = useMemo(() => ({ ...DEFAULT_SCHEDULING_SETTINGS, ...month.settings }), [month.settings]);
    const now = Date.parse(month.serverNow);
    const entries = useMemo(() => month.entries ?? [], [month.entries]);
    const { filters, setFilters, show, setShow } = useAgendaFilters();

    // Records carry the unit and service; the free time is matched by the professional's.
    const records = useMemo(() => entries.filter((entry) => entry.kind === 'booked')
        .map((entry) => ({ unit: entry.unit, serviceName: entry.service || '' })), [entries]);
    const professionals = useMemo(() => agendaProfessionalOptions(settings, []), [settings]);
    const units = useMemo(() => agendaUnits(settings, records), [settings, records]);
    const services = useMemo(() => agendaServices(settings, records), [settings, records]);
    const toneOf = (key: string) => PROFESSIONAL_TONES[Math.max(0, professionals.findIndex((item) => item.key === key)) % PROFESSIONAL_TONES.length];

    const perDay = useMemo(() => {
        const map = new Map<string, DayCount>();
        for (const entry of entries) {
            if (!matchesMonthEntry(entry, settings, filters)) continue;
            const count = map.get(entry.date) ?? emptyCount();
            // Under the unit filter, a time whose unit is unknown is not counted (it would count in every unit).
            if (unitUncertain(entry, settings, filters)) count.uncertain += 1;
            else count[entry.kind as keyof DayCount] += 1;
            map.set(entry.date, count);
        }
        return map;
    }, [entries, settings, filters]);
    const inMonth = (day: AgendaDay) => day.date.startsWith(month.month);
    const totals = month.days.filter(inMonth).reduce((sum, day) => {
        const count = perDay.get(day.date);
        if (count) { sum.booked += count.booked; sum.single_date += count.single_date; sum.every_week += count.every_week; sum.uncertain += count.uncertain; }
        return sum;
    }, { booked: 0, single_date: 0, every_week: 0, uncertain: 0 });
    const notes = { uncertain: totals.uncertain, unlinked: unlinkedProfessionals(settings), truncated: month.truncated };
    // Weekdays with anything to show in this month (open, or with something booked).
    const weekdays = WEEK_ORDER.filter((weekday) => month.days.some((day) => day.weekday === weekday && (day.open || perDay.has(day.date))));
    const weeks: AgendaDay[][] = [];
    for (let index = 0; index < month.days.length; index += 7) weeks.push(month.days.slice(index, index + 7));

    const thisMonth = agendaMonthStart(now, settings.timeZone);
    const today = agendaWeekStart(now, settings.timeZone);
    const firstOfMonth = `${month.month}-01`;
    const goTo = month.month === thisMonth ? today : firstOfMonth;
    const allBooked = month.entries === null ? null : month.entries.filter((entry) => entry.kind === 'booked' && entry.date.startsWith(month.month)).length;

    return (
        <>
            <PageHeader title="Agenda" description={`${agendaMonthLabel(month.month)} · total do mês: ${allBooked === null ? 'indisponível' : `${allBooked} ${allBooked === 1 ? 'horário marcado' : 'horários marcados'}`}`}>
                <div className="flex flex-wrap items-center gap-2">
                    <BillingReviewLink />
                    <Button asChild variant="outline" size="sm"><Link href="/minha-agenda"><UserRound className="h-4 w-4" /> Dia do profissional</Link></Button>
                    <nav aria-label="Meses" className="flex items-center gap-1">
                        <Button asChild variant="outline" size="icon-sm"><Link href={monthHref(shiftAgendaMonth(month.month, -1))} aria-label="Mês anterior"><ChevronLeft className="h-4 w-4" /></Link></Button>
                        <Button asChild variant={month.month === thisMonth ? 'default' : 'outline'} size="sm"><Link href={monthHref(thisMonth)} aria-current={month.month === thisMonth ? 'page' : undefined}>Este mês</Link></Button>
                        <Button asChild variant="outline" size="icon-sm"><Link href={monthHref(shiftAgendaMonth(month.month, 1))} aria-label="Próximo mês"><ChevronRight className="h-4 w-4" /></Link></Button>
                    </nav>
                </div>
            </PageHeader>

            {month.source === 'clinica_total' && (
                <p role="note" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border bg-card px-3 py-2 ds-type-label text-muted-foreground">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Agenda lida do Clínica Total, a agenda oficial. Toque em um dia para ver os horários de cada profissional.</span>
                </p>
            )}

            <AgendaFiltersBar professionals={professionals} units={units} services={services} filters={filters} setFilters={setFilters} show={show} setShow={setShow}
                counts={month.entries === null ? { booked: null, single_date: null, every_week: null } : totals}
                scopeLabel={`o mês de ${agendaMonthLabel(month.month)}`} filtersLoaded={month.entries !== null}
                view="month" toneOf={toneOf} notes={notes} views={[
                    { value: 'day', label: VIEW_LABELS.day, Icon: VIEW_ICONS.day, href: dayHref(goTo) },
                    { value: 'week', label: VIEW_LABELS.week, Icon: VIEW_ICONS.week, href: dayHref(goTo, 'week') },
                    { value: 'month', label: VIEW_LABELS.month, Icon: VIEW_ICONS.month },
                ]} />

            {month.entries === null && (
                <p role="status" className="rounded-[var(--radius-control)] border border-destructive bg-destructive-subtle px-3 py-2 ds-type-label text-destructive-readable">
                    A agenda não respondeu agora. Tente de novo em instantes.
                </p>
            )}

            {/* Computer and tablet: the calendar of the month. */}
            <div data-qa-region="agenda-month" role="grid" aria-label={`Agenda de ${agendaMonthLabel(month.month)}`}
                className="hidden overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)] md:block">
                <div role="row" className="grid border-b border-border bg-muted/50" style={{ gridTemplateColumns: `repeat(${weekdays.length}, minmax(0, 1fr))` }}>
                    {weekdays.map((weekday) => (
                        <div key={weekday} role="columnheader" className="px-3 py-2 ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">{AGENDA_WEEKDAY_SHORT[weekday]}</div>
                    ))}
                </div>
                {weeks.map((week) => (
                    <div key={week[0].date} role="row" className="grid border-b border-border last:border-b-0" style={{ gridTemplateColumns: `repeat(${weekdays.length}, minmax(0, 1fr))` }}>
                        {weekdays.map((weekday) => {
                            const day = week.find((item) => item.weekday === weekday)!;
                            return (
                                <div key={day.date} role="gridcell" className="min-h-28 border-r border-border last:border-r-0">
                                    <MonthDay day={day} count={perDay.get(day.date)} show={show} outside={!inMonth(day)} past={day.to <= now} />
                                </div>
                            );
                        })}
                    </div>
                ))}
            </div>

            {/* Phone: one line per day of the month. */}
            <ol data-qa-region="agenda-month-list" aria-label={`Agenda de ${agendaMonthLabel(month.month)}`} className="space-y-2 md:hidden">
                {month.days.filter((day) => inMonth(day) && (day.open || perDay.has(day.date))).map((day) => (
                    <li key={day.date} className="overflow-hidden rounded-[var(--radius-control)] border border-border bg-card">
                        <MonthDay day={day} count={perDay.get(day.date)} show={show} outside={false} past={day.to <= now} row />
                    </li>
                ))}
                {!month.days.some((day) => inMonth(day) && day.open) && (
                    <li className="flex items-center justify-center gap-2 rounded-[var(--radius-panel)] border border-dashed border-border p-8 ds-type-body text-muted-foreground">
                        <CalendarX2 aria-hidden="true" className="h-5 w-5" /> Nenhum dia de atendimento neste mês.
                    </li>
                )}
            </ol>
        </>
    );
}

const LINES: { kind: Exclude<keyof DayCount, 'free'>; dot: string | null; text: (count: number) => string; tone: string }[] = [
    { kind: 'booked', dot: null, text: (count) => `${count} ${count === 1 ? 'marcado' : 'marcados'}`, tone: 'text-foreground' },
    { kind: 'single_date', dot: 'bg-warning', text: (count) => `${count} ${count === 1 ? 'vaga' : 'vagas'} só nesta data`, tone: 'text-warning-readable font-medium' },
    { kind: 'every_week', dot: 'bg-success', text: (count) => `${count} ${count === 1 ? 'livre' : 'livres'} toda semana`, tone: 'text-success-readable font-medium' },
];

function MonthDay({ day, count, show, outside, past, row = false }: { day: AgendaDay; count?: DayCount; show: AgendaShow; outside: boolean; past: boolean; row?: boolean }) {
    const lines = LINES.filter((line) => (show === 'all' || show === line.kind) && (count?.[line.kind] ?? 0) > 0);
    const free = show === 'all' ? count?.free ?? 0 : 0;
    const number = Number(day.date.slice(8));
    const label = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day.date}T12:00:00Z`));
    return (
        <Link href={dayHref(day.date)} aria-label={`${label}: ${lines.map((line) => line.text(count![line.kind])).join(', ') || (day.open ? 'nada' : 'fechado')}`}
            className={`focus-ring flex h-full gap-1 p-2 transition-colors hover:bg-muted/60 ${row ? 'items-center justify-between' : 'flex-col'} ${outside ? 'opacity-45' : ''} ${past && !outside ? 'bg-muted/30' : ''}`}>
            <span className={`flex items-center gap-1.5 ${row ? 'min-w-20' : ''}`}>
                {row && <span className="ds-type-label font-semibold uppercase text-muted-foreground">{AGENDA_WEEKDAY_SHORT[day.weekday]}</span>}
                <span className={`inline-flex size-7 items-center justify-center rounded-full ds-type-body font-semibold ${day.isToday ? 'bg-primary text-primary-foreground' : 'text-foreground'}`}>{number}</span>
            </span>
            <span className={`flex min-w-0 flex-col gap-0.5 ds-type-label ${row ? 'items-end text-right' : ''}`}>
                {lines.map((line) => (
                    <span key={line.kind} className={`inline-flex items-center gap-1.5 ${line.tone}`}>
                        {line.dot && <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${line.dot}`} />}
                        <span className="truncate">{line.text(count![line.kind])}</span>
                    </span>
                ))}
                {free > 0 && <span className="text-muted-foreground">{free} {free === 1 ? 'vaga' : 'vagas'}</span>}
                {!lines.length && !free && <span className="text-muted-foreground">{day.open ? '—' : 'Fechado'}</span>}
            </span>
        </Link>
    );
}
