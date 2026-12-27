'use server';

import { requirePermission } from '@/lib/server-authorization';
import { queueAgendaAlertCheck } from '@/lib/agenda-alert-trigger';
import { SchedulingService } from '@/services/SchedulingService';
import { MonthlyBillingPreviewService, type RebuildResult } from '@/services/MonthlyBillingPreviewService';
import { WaitlistService } from '@/services/WaitlistService';
import { PaymentService } from '@/services/PaymentService';
import type { WaitlistEntry } from '../../../config/waitlist';
import { agendaDays, agendaMonthDays, agendaMonthEntries, agendaMonthStart, agendaWeekRange, agendaWeekStart, type AgendaAppointment, type AgendaDay, type AgendaMonthEntry, type FreeWindow } from '../../../config/agenda';
import { APPOINTMENT_ATTENDANCE, type AppointmentAttendance, type SchedulingSettings, type WeeklySeries } from '../../../config/scheduling';
import { revalidatePath } from 'next/cache';
import type { AgendaBlockView } from '../../../config/agenda-blocks';

export interface AgendaWeek {
    weekStart: string;
    serverNow: string;
    settings: Pick<SchedulingSettings, 'provider' | 'timeZone' | 'hours' | 'services' | 'professionals' | 'units' | 'rooms' | 'placeHours'>;
    /** The external agenda sent more than the CRM reads at once: some times are missing. */
    truncated: boolean;
    /** Confirmed and cancelled appointments that start inside the week; null when the agenda did not answer. */
    appointments: AgendaAppointment[] | null;
    /** Everyone on the waiting list; null when it did not load. */
    waitlist: WaitlistEntry[] | null;
    /** Fixed weekly times still running: a free time inside one is a one-off hole. */
    series: WeeklySeries[];
    /** Free slots read from the Clínica Total; null when free time comes from the opening hours. */
    free: FreeWindow[] | null;
    /** Where the appointments came from: the CRM records or the Clínica Total (read-only). */
    source: 'crm' | 'clinica_total';
    /** Periods the professionals closed (never free); the private note is left out. */
    blocks: AgendaBlockView[];
}

/**
 * One week of the organization's agenda for the Agenda screen. Needs
 * `leads:edit`, like the service inbox and the day overview. `requested` is
 * any date of the wanted week (YYYY-MM-DD); invalid values fall back to today.
 */
export async function getAgendaWeek(requested?: string | null): Promise<AgendaWeek> {
    const { organizationId } = await requirePermission('leads:edit');
    queueAgendaAlertCheck(organizationId);
    const now = Date.now();
    const settings = await SchedulingService.settings(organizationId);
    const weekStart = agendaWeekStart(now, settings.timeZone, requested);
    const range = agendaWeekRange(agendaDays(weekStart, settings, now));
    const read = settings.provider === 'none' || !range
        ? { appointments: [], free: null, source: 'crm' as const, blocks: [] }
        : await SchedulingService.agendaBetween(organizationId, settings, range.from, range.to, { free: true, now })
            .catch(() => ({ appointments: null, free: null, source: settings.provider === 'clinica_total' ? 'clinica_total' as const : 'crm' as const, blocks: [] }));
    const appointments = read.appointments;
    const waitlist = settings.provider === 'none' ? [] : await WaitlistService.list(organizationId).catch(() => null);
    const series = settings.provider === 'none' ? [] : await SchedulingService.activeSeries(organizationId, settings.timeZone, now);
    return {
        weekStart,
        serverNow: new Date(now).toISOString(),
        settings: { provider: settings.provider, timeZone: settings.timeZone, hours: settings.hours, services: settings.services, professionals: settings.professionals, units: settings.units, rooms: settings.rooms, placeHours: settings.placeHours },
        truncated: 'truncated' in read && read.truncated === true,
        appointments,
        waitlist,
        series,
        free: read.free,
        source: read.source,
        blocks: read.blocks,
    };
}

export interface AgendaMonth {
    /** YYYY-MM. */
    month: string;
    serverNow: string;
    settings: AgendaWeek['settings'];
    /** The external agenda sent more than the CRM reads at once: some times are missing. */
    truncated: boolean;
    /** Whole weeks around the month, Monday first. */
    days: AgendaDay[];
    /** Booked and free times per day; null when the agenda did not answer. */
    entries: AgendaMonthEntry[] | null;
    source: 'crm' | 'clinica_total';
}

/**
 * One month of the agenda, counted per day, for the month view. Needs
 * `leads:edit`. `requested` is YYYY-MM; invalid values fall back to this month.
 * Only small entries go to the browser: a month of a big clinic has thousands.
 */
export async function getAgendaMonth(requested?: string | null): Promise<AgendaMonth> {
    const { organizationId } = await requirePermission('leads:edit');
    const now = Date.now();
    const settings = await SchedulingService.settings(organizationId);
    const month = agendaMonthStart(now, settings.timeZone, requested);
    const days = agendaMonthDays(month, settings, now);
    const range = agendaWeekRange(days);
    const fallbackSource = settings.provider === 'clinica_total' ? 'clinica_total' as const : 'crm' as const;
    const read = settings.provider === 'none' || !range
        ? { appointments: [], free: null, source: 'crm' as const, blocks: [] }
        : await SchedulingService.agendaBetween(organizationId, settings, range.from, range.to, { free: true, now })
            .catch(() => ({ appointments: null, free: null, source: fallbackSource, blocks: [] }));
    const series = settings.provider === 'none' || !read.appointments ? [] : await SchedulingService.activeSeries(organizationId, settings.timeZone, now);
    return {
        month,
        serverNow: new Date(now).toISOString(),
        settings: { provider: settings.provider, timeZone: settings.timeZone, hours: settings.hours, services: settings.services, professionals: settings.professionals, units: settings.units, rooms: settings.rooms, placeHours: settings.placeHours },
        truncated: 'truncated' in read && read.truncated === true,
        days,
        entries: read.appointments ? agendaMonthEntries(settings, days, read.appointments, { now, free: read.free, series, blocks: read.blocks }) : null,
        source: read.source,
    };
}

export type SeriesEndDecisions = { success: true; decisions: Record<string, boolean>; free: number; charged: number } | { success: false; error: string };

const isUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const countDecisions = (decisions: Record<string, boolean>) => {
    const charged = Object.values(decisions).filter(Boolean).length;
    return { decisions, charged, free: Object.keys(decisions).length - charged };
};

/**
 * What ending a fixed weekly time would do today, without changing anything:
 * the future dates inside the free period are charged, the others leave free.
 * Needs `leads:edit`.
 */
export async function previewEndWeeklySeries(seriesId: string): Promise<SeriesEndDecisions> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    if (!isUuid(seriesId)) return { success: false, error: 'Horário fixo não encontrado.' };
    const result = await SchedulingService.endSeries(organizationId, seriesId, userId);
    return result.ok ? { success: true, ...countDecisions(result.decisions) } : { success: false, error: result.message };
}

/**
 * Ends a fixed weekly time from today on, with exactly the decisions that
 * were previewed (any difference cancels the whole operation). The time is
 * free every week again. Needs `leads:edit`.
 */
export async function endWeeklySeries(seriesId: string, expected: Record<string, boolean>): Promise<SeriesEndDecisions> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    const entries = expected && typeof expected === 'object' && !Array.isArray(expected) ? Object.entries(expected) : null;
    if (!isUuid(seriesId) || !entries || entries.length > 400 || entries.some(([id, due]) => !isUuid(id) || typeof due !== 'boolean')) {
        return { success: false, error: 'Horário fixo não encontrado.' };
    }
    const result = await SchedulingService.endSeries(organizationId, seriesId, userId, Object.fromEntries(entries));
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/agenda');
    revalidatePath('/minha-agenda');
    return { success: true, ...countDecisions(result.decisions) };
}

/** Takes someone off the waiting list from the Agenda. */
export async function removeWaitlistEntry(entryId: string): Promise<{ success: true } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('leads:edit');
    if (typeof entryId !== 'string' || !/^[0-9a-f-]{36}$/i.test(entryId)) return { success: false, error: 'Item não encontrado.' };
    if (!(await WaitlistService.remove(organizationId, entryId))) return { success: false, error: 'Item não encontrado.' };
    revalidatePath('/agenda');
    return { success: true };
}

/**
 * The team marks whether the person came to an appointment (or clears the
 * mark). Needs `leads:edit`; the appointment must belong to the caller's
 * organization and have started.
 */
/** Moves a confirmed session to another room of the unit (or clears it). */
export async function changeAppointmentRoom(appointmentId: string, roomId: string | null): Promise<{ success: true } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('leads:edit');
    if (typeof appointmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appointmentId)) return { success: false, error: 'Agendamento não encontrado.' };
    if (roomId !== null && (typeof roomId !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(roomId))) return { success: false, error: 'Sala inválida.' };
    const result = await SchedulingService.changeRoom(organizationId, appointmentId, roomId);
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/agenda');
    return { success: true };
}

export async function markAppointmentAttendance(appointmentId: string, attendance: AppointmentAttendance | null):
    Promise<{ success: true; leadMoved: boolean; charges?: RebuildResult } | { success: false; error: string }> {
    const { organizationId, userId } = await requirePermission('leads:edit');
    if (typeof appointmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appointmentId)) return { success: false, error: 'Agendamento não encontrado.' };
    if (attendance !== null && !(APPOINTMENT_ATTENDANCE as readonly string[]).includes(attendance)) return { success: false, error: 'Opção inválida.' };
    const result = await SchedulingService.markAttendance(organizationId, appointmentId, attendance, userId);
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/agenda');
    revalidatePath('/leads');
    revalidatePath('/hoje');
    if (result.charges) revalidatePath('/financeiro/saldos');
    return { success: true, leadMoved: result.leadMoved, ...(result.charges ? { charges: result.charges } : {}) };
}

/** Whether undoing this attendance touches a charge; no amounts are returned. */
export async function getAttendanceCharge(appointmentId: string):
    Promise<{ success: true; charge: 'open' | 'paid' | null } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('leads:edit');
    if (typeof appointmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appointmentId)) return { success: false, error: 'Agendamento não encontrado.' };
    try {
        return { success: true, charge: await MonthlyBillingPreviewService.attendanceCharge(organizationId, appointmentId) };
    } catch {
        return { success: false, error: 'Não foi possível conferir a cobrança desta consulta.' };
    }
}

/** Finance or an administrator confirms a payment already checked against the bank. */
export async function markAppointmentPaid(appointmentId: string, amountCents?: number):
    Promise<{ success: true; charges?: RebuildResult } | { success: false; error: string; amountRequired?: true }> {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof appointmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appointmentId)) return { success: false, error: 'Agendamento não encontrado.' };
    if (amountCents !== undefined && (!Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 10_000_000)) {
        return { success: false, error: 'Informe um valor recebido válido.', amountRequired: true };
    }
    const since = Date.now();
    const result = await PaymentService.markPaid(organizationId, appointmentId, userId, amountCents ?? null);
    if (result === 'amount_required') return { success: false, error: 'Informe o valor recebido, conferido no extrato.', amountRequired: true };
    if (result !== 'paid') return { success: false, error: 'Este agendamento não está aguardando pagamento.' };
    revalidatePath('/agenda');
    revalidatePath('/atendimento');
    const charges = await MonthlyBillingPreviewService.rebuildReplaced(organizationId, since);
    revalidatePath('/financeiro/revisao');
    revalidatePath('/financeiro/saldos');
    return { success: true, ...(charges.rebuilt || charges.pending || charges.unavailable ? { charges } : {}) };
}
