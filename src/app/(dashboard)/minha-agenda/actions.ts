'use server';

import { revalidatePath } from 'next/cache';
import { queueAgendaAlertCheck } from '@/lib/agenda-alert-trigger';
import { requireSessionContext } from '@/lib/auth-server';
import { createAdminClient } from '@/lib/supabase/admin';
import { roleAllowsPermission } from '@/lib/permission-matrix';
import { SchedulingService } from '@/services/SchedulingService';
import { MonthlyBillingPreviewService, type RebuildResult } from '@/services/MonthlyBillingPreviewService';
import { SessionNoteService } from '@/services/SessionNoteService';
import { localToday, myAgendaProfessionals, pickProfessional, professionalColor, shiftDay, validDay, type ProfessionalColor } from '../../../config/my-agenda';
import {
    APPOINTMENT_ATTENDANCE, SCHEDULING_PROVIDER_LABELS, isAppointmentModality, zonedTimeToUtc,
    type AppointmentAttendance, type AppointmentModality, type AppointmentView, type SchedulingProviderId,
} from '../../../config/scheduling';

export type MyAgendaAppointment = AppointmentView & { leadId: string | null; leadName: string | null };

export interface MyAgendaDay {
    date: string;
    today: string;
    serverNow: string;
    timeZone: string;
    provider: SchedulingProviderId;
    providerLabel: string;
    /** Professionals this user may open; the first holds the user's own when linked. */
    professionals: Array<{ id: string; name: string; color: ProfessionalColor }>;
    professionalId: string | null;
    /** The user is the professional shown (not someone of the team looking). */
    isOwn: boolean;
    canManageAgenda: boolean;
    /** null when the agenda did not answer. */
    appointments: MyAgendaAppointment[] | null;
    /** Where the appointments came from: the CRM or the Clínica Total (read-only). */
    source: 'crm' | 'clinica_total';
    /** Read from the Clínica Total, but the professional shown is not linked to a code there yet. */
    unlinked: boolean;
}

const UUID = /^[0-9a-f-]{36}$/i;

/** Who is asking and which professionals they may open. Any active member; what they see depends on the link. */
async function access() {
    const { organizationId, userId } = await requireSessionContext({ allowOwnAgendaOnly: true });
    const supabase = createAdminClient();
    const [{ data: profile }, scheduling, notes] = await Promise.all([
        supabase.from('profiles').select('role,status').eq('id', userId).eq('organization_id', organizationId).maybeSingle(),
        SchedulingService.settings(organizationId),
        SessionNoteService.settings(organizationId),
    ]);
    const row = profile as { role: string | null; status: string | null } | null;
    if (!row || row.status !== 'active') throw new Error('Forbidden: inactive profile');
    const canManageAgenda = roleAllowsPermission(row.role, 'leads:edit');
    const allowed = myAgendaProfessionals({ userId, canManageAgenda, links: notes.professionalUsers, professionals: scheduling.professionals });
    return { organizationId, userId, scheduling, canManageAgenda, allowed };
}

/** The day of one professional. `date` is YYYY-MM-DD (default today); `professionalId` must be one the user may open. */
export async function getMyAgendaDay(date?: string | null, professionalId?: string | null): Promise<MyAgendaDay> {
    const { organizationId, scheduling, canManageAgenda, allowed } = await access();
    queueAgendaAlertCheck(organizationId);
    const now = Date.now();
    const today = localToday(now, scheduling.timeZone);
    const day = validDay(date) ?? today;
    const chosen = pickProfessional(professionalId, allowed);
    const [year, month, dayOfMonth] = day.split('-').map(Number);
    const [nextYear, nextMonth, nextDay] = shiftDay(day, 1).split('-').map(Number);
    const from = new Date(zonedTimeToUtc(year, month, dayOfMonth, 0, 0, scheduling.timeZone)).toISOString();
    const to = new Date(zonedTimeToUtc(nextYear, nextMonth, nextDay, 0, 0, scheduling.timeZone)).toISOString();
    const read = !chosen || scheduling.provider === 'none'
        ? { appointments: [], source: 'crm' as const }
        : await SchedulingService.agendaBetween(organizationId, scheduling, from, to, { professionalIds: [chosen], now })
            .catch(() => ({ appointments: null, source: scheduling.provider === 'clinica_total' ? 'clinica_total' as const : 'crm' as const }));
    const appointments = read.appointments;
    const unlinked = read.source === 'clinica_total' && !scheduling.professionals.find((item) => item.id === chosen)?.clinicaTotalId;
    return {
        date: day,
        today,
        serverNow: new Date(now).toISOString(),
        timeZone: scheduling.timeZone,
        provider: scheduling.provider,
        providerLabel: SCHEDULING_PROVIDER_LABELS[scheduling.provider],
        professionals: allowed.visible.map((item) => ({ ...item, color: professionalColor(scheduling.professionals, item.id) })),
        professionalId: chosen,
        isOwn: Boolean(chosen && allowed.own.includes(chosen)),
        canManageAgenda,
        appointments,
        source: read.source,
        unlinked,
    };
}

async function guardAppointment(appointmentId: unknown) {
    if (typeof appointmentId !== 'string' || !UUID.test(appointmentId)) return null;
    const context = await access();
    const professional = await SchedulingService.professionalOf(context.organizationId, appointmentId);
    if (!professional || !context.allowed.visible.some((item) => item.id === professional)) return null;
    return { ...context, professional };
}

/** Veio / Faltou (or undo) from "Minha agenda", on an appointment of a professional the user may open. */
export async function markMyAttendance(appointmentId: string, attendance: AppointmentAttendance | null):
    Promise<{ success: true; charges?: RebuildResult } | { success: false; error: string }> {
    if (attendance !== null && !(APPOINTMENT_ATTENDANCE as readonly string[]).includes(attendance)) return { success: false, error: 'Opção inválida.' };
    const context = await guardAppointment(appointmentId);
    if (!context) return { success: false, error: 'Agendamento não encontrado.' };
    const result = await SchedulingService.markAttendance(context.organizationId, appointmentId, attendance, context.userId);
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/minha-agenda');
    revalidatePath('/agenda');
    revalidatePath('/hoje');
    return { success: true, ...(result.charges ? { charges: result.charges } : {}) };
}

/** Whether undoing this attendance touches a charge; no amounts are returned. */
export async function getMyAttendanceCharge(appointmentId: string):
    Promise<{ success: true; charge: 'open' | 'paid' | null } | { success: false; error: string }> {
    const context = await guardAppointment(appointmentId);
    if (!context) return { success: false, error: 'Agendamento não encontrado.' };
    try {
        return { success: true, charge: await MonthlyBillingPreviewService.attendanceCharge(context.organizationId, appointmentId) };
    } catch {
        return { success: false, error: 'Não foi possível conferir a cobrança desta consulta.' };
    }
}

/** Online or in person (or not informed) on an appointment the user may open. */
export async function setMyAppointmentModality(appointmentId: string, modality: AppointmentModality | null):
    Promise<{ success: true } | { success: false; error: string }> {
    if (modality !== null && !isAppointmentModality(modality)) return { success: false, error: 'Opção inválida.' };
    const context = await guardAppointment(appointmentId);
    if (!context) return { success: false, error: 'Agendamento não encontrado.' };
    const result = await SchedulingService.setDetails(context.organizationId, appointmentId, { modality }, [context.professional]);
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/minha-agenda');
    revalidatePath('/agenda');
    return { success: true };
}
