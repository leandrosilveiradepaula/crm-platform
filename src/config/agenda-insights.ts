/**
 * Agenda follow-ups and indicators: why appointments were cancelled, how
 * full each professional is and how often people miss, and the call task
 * created when someone misses. Pure: the server loads the rows of one
 * organization.
 */
import type { BlockPeriod } from './agenda-blocks';
import { agendaDays, agendaWeekStart, freeWindows, professionalKeyOf, shiftAgendaWeek, type AgendaAppointment } from './agenda';
import { zonedParts, type SchedulingSettings } from './scheduling';

/**
 * Why an appointment was cancelled, in groups: the patient's own reasons,
 * the clinic's or the professional's, and dissatisfaction or giving up.
 * The group says whose side the cancellation is on: a time the clinic or
 * the professional called off never counts against the patient.
 */
export const CLINIC_CHANGE_REASONS = ['Profissional desmarcou', 'Clínica precisou desmarcar'] as const;
export function isClinicChangeReason(reason: unknown): reason is typeof CLINIC_CHANGE_REASONS[number] {
    return CLINIC_CHANGE_REASONS.some((item) => item === reason);
}
export const CANCEL_REASON_GROUPS = [
    { key: 'patient', label: 'Do paciente', reasons: ['Trabalho ou horário', 'Viagem', 'Saúde ou imprevisto', 'Dinheiro', 'Distância ou transporte', 'Esqueceu'] },
    { key: 'clinic', label: 'Da clínica ou do profissional', reasons: CLINIC_CHANGE_REASONS },
    { key: 'dissatisfaction', label: 'Insatisfação ou desistência', reasons: ['Não se adaptou ao profissional', 'Pediu troca de profissional', 'Não viu resultado', 'Desistiu do atendimento', 'Vai procurar outro lugar'] },
    { key: 'other', label: 'Outro', reasons: ['Paciente não disse', 'Outro'] },
] as const;
export type CancelReasonGroup = typeof CANCEL_REASON_GROUPS[number]['key'];
/**
 * Written only by the system when an advance payment lapses. It is not in the
 * groups the team picks from, and the database accepts it for no other actor.
 */
export const CANCEL_REASON_UNPAID = 'Pagamento não confirmado';
export const CANCEL_REASONS: readonly string[] = [...CANCEL_REASON_GROUPS.flatMap((group) => group.reasons), CANCEL_REASON_UNPAID];
export const CANCEL_REASON_UNKNOWN = 'Sem motivo informado';
/** Future dates cancelled when a fixed weekly time ends: not a cancelled session. */
export const CANCEL_REASON_FIXED_END = 'Horário fixo encerrado';
export const LOAD_DAYS = 7;

/** Older names of three reasons (renamed in 20261217000000). */
const LEGACY_CANCEL_REASONS: Readonly<Record<string, string>> = Object.freeze({
    Valor: 'Dinheiro', 'Horário não serve mais': 'Trabalho ou horário', 'Imprevisto ou saúde': 'Saúde ou imprevisto',
});

/** One of the known reasons (older names give the new one), or null. */
export function cleanCancelReason(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const name = LEGACY_CANCEL_REASONS[value] ?? value;
    return CANCEL_REASONS.includes(name) ? name : null;
}

/** Group of a stored reason; null when none was given. */
export function cancelReasonGroup(reason: string | null | undefined): CancelReasonGroup | null {
    const name = cleanCancelReason(reason);
    if (!name) return null;
    if (name === CANCEL_REASON_UNPAID) return 'clinic';
    return CANCEL_REASON_GROUPS.find((group) => (group.reasons as readonly string[]).includes(name))?.key ?? null;
}

/** Reasons the reception picks after talking to someone who missed. */
export const NO_SHOW_REASONS = [
    'Esqueceu', 'Trabalho ou horário', 'Viagem', 'Saúde ou imprevisto', 'Dinheiro', 'Distância ou transporte',
    'Problema na conexão (online)', 'Não quer continuar', 'Não conseguimos falar', 'Outro',
] as const;

export function cleanNoShowReason(value: unknown): string | null {
    return typeof value === 'string' && (NO_SHOW_REASONS as readonly string[]).includes(value) ? value : null;
}

export interface AgendaReportAppointment {
    id: string;
    professional_id: string | null;
    professional_name: string;
    starts_at: string;
    status: string;
    attendance: string | null;
    cancel_reason: string | null;
    cancelled_at?: string | null;
    rescheduled_from: string | null;
}

/**
 * Cancellations made since `since` (all when null) by reason, biggest first;
 * the old time of a reschedule is not a cancellation.
 */
export function cancelReasonCounts(rows: readonly AgendaReportAppointment[], since: string | null = null): { reason: string; count: number }[] {
    const moved = new Set(rows.map((row) => row.rescheduled_from).filter(Boolean));
    const from = since ? Date.parse(since) : -Infinity;
    const counts = new Map<string, number>();
    for (const row of rows) {
        if (row.status !== 'cancelled' || moved.has(row.id) || row.cancel_reason === CANCEL_REASON_FIXED_END) continue;
        if (since && !(Date.parse(row.cancelled_at || row.starts_at) >= from)) continue;
        const reason = cleanCancelReason(row.cancel_reason) || CANCEL_REASON_UNKNOWN;
        counts.set(reason, (counts.get(reason) || 0) + 1);
    }
    return Array.from(counts, ([reason, count]) => ({ reason, count }))
        .sort((a, b) => Number(a.reason === CANCEL_REASON_UNKNOWN) - Number(b.reason === CANCEL_REASON_UNKNOWN) || b.count - a.count || a.reason.localeCompare(b.reason));
}

export interface ProfessionalLoadRow {
    key: string;
    name: string;
    /** Next 7 days, from now. */
    bookedMinutes: number;
    freeMinutes: number;
    occupancy: number | null;
    /** In the report period, among appointments already marked. */
    attended: number;
    noShow: number;
    noShowRate: number | null;
}

const rate = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : null);

/**
 * Per professional: booked and free time in the next 7 days (opening hours
 * of the agenda, from now) and, for the period rows, how many came and missed.
 */
export function professionalLoad(
    settings: SchedulingSettings, upcoming: readonly AgendaAppointment[], period: readonly AgendaReportAppointment[], now: number,
    blocks: readonly BlockPeriod[] = [],
): ProfessionalLoadRow[] {
    const until = now + LOAD_DAYS * 86_400_000;
    const week = agendaWeekStart(now, settings.timeZone);
    const days = [...agendaDays(week, settings, now), ...agendaDays(shiftAgendaWeek(week, 1), settings, now)]
        .filter((day) => day.to > now && day.from < until);
    const rows = new Map<string, ProfessionalLoadRow>();
    const row = (key: string, name: string) => {
        let item = rows.get(key);
        if (!item) { item = { key, name, bookedMinutes: 0, freeMinutes: 0, occupancy: null, attended: 0, noShow: 0, noShowRate: null }; rows.set(key, item); }
        return item;
    };
    for (const professional of settings.professionals) row(professional.id, professional.name);
    for (const day of days) {
        for (const window of freeWindows(settings, day, upcoming, now, blocks)) {
            const start = Date.parse(window.start);
            const end = Math.min(Date.parse(window.end), until);
            if (end > start) row(window.professionalId, window.professionalName).freeMinutes += Math.round((end - start) / 60_000);
        }
    }
    for (const item of upcoming) {
        if (item.status !== 'confirmed') continue;
        const start = Math.max(Date.parse(item.start), now);
        const end = Math.min(Date.parse(item.end), until);
        if (!(end > start)) continue;
        row(professionalKeyOf(item, settings), item.professionalName).bookedMinutes += Math.round((end - start) / 60_000);
    }
    for (const item of period) {
        if (Date.parse(item.starts_at) > now) continue;
        if (item.status !== 'confirmed' || (item.attendance !== 'attended' && item.attendance !== 'no_show')) continue;
        const entry = row(professionalKeyOf({ professionalId: item.professional_id, professionalName: item.professional_name }, settings), item.professional_name);
        if (item.attendance === 'attended') entry.attended += 1; else entry.noShow += 1;
    }
    return Array.from(rows.values())
        .filter((item) => item.bookedMinutes + item.freeMinutes + item.attended + item.noShow > 0 || settings.professionals.some((p) => p.id === item.key))
        .map((item) => ({ ...item, occupancy: rate(item.bookedMinutes, item.bookedMinutes + item.freeMinutes), noShowRate: rate(item.noShow, item.attended + item.noShow) }));
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Title of the call task created when someone misses: "Ligar para remarcar (faltou em 30/11)". */
export function noShowTaskTitle(start: string, timeZone: string): string {
    const day = zonedParts(Date.parse(start), timeZone);
    return `Ligar para remarcar (faltou em ${pad(day.day)}/${pad(day.month)})`;
}

/** The local date after `now`, YYYY-MM-DD, for the task's due date. */
export function nextLocalDate(now: number, timeZone: string): string {
    const today = zonedParts(now, timeZone);
    const next = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
    return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}
