/**
 * "Fechar horário": a period in which a professional does not attend
 * (personal reason, holidays, a course...). A closed period is never offered
 * as a free time, by the team or by the assistant, whatever the official
 * agenda: in the CRM agenda it counts as taken; with the Clínica Total the
 * free slots read from there are cut in the CRM (nothing is written there).
 * Pure helpers only.
 */

import { zonedParts, zonedTimeToUtc, type BusyPeriod } from './scheduling';

export { DEFAULT_BLOCK_REASONS, sanitizeBlockReasons } from './scheduling';

export const AGENDA_BLOCK_LIMITS = Object.freeze({
    note: 300,
    /** Longest period closed at once. */
    maxDays: 366,
    /** How far ahead a period may start. */
    maxDaysAhead: 730,
    /** Patients listed per closed period in the warning. */
    conflicts: 50,
});

/** A patient already booked inside a period when it was closed. */
export interface AgendaBlockConflict { appointmentId: string | null; start: string; name: string; leadId: string | null }

/** What the team sees of a closed period. `note` only reaches people linked to the professional. */
export interface AgendaBlockView {
    id: string;
    professionalId: string;
    professionalName: string;
    start: string;
    end: string;
    allDay: boolean;
    reason: string | null;
    note: string | null;
    conflicts: AgendaBlockConflict[];
    conflictsResolved: boolean;
}

/** The parts of a closed period that matter for free time. */
export type BlockPeriod = Pick<AgendaBlockView, 'professionalId' | 'start' | 'end'>;

export function blocksAsBusy(blocks: readonly BlockPeriod[]): BusyPeriod[] {
    return blocks.map((block) => ({ professionalId: block.professionalId, start: block.start, end: block.end }));
}

const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
    Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);

/** Whether a time of a professional falls (even partly) in a closed period. */
export function isBlocked(blocks: readonly BlockPeriod[], item: { professionalId: string | null | undefined; start: string; end: string }): boolean {
    return Boolean(item.professionalId) && blocks.some((block) => block.professionalId === item.professionalId && overlaps(block, item));
}

/**
 * Free slots read from an external agenda without the ones that touch a
 * closed period: a slot is booked whole, so a partly closed one is not free.
 */
export function withoutBlocked<T extends { professionalId: string; start: string; end: string }>(windows: readonly T[], blocks: readonly BlockPeriod[]): T[] {
    if (!blocks.length) return [...windows];
    return windows.filter((window) => !isBlocked(blocks, window));
}

/** Appointments of the professional inside the period that are still booked. */
export function conflictsOf(
    appointments: readonly { id?: string | null; start: string; end: string; status: string; professionalId?: string | null; leadId?: string | null; leadName?: string | null }[],
    period: BlockPeriod,
): AgendaBlockConflict[] {
    return appointments
        .filter((item) => item.status === 'confirmed' && (item.professionalId ?? null) === period.professionalId && overlaps(item, period))
        .sort((a, b) => a.start.localeCompare(b.start))
        .slice(0, AGENDA_BLOCK_LIMITS.conflicts)
        .map((item) => ({
            appointmentId: item.id && /^[0-9a-f-]{36}$/i.test(item.id) ? item.id : null,
            start: item.start,
            name: (item.leadName || '').trim().slice(0, 80) || 'Paciente',
            leadId: item.leadId ?? null,
        }));
}

/** Conflicts saved with a period, read back safely. */
export function cleanConflicts(input: unknown): AgendaBlockConflict[] {
    if (!Array.isArray(input)) return [];
    const result: AgendaBlockConflict[] = [];
    for (const value of input.slice(0, AGENDA_BLOCK_LIMITS.conflicts)) {
        if (!value || typeof value !== 'object') continue;
        const row = value as Record<string, unknown>;
        if (typeof row.start !== 'string' || !Number.isFinite(Date.parse(row.start))) continue;
        result.push({
            appointmentId: typeof row.appointmentId === 'string' ? row.appointmentId : null,
            start: row.start,
            name: typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 80) : 'Paciente',
            leadId: typeof row.leadId === 'string' ? row.leadId : null,
        });
    }
    return result;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function validDate(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function nextDate(value: string): string {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export interface AgendaBlockInput {
    /** First day, YYYY-MM-DD. */
    fromDate: string;
    /** Last day, YYYY-MM-DD (same as fromDate for one day). */
    toDate: string;
    /** Whole days, or from `fromTime` on the first day to `toTime` on the last day. */
    allDay: boolean;
    fromTime?: string | null;
    toTime?: string | null;
    reason?: string | null;
    note?: string | null;
}

/**
 * The instants of a period typed by the professional, in the clinic's time
 * zone, or the message to show. The period must end after now and start at
 * most two years ahead; the reason must be one of the list (or none).
 */
export function parseBlockInput(input: unknown, options: { timeZone: string; reasons: readonly string[]; now: number }):
    { ok: true; start: string; end: string; allDay: boolean; reason: string | null; note: string | null } | { ok: false; message: string } {
    const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (!validDate(raw.fromDate) || !validDate(raw.toDate)) return { ok: false, message: 'Escolha as datas.' };
    if (raw.toDate < raw.fromDate) return { ok: false, message: 'O último dia vem antes do primeiro.' };
    const allDay = raw.allDay === true;
    const [fy, fm, fd] = raw.fromDate.split('-').map(Number);
    let start: number;
    let end: number;
    if (allDay) {
        const [ny, nm, nd] = nextDate(raw.toDate).split('-').map(Number);
        start = zonedTimeToUtc(fy, fm, fd, 0, 0, options.timeZone);
        end = zonedTimeToUtc(ny, nm, nd, 0, 0, options.timeZone);
    } else {
        if (typeof raw.fromTime !== 'string' || !TIME.test(raw.fromTime) || typeof raw.toTime !== 'string' || !TIME.test(raw.toTime)) {
            return { ok: false, message: 'Escolha a hora de início e de fim.' };
        }
        const [ty, tm, td] = raw.toDate.split('-').map(Number);
        start = zonedTimeToUtc(fy, fm, fd, Number(raw.fromTime.slice(0, 2)), Number(raw.fromTime.slice(3)), options.timeZone);
        end = zonedTimeToUtc(ty, tm, td, Number(raw.toTime.slice(0, 2)), Number(raw.toTime.slice(3)), options.timeZone);
    }
    if (!(end > start)) return { ok: false, message: 'A hora de fim precisa ser depois do início.' };
    if (end - start > AGENDA_BLOCK_LIMITS.maxDays * 86_400_000) return { ok: false, message: 'Feche no máximo um ano de cada vez.' };
    if (end <= options.now) return { ok: false, message: 'Esse período já passou.' };
    if (start > options.now + AGENDA_BLOCK_LIMITS.maxDaysAhead * 86_400_000) return { ok: false, message: 'Escolha uma data mais próxima.' };
    let reason: string | null = null;
    if (typeof raw.reason === 'string' && raw.reason.trim()) {
        reason = options.reasons.find((item) => item === raw.reason) ?? null;
        if (!reason) return { ok: false, message: 'Escolha um motivo da lista.' };
    }
    const note = typeof raw.note === 'string'
        ? raw.note.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim().slice(0, AGENDA_BLOCK_LIMITS.note) || null
        : null;
    return { ok: true, start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay, reason, note };
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Plain label of a period: "qui 10/12, 14:00 às 18:00", "qui 10/12, dia inteiro",
 * "24/12 a 02/01, dias inteiros" or "10/12 14:00 a 11/12 12:00".
 */
export function blockPeriodLabel(block: Pick<AgendaBlockView, 'start' | 'end' | 'allDay'>, timeZone: string): string {
    const weekdays = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    const from = zonedParts(Date.parse(block.start), timeZone);
    // The end is exclusive: a whole day ends at midnight of the next one.
    const to = zonedParts(Date.parse(block.end) - (block.allDay ? 1 : 0), timeZone);
    const day = (value: typeof from) => `${pad(value.day)}/${pad(value.month)}`;
    const weekday = (value: typeof from) => weekdays[new Date(Date.UTC(value.year, value.month - 1, value.day)).getUTCDay()];
    const time = (value: typeof from) => `${pad(value.hour)}:${pad(value.minute)}`;
    const sameDay = from.year === to.year && from.month === to.month && from.day === to.day;
    if (block.allDay) return sameDay ? `${weekday(from)} ${day(from)}, dia inteiro` : `${day(from)} a ${day(to)}, dias inteiros`;
    if (sameDay) return `${weekday(from)} ${day(from)}, ${time(from)} às ${time(to)}`;
    return `${day(from)} ${time(from)} a ${day(to)} ${time(to)}`;
}

/** "qui 10/12 14:00" for one patient of the warning. */
export function conflictLabel(start: string, timeZone: string): string {
    const weekdays = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    const at = zonedParts(Date.parse(start), timeZone);
    return `${weekdays[new Date(Date.UTC(at.year, at.month - 1, at.day)).getUTCDay()]} ${pad(at.day)}/${pad(at.month)} ${pad(at.hour)}:${pad(at.minute)}`;
}
