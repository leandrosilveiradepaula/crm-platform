'use server';

import { revalidatePath } from 'next/cache';
import { queueAgendaAlertCheck } from '@/lib/agenda-alert-trigger';
import { requireSessionContext } from '@/lib/auth-server';
import { createAdminClient } from '@/lib/supabase/admin';
import { roleAllowsPermission } from '@/lib/permission-matrix';
import { SchedulingService } from '@/services/SchedulingService';
import { MonthlyBillingPreviewService, type RebuildResult } from '@/services/MonthlyBillingPreviewService';
import { SessionNoteService } from '@/services/SessionNoteService';
import { PatientReferralService } from '@/services/PatientReferralService';
import { PatientMinorService } from '@/services/PatientMinorService';
import { localDay } from '@/services/PatientReceivableService';
import { localToday, myAgendaProfessionals, pickProfessional, professionalColor, shiftDay, validDay, type ProfessionalColor } from '../../../config/my-agenda';
import {
    APPOINTMENT_ATTENDANCE, SCHEDULING_PROVIDER_LABELS, isAppointmentModality, isAppointmentPlace, videoLinkFor, zonedTimeToUtc,
    type AppointmentAttendance, type AppointmentModality, type AppointmentPlace, type AppointmentView, type SchedulingProviderId,
} from '../../../config/scheduling';

export type MyAgendaAppointment = AppointmentView & {
    leadId: string | null; leadName: string | null;
    /** Under 18 on the day of the session, without the guardian's written authorization. */
    minorPending?: boolean;
    /** Video room of the professional, on online appointments. */
    videoUrl?: string | null;
};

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
    /** The authorizations of minors could not be checked. */
    minorCheckFailed?: boolean;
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
    let minorCheckFailed = false;
    const pending = await PatientMinorService.pendingSessions(organizationId, (read.appointments ?? []).filter((item) => item.status === 'confirmed')
        .map((item) => ({ key: item.id, leadId: item.leadId, day: localDay(scheduling.timeZone, Date.parse(item.start)) })))
        .catch(() => { minorCheckFailed = true; return new Set<string>(); });
    const appointments = read.appointments?.map((item): MyAgendaAppointment => ({
        ...item,
        ...(pending.has(item.id) ? { minorPending: true } : {}),
        ...(videoLinkFor(scheduling.professionals, item) ? { videoUrl: videoLinkFor(scheduling.professionals, item) } : {}),
    })) ?? null;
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
        ...(minorCheckFailed ? { minorCheckFailed } : {}),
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

/** Clinic or the professional's own office, for an in-person appointment the user may open. */
export async function setMyAppointmentPlace(appointmentId: string, place: AppointmentPlace | null):
    Promise<{ success: true } | { success: false; error: string }> {
    if (place !== null && !isAppointmentPlace(place)) return { success: false, error: 'Opção inválida.' };
    const context = await guardAppointment(appointmentId);
    if (!context) return { success: false, error: 'Agendamento não encontrado.' };
    const result = await SchedulingService.setDetails(context.organizationId, appointmentId, { place }, [context.professional]);
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/minha-agenda');
    revalidatePath('/agenda');
    return { success: true };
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

export interface MyPatientHistoryItem {
    id: string;
    start: string;
    serviceName: string;
    professionalName: string;
    status: 'confirmed' | 'cancelled';
    attendance: AppointmentAttendance | null;
    modality: AppointmentModality | null;
}

/**
 * Past appointments of one patient with the professionals the user may open (a Terapeuta: only their own).
 * Refuses a patient who has none, and the reading is audited: without the record nothing is shown.
 */
export async function getMyPatientHistory(leadId: string):
    Promise<{ ok: true; patientName: string; items: MyPatientHistoryItem[]; referral: { cid: string; doctorName: string; issuedOn: string | null } | null } | { ok: false; error: string }> {
    if (typeof leadId !== 'string' || !UUID.test(leadId)) return { ok: false, error: 'Paciente inválido.' };
    const { organizationId, userId, allowed } = await access();
    const professionalIds = allowed.visible.map((item) => item.id);
    if (!professionalIds.length) return { ok: false, error: 'Este paciente não está na sua agenda.' };
    const supabase = createAdminClient();
    const { data, error } = await supabase.from('appointments')
        .select('id,starts_at,service_name,professional_name,status,attendance,modality')
        .eq('organization_id', organizationId).eq('lead_id', leadId).eq('provider', 'crm')
        .in('professional_id', professionalIds).lt('starts_at', new Date().toISOString())
        .order('starts_at', { ascending: false }).limit(200);
    if (error) return { ok: false, error: 'Não foi possível carregar o histórico.' };
    const rows = (data || []) as Array<{ id: string; starts_at: string; service_name: string; professional_name: string; status: 'confirmed' | 'cancelled'; attendance: string | null; modality: string | null }>;
    if (!rows.length) return { ok: false, error: 'Este paciente não está na sua agenda.' };
    const { data: lead } = await supabase.from('leads').select('contact_name,company').eq('id', leadId).eq('organization_id', organizationId).is('erased_at', null).maybeSingle();
    const person = lead as { contact_name: string | null; company: string | null } | null;
    const audit = await supabase.from('audit_logs').insert({
        user_name: userId, organization_id: organizationId, action: 'clinical.patient.view',
        details: `lead ${leadId}: histórico na minha agenda`, category: 'security',
    });
    if (audit.error) return { ok: false, error: 'Não foi possível registrar o acesso; tente de novo.' };
    // CID of the latest checked referral (no file): the professional of this patient sees it; a failure only hides it.
    const referral = await PatientReferralService.latestSummary(organizationId, leadId).catch(() => null);
    return {
        ok: true,
        referral,
        patientName: person?.contact_name || person?.company || 'Paciente',
        items: rows.map((row) => ({
            id: row.id, start: row.starts_at, serviceName: row.service_name, professionalName: row.professional_name, status: row.status,
            attendance: row.attendance === 'attended' || row.attendance === 'no_show' ? row.attendance : null,
            modality: isAppointmentModality(row.modality) ? row.modality : null,
        })),
    };
}
