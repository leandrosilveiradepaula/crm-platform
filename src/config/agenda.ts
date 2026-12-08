/**
 * The Agenda screen: one week of the organization's agenda, per
 * professional, with booked appointments and the free windows the team and
 * the assistant can offer. Pure functions over the scheduling settings and
 * the appointments the server loaded for the caller's organization.
 */

import { professionalHours, zonedParts, zonedTimeToUtc, type AppointmentView, type SchedulingSettings, type SlotKind } from './scheduling';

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
export function agendaDays(weekStart: string, settings: Pick<SchedulingSettings, 'timeZone' | 'hours'> & { professionals?: Pick<SchedulingSettings['professionals'][number], 'hours'>[] }, now: number): AgendaDay[] {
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
            open: (settings.hours[date.getUTCDay()] || []).length > 0 || (settings.professionals ?? []).some((item) => (item.hours?.[date.getUTCDay()] || []).length > 0),
        };
    });
}

/** Instant range of the whole week, for loading appointments. */
export function agendaWeekRange(days: AgendaDay[]): { from: string; to: string } | null {
    if (!days.length) return null;
    return { from: new Date(days[0].from).toISOString(), to: new Date(days[days.length - 1].to).toISOString() };
}

export type AgendaAppointment = AppointmentView & { leadId: string | null; leadName: string | null; professionalId?: string | null };

export interface FreeWindow {
    professionalId: string; professionalName: string; start: string; end: string;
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
export function freeWindows(settings: SchedulingSettings, day: AgendaDay, appointments: readonly AgendaAppointment[], now: number): FreeWindow[] {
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
export function agendaItems(settings: SchedulingSettings, day: AgendaDay, appointments: readonly AgendaAppointment[], options: { now: number; showFree: boolean; professionals?: ReadonlySet<string> | null; free?: readonly FreeWindow[] | null }): AgendaItem[] {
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
            ? options.free.filter((window) => { const at = Date.parse(window.start); return at >= day.from && at < day.to; })
            : freeWindows(settings, day, inDay, options.now);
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

/** Days shown: the open ones, plus any closed day that still has an appointment. */
export function visibleAgendaDays(days: AgendaDay[], appointments: readonly AgendaAppointment[]): AgendaDay[] {
    return days.filter((day) => day.open || appointments.some((item) => {
        const at = Date.parse(item.start);
        return item.status === 'confirmed' && at >= day.from && at < day.to;
    }));
}
