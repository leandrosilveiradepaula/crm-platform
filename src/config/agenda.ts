/**
 * The Agenda screen: one week of the organization's agenda, per
 * professional, with booked appointments and the free windows the team and
 * the assistant can offer. Pure functions over the scheduling settings and
 * the appointments the server loaded for the caller's organization.
 */

import { withoutBlocked, type BlockPeriod } from './agenda-blocks';
import { professionalHours, seriesHolesIn, zonedParts, zonedTimeToUtc, type AppointmentView, type SchedulingSettings, type SlotKind, type WeeklySeries } from './scheduling';

export interface AgendaDay {
    /** Local calendar date, YYYY-MM-DD. */
    date: string;
    weekday: number;
    isToday: boolean;
    /** Start and end (exclusive) instants of the local day. */
    from: number;
    to: number;
    open: boolean;
}

const pad = (value: number) => String(value).padStart(2, '0');
const isoDate = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

/** Parses YYYY-MM-DD into its parts; null for anything else. */
export function parseAgendaDate(value: unknown): { year: number; month: number; day: number } | null {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return { year, month, day };
}

/** Monday of the week that holds `date` (or today, in the time zone), as YYYY-MM-DD. */
export function agendaWeekStart(now: number, timeZone: string, requested?: unknown): string {
    const parsed = parseAgendaDate(requested);
    const base = parsed ?? zonedParts(now, timeZone);
    const date = new Date(Date.UTC(base.year, base.month - 1, base.day));
    const shift = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - shift);
    return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** The week start `weeks` weeks away. */
export function shiftAgendaWeek(weekStart: string, weeks: number): string {
    const parsed = parseAgendaDate(weekStart);
    if (!parsed) return weekStart;
    const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + weeks * 7));
    return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Seven local days from the week start, with their instants and whether the organization opens. */
export function agendaDays(weekStart: string, settings: Pick<SchedulingSettings, 'timeZone' | 'hours'> & { placeHours?: SchedulingSettings['placeHours']; professionals?: Pick<SchedulingSettings['professionals'][number], 'hours' | 'placeHours'>[] }, now: number): AgendaDay[] {
    const parsed = parseAgendaDate(weekStart);
    if (!parsed) return [];
    const today = zonedParts(now, settings.timeZone);
    const todayKey = isoDate(today.year, today.month, today.day);
    return Array.from({ length: 7 }, (_, offset) => {
        const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + offset));
        const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
        const next = new Date(Date.UTC(year, month - 1, day + 1));
        const key = isoDate(year, month, day);
        return {
            date: key,
            weekday: date.getUTCDay(),
            isToday: key === todayKey,
            from: zonedTimeToUtc(year, month, day, 0, 0, settings.timeZone),
            to: zonedTimeToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, settings.timeZone),
            open: [settings.hours, settings.placeHours?.office].some((week) => (week?.[date.getUTCDay()] || []).length > 0)
                || (settings.professionals ?? []).some((item) => [item.hours, item.placeHours?.online, item.placeHours?.office].some((week) => (week?.[date.getUTCDay()] || []).length > 0)),
        };
    });
}

/** Instant range of the whole week, for loading appointments. */
export function agendaWeekRange(days: AgendaDay[]): { from: string; to: string } | null {
    if (!days.length) return null;
    return { from: new Date(days[0].from).toISOString(), to: new Date(days[days.length - 1].to).toISOString() };
}

export type AgendaAppointment = AppointmentView & {
    leadId: string | null; leadName: string | null; professionalId?: string | null;
    /** Under 18 on the day of the session, without the guardian's written authorization. */
    minorPending?: boolean;
};

export interface FreeWindow {
    professionalId: string; professionalName: string; start: string; end: string;
    /** Branch where the time is, when the external agenda says it. */
    unit?: string | null;
    /** Set when the agenda can tell: a one-off hole (only this date) or free every week. */
    kind?: SlotKind;
}

export type AgendaItem =
    | { kind: 'appointment'; start: string; end: string; professionalKey: string; appointment: AgendaAppointment }
    | { kind: 'free'; start: string; end: string; professionalKey: string; window: FreeWindow };

/** Professionals are matched by id when the record has it, else by name (older records). */
export const professionalKeyOf = (item: { professionalId?: string | null; professionalName: string }, settings: Pick<SchedulingSettings, 'professionals'>): string =>
    item.professionalId || settings.professionals.find((professional) => professional.name === item.professionalName)?.id || `name:${item.professionalName}`;

/**
 * Free windows of each professional inside the opening hours of a day, from
 * `now` on, without booked appointments, and long enough for their shortest
 * service. Consecutive free time is one window, not one slot per service.
 */
export function freeWindows(settings: SchedulingSettings, day: AgendaDay, appointments: readonly AgendaAppointment[], now: number, blocks: readonly BlockPeriod[] = []): FreeWindow[] {
    const parsed = parseAgendaDate(day.date);
    if (!parsed) return [];
    const windows: FreeWindow[] = [];
    for (const professional of settings.professionals) {
        const durations = settings.services.filter((service) => professional.serviceIds.includes(service.id)).map((service) => service.durationMinutes);
        if (!durations.length) continue;
        const minimum = Math.min(...durations) * 60_000;
        const taken = appointments
            .filter((item) => item.status === 'confirmed' && professionalKeyOf(item, settings) === professional.id)
            .map((item) => ({ start: Date.parse(item.start), end: Date.parse(item.end) }))
            // A period the professional closed is never free.
            .concat(blocks.filter((block) => block.professionalId === professional.id).map((block) => ({ start: Date.parse(block.start), end: Date.parse(block.end) })))
            .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end))
            .sort((a, b) => a.start - b.start);
        for (const interval of professionalHours(settings, professional)[day.weekday] || []) {
            // Free time that starts now is offered from the next 5-minute mark.
            let cursor = Math.max(Math.ceil(now / 300_000) * 300_000, zonedTimeToUtc(parsed.year, parsed.month, parsed.day, Number(interval.start.slice(0, 2)), Number(interval.start.slice(3)), settings.timeZone));
            const close = zonedTimeToUtc(parsed.year, parsed.month, parsed.day, Number(interval.end.slice(0, 2)), Number(interval.end.slice(3)), settings.timeZone);
            for (const busy of [...taken, { start: close, end: close }]) {
                if (busy.end <= cursor) continue;
                const end = Math.min(busy.start, close);
                if (end - cursor >= minimum) {
                    windows.push({ professionalId: professional.id, professionalName: professional.name, start: new Date(cursor).toISOString(), end: new Date(end).toISOString() });
                }
                cursor = Math.max(cursor, busy.end);
                if (cursor >= close) break;
            }
        }
    }
    return windows;
}

/** Everything of one day, in start order: confirmed appointments and, when asked, free windows. */
export function agendaItems(settings: SchedulingSettings, day: AgendaDay, appointments: readonly AgendaAppointment[], options: { now: number; showFree: boolean; professionals?: ReadonlySet<string> | null; free?: readonly FreeWindow[] | null; blocks?: readonly BlockPeriod[] }): AgendaItem[] {
    const inDay = appointments.filter((item) => {
        const at = Date.parse(item.start);
        return item.status === 'confirmed' && at >= day.from && at < day.to;
    });
    const keep = (key: string) => !options.professionals || options.professionals.has(key);
    const items: AgendaItem[] = inDay
        .map((appointment) => ({ kind: 'appointment' as const, start: appointment.start, end: appointment.end, professionalKey: professionalKeyOf(appointment, settings), appointment }))
        .filter((item) => keep(item.professionalKey));
    if (options.showFree) {
        // Free slots read from an external agenda replace the ones computed from the opening hours.
        const windows = options.free
            ? withoutBlocked(options.free.filter((window) => { const at = Date.parse(window.start); return at >= day.from && at < day.to; }), options.blocks ?? [])
            : freeWindows(settings, day, inDay, options.now, options.blocks ?? []);
        for (const window of windows) {
            if (keep(window.professionalId)) items.push({ kind: 'free', start: window.start, end: window.end, professionalKey: window.professionalId, window });
        }
    }
    return items.sort((a, b) => a.start.localeCompare(b.start) || a.kind.localeCompare(b.kind));
}

/** Short label of the week, e.g. "1 a 7 de dez." or "29 de nov. a 5 de dez.". */
export function agendaWeekLabel(days: AgendaDay[]): string {
    if (!days.length) return '';
    const first = parseAgendaDate(days[0].date)!;
    const last = parseAgendaDate(days[days.length - 1].date)!;
    const month = (value: { year: number; month: number; day: number }) =>
        new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(value.year, value.month - 1, value.day)));
    if (first.month === last.month) return `${first.day} a ${last.day} de ${month(last)}`;
    return `${first.day} de ${month(first)} a ${last.day} de ${month(last)}`;
}

export const AGENDA_WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

/** Open days and closed days with a confirmed appointment or an externally supplied free slot. */
export function visibleAgendaDays(days: AgendaDay[], appointments: readonly AgendaAppointment[], free?: readonly Pick<FreeWindow, 'start'>[] | null): AgendaDay[] {
    return days.filter((day) => day.open || appointments.some((item) => {
        const at = Date.parse(item.start);
        return item.status === 'confirmed' && at >= day.from && at < day.to;
    }) || (free ?? []).some((item) => {
        const at = Date.parse(item.start);
        return at >= day.from && at < day.to;
    }));
}

// ── Filters of the Agenda screen ────────────────────────────────────────────

/** What the team narrows the agenda to: one professional, one unit, one service (null: all). */
export interface AgendaFilters {
    professional: string | null;
    unit: string | null;
    /** Service name: appointments carry only the name; free time is matched by the professional's services. */
    service: string | null;
}
export const NO_AGENDA_FILTERS: AgendaFilters = Object.freeze({ professional: null, unit: null, service: null });

/** What the day or week shows: everything, only booked times, or only one kind of free time. */
export type AgendaShow = 'all' | 'booked' | SlotKind;

const same = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }) === 0;

const SERVICE_STOP_WORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'com']);
const serviceWords = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !SERVICE_STOP_WORDS.has(word));

/**
 * The service of the settings a name read from an appointment stands for.
 * The Clínica Total writes names its own way ("PSICOTERAPIA INDIVIDUAL
 * ADULTO" for "Psicoterapia individual"): the same name; else the service
 * whose words are all in the name, the one with most words ("Avaliação de
 * ambientoterapia" wins over "Ambientoterapia"); else the only service that
 * holds every word of the name. Null when none or several fit.
 */
export function settingsServiceOf(services: readonly { name: string }[], name: string): string | null {
    const exact = services.find((item) => same(item.name, name));
    if (exact) return exact.name;
    const words = serviceWords(name);
    if (!words.length) return null;
    let best: { name: string; size: number } | null = null;
    let tie = false;
    for (const item of services) {
        const own = serviceWords(item.name);
        if (!own.length || !own.every((word) => words.includes(word))) continue;
        if (!best || own.length > best.size) { best = { name: item.name, size: own.length }; tie = false; }
        else if (own.length === best.size) tie = true;
    }
    if (best) return tie ? null : best.name;
    const holding = services.filter((item) => { const own = serviceWords(item.name); return words.every((word) => own.includes(word)); });
    return holding.length === 1 ? holding[0].name : null;
}

/**
 * Whether the unit of a time is unknown under the unit filter: it has no unit
 * of its own (the Clínica Total does not say it) and its professional attends
 * in more than one unit. Such times are shown but counted apart, so the same
 * free time is not counted as a vacancy in two units.
 */
export function unitUncertain(entry: { professionalKey: string; unit?: string | null }, settings: Pick<SchedulingSettings, 'professionals'> & { units?: readonly { name: string }[] }, filters: Pick<AgendaFilters, 'unit'>): boolean {
    if (!filters.unit || settingsUnitOf(settings, entry.unit)) return false;
    const professional = settings.professionals.find((item) => item.id === entry.professionalKey);
    return (professional?.units.length ?? 0) > 1;
}

/**
 * Professionals without a link to the external agenda: while the Clínica
 * Total is the official agenda, their times never show up.
 */
export function unlinkedProfessionals(settings: Pick<SchedulingSettings, 'provider' | 'professionals'>): { id: string; name: string }[] {
    if (settings.provider !== 'clinica_total') return [];
    return settings.professionals.filter((item) => !item.clinicaTotalId).map((item) => ({ id: item.id, name: item.name }));
}

const unitKey = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The unit of the settings a unit name read from a record stands for, by
 * letters only ("ZONASUL" is "Zona Sul"). Null when it is none of them: the
 * Clínica Total may name a branch the clinic does not use as a unit.
 */
export function settingsUnitOf(settings: Pick<SchedulingSettings, 'professionals'> & { units?: readonly { name: string }[] }, name: string | null | undefined): string | null {
    const wanted = unitKey(name || '');
    if (!wanted) return null;
    for (const unit of [...(settings.units ?? []).map((item) => item.name), ...settings.professionals.flatMap((item) => item.units)]) {
        if (unitKey(unit) === wanted) return unit;
    }
    return null;
}

/** Units to filter by: those of the professionals, plus any found only on appointments. */
export function agendaUnits(settings: Pick<SchedulingSettings, 'professionals'> & { units?: readonly { name: string }[] }, appointments: readonly { unit?: string | null }[]): string[] {
    const names: string[] = [];
    // Units named only on records count when they are one of the settings ("ZONASUL"); other branch names are left out.
    for (const name of [...(settings.units ?? []).map((item) => item.name), ...settings.professionals.flatMap((item) => item.units), ...appointments.map((item) => settingsUnitOf(settings, item.unit) ?? '')]) {
        const trimmed = name.trim();
        if (trimmed && !names.some((item) => same(item, trimmed))) names.push(trimmed);
    }
    return names.sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Services to filter by: those of the settings, plus any found only on appointments (e.g. read from the Clínica Total). */
export function agendaServices(settings: Pick<SchedulingSettings, 'services'>, appointments: readonly { serviceName: string }[]): string[] {
    const names: string[] = [];
    for (const name of [...settings.services.map((item) => item.name), ...appointments.map((item) => settingsServiceOf(settings.services, item.serviceName || '') ?? item.serviceName)]) {
        const trimmed = (name || '').trim();
        if (trimmed && !names.some((item) => same(item, trimmed))) names.push(trimmed);
    }
    return names.sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/**
 * Whether an item of the agenda passes the filters. An appointment is
 * matched by its own unit and service (its professional's units when it has
 * no unit); free time by what the professional attends.
 */
export function matchesAgendaFilters(item: AgendaItem, settings: FilterSettings, filters: AgendaFilters): boolean {
    return matchesFilterFields(item.kind === 'appointment'
        ? { professionalKey: item.professionalKey, booked: true, unit: item.appointment.unit ?? null, service: item.appointment.serviceName }
        : { professionalKey: item.professionalKey, booked: false, unit: item.window.unit ?? null, service: null }, settings, filters);
}

type FilterSettings = Pick<SchedulingSettings, 'professionals' | 'services'> & { units?: readonly { name: string }[] };

function matchesFilterFields(entry: { professionalKey: string; booked: boolean; unit: string | null; service: string | null }, settings: FilterSettings, filters: AgendaFilters): boolean {
    if (filters.professional && entry.professionalKey !== filters.professional) return false;
    const professional = settings.professionals.find((item) => item.id === entry.professionalKey);
    if (filters.unit) {
        // A unit the clinic does not use (e.g. the main branch name of the Clínica Total) says nothing: the professional's units decide.
        const unit = settingsUnitOf(settings, entry.unit);
        if (unit ? !same(unit, filters.unit) : !professional?.units.some((item) => same(item, filters.unit!))) return false;
    }
    if (filters.service) {
        if (entry.booked) return same(settingsServiceOf(settings.services, entry.service || '') ?? (entry.service || ''), filters.service);
        const service = settings.services.find((item) => same(item.name, filters.service!));
        return Boolean(service && professional?.serviceIds.includes(service.id));
    }
    return true;
}

/**
 * Kind of a free time: the one read from the external agenda, or, in the
 * CRM agenda, "only this date" when a fixed weekly patient skipped it.
 * Undefined when the external agenda cannot tell.
 */
export function freeKindOf(item: Extract<AgendaItem, { kind: 'free' }>, series: readonly WeeklySeries[], timeZone: string, external: boolean): SlotKind | undefined {
    if (external) return item.window.kind;
    const holes = seriesHolesIn([...series], { professionalId: item.window.professionalId, start: Date.parse(item.start), end: Date.parse(item.end) }, timeZone);
    return holes.length ? 'single_date' : 'every_week';
}

/** Whether an item stays under the "Mostrar" choice. */
export function matchesAgendaShow(item: AgendaItem, show: AgendaShow, kindOf: (item: Extract<AgendaItem, { kind: 'free' }>) => SlotKind | undefined): boolean {
    if (show === 'all') return true;
    if (show === 'booked') return item.kind === 'appointment';
    return item.kind === 'free' && kindOf(item) === show;
}

/** Items of one day grouped by professional, in the order of the settings; professionals without items are left out. */
export function agendaColumns(items: readonly AgendaItem[], order: readonly { key: string; name: string }[]): { key: string; name: string; items: AgendaItem[] }[] {
    const columns = order.map((entry) => ({ ...entry, items: items.filter((item) => item.professionalKey === entry.key) }));
    return columns.filter((column) => column.items.length > 0);
}

// ── Month view ──────────────────────────────────────────────────────────────

/** A month, as YYYY-MM: the requested one when valid, else the current month in the time zone. */
export function agendaMonthStart(now: number, timeZone: string, requested?: unknown): string {
    if (typeof requested === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(requested)) return requested;
    const today = zonedParts(now, timeZone);
    return `${today.year}-${pad(today.month)}`;
}

/** The month `months` months away. */
export function shiftAgendaMonth(month: string, months: number): string {
    const [year, number] = month.split('-').map(Number);
    const date = new Date(Date.UTC(year, number - 1 + months, 1));
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}

/** Days of the calendar of a month: whole weeks, Monday first, from the week of day 1 to the week of the last day. */
export function agendaMonthDays(month: string, settings: Parameters<typeof agendaDays>[1], now: number): AgendaDay[] {
    const [year, number] = month.split('-').map(Number);
    const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
    const days: AgendaDay[] = [];
    for (let week = agendaWeekStart(now, settings.timeZone, `${month}-01`); week <= `${month}-${pad(last)}`; week = shiftAgendaWeek(week, 1)) {
        days.push(...agendaDays(week, settings, now));
    }
    return days;
}

/** "dezembro de 2026". */
export function agendaMonthLabel(month: string): string {
    const [year, number] = month.split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, number - 1, 1)));
}

/** One booked time or free time of the month, kept small: the month view only counts them per day. */
export interface AgendaMonthEntry {
    date: string;
    professionalKey: string;
    /** Booked: 'booked'; free: its kind, or 'free' when the agenda cannot tell. */
    kind: 'booked' | SlotKind | 'free';
    /** Of a booked time only. */
    unit: string | null;
    service: string | null;
}

/**
 * Booked and free times of the calendar days, by local date. Free times are
 * the external agenda's (`free`) or, in the CRM agenda, computed from the
 * opening hours, "only this date" when a fixed weekly patient skipped it.
 */
export function agendaMonthEntries(settings: SchedulingSettings, days: readonly AgendaDay[], appointments: readonly AgendaAppointment[],
    options: { now: number; free: readonly FreeWindow[] | null; series: readonly WeeklySeries[]; blocks?: readonly BlockPeriod[] }): AgendaMonthEntry[] {
    const entries: AgendaMonthEntry[] = [];
    for (const day of days) {
        for (const item of agendaItems(settings, day, appointments, { now: options.now, showFree: true, free: options.free, blocks: options.blocks })) {
            entries.push(item.kind === 'appointment'
                ? { date: day.date, professionalKey: item.professionalKey, kind: 'booked', unit: item.appointment.unit ?? null, service: item.appointment.serviceName || null }
                : { date: day.date, professionalKey: item.professionalKey, kind: freeKindOf(item, options.series, settings.timeZone, options.free !== null) ?? 'free', unit: item.window.unit ?? null, service: null });
        }
    }
    return entries;
}

/** Whether an entry of the month passes the filters (same rules as the day and week). */
export function matchesMonthEntry(entry: AgendaMonthEntry, settings: FilterSettings, filters: AgendaFilters): boolean {
    return matchesFilterFields({ professionalKey: entry.professionalKey, booked: entry.kind === 'booked', unit: entry.unit, service: entry.service }, settings, filters);
}
