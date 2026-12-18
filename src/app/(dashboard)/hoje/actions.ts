'use server';

import { revalidatePath } from 'next/cache';
import { queueAgendaAlertCheck } from '@/lib/agenda-alert-trigger';
import { requirePermission } from '@/lib/server-authorization';
import { ActivityService } from '@/services/ActivityService';
import { InboxService } from '@/services/InboxService';
import { LeadService } from '@/services/LeadService';
import { SchedulingService } from '@/services/SchedulingService';
import { SettingsService } from '@/services/SettingsService';
import { PatientSurveyService } from '@/services/PatientSurveyService';
import { SessionNoteService } from '@/services/SessionNoteService';
import { leadStageKind, resolveLeadFunnel } from '../../../config/lead-funnel';
import { zonedParts } from '../../../config/scheduling';
import { ATTENDANCE_RULES, patientAlerts, type PatientAlert } from '../../../config/attendance-insights';
import { ONLINE_SWITCH_RULES, onlineSwitchAlerts, type OnlineSwitchAlert } from '../../../config/online-switch';
import { sessionNoteAccessCovers, type SessionNoteAccess } from '../../../config/session-notes';
import {
    TODAY_LIMITS, dayRange, greetingFor, pendingNoShows, returningLeads, sourceCounts, tomorrowReminders, stalledStages, summarizeConversations, todaysAppointments,
    type ConversationSummary, type TodayTask, type PendingNoShow, type ReturningLead, type StalledStage, type TomorrowAppointment, type TodayAppointment,
} from '../../../config/today';

export interface TodayOverview {
    greeting: string;
    userName: string | null;
    timeZone: string;
    serverNow: string;
    slaMinutes: number;
    conversations: ConversationSummary | null;
    appointments: TodayAppointment[] | null;
    agendaConfigured: boolean;
    /** Where today's and tomorrow's times come from: the Clínica Total is read-only (no CRM reminders). */
    agendaSource: 'crm' | 'clinica_total';
    /** Tomorrow's appointments and their reminders; null when unavailable. */
    tomorrow: TomorrowAppointment[] | null;
    /** Missed and not booked again (last 30 days); null when unavailable. */
    noShows: PendingNoShow[] | null;
    /** Months after discharge for "Quem pode voltar"; null hides the block (rule off or funnel without that stage). */
    returnMonths: number | null;
    /** Discharged long enough ago or authorized to be contacted again; null when unavailable. */
    returning: ReturningLead[] | null;
    stages: StalledStage[] | null;
    sources: { source: string; count: number }[];
    newLeads: number;
    /** "Paciente em risco" and "Sumiu"; null when unavailable. */
    alerts: { risk: PatientAlert[]; gone: PatientAlert[] } | null;
    /** "Mudou para online": came in person, now sessions in a row online; `sessions` 0 when turned off, null when unavailable. */
    onlineSwitch: { sessions: number; reasons: string[]; items: Array<OnlineSwitchAlert & { canNote: boolean }> } | null;
    /** Pending tasks due today or earlier, for "Fazer agora"; null when unavailable. */
    tasks: TodayTask[] | null;
    /** Today in the clinic's time zone (YYYY-MM-DD). */
    today: string;
}

/**
 * Everything the "Hoje" screen shows, for the caller's organization. Needs
 * `leads:edit`, like the service inbox. Each block fails on its own: one
 * unavailable source shows as unavailable without hiding the others.
 */
export async function getTodayOverview(): Promise<TodayOverview> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    // The reception keeps the screen open: the professionals' phone alerts follow changes (at most every few minutes).
    queueAgendaAlertCheck(organizationId);
    const now = Date.now();
    const [scheduling, funnelSettings, userName] = await Promise.all([
        SchedulingService.settings(organizationId),
        SettingsService.getLeadFunnelSettings(organizationId),
        InboxService.memberName(organizationId, userId).catch(() => null),
    ]);
    const timeZone = scheduling.timeZone;
    const range = dayRange(now, timeZone);
    const funnel = resolveLeadFunnel(funnelSettings);

    const tomorrowRange = dayRange(Date.parse(range.to) + 3_600_000, timeZone);
    const missedFrom = new Date(now - TODAY_LIMITS.noShowDays * 86_400_000).toISOString();
    const parts = zonedParts(now, timeZone);
    const today = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    const alertsFrom = new Date(now - ATTENDANCE_RULES.goneLookbackDays * 86_400_000).toISOString();
    const switchRule = scheduling.onlineSwitch;
    const [inbox, appointments, journey, recent, tomorrow, tasks, history, modality] = await Promise.all([
        Promise.all([InboxService.listConversations(organizationId), InboxService.slaSettings(organizationId)]).catch(() => null),
        scheduling.provider === 'none' ? Promise.resolve(null) : SchedulingService.agendaBetween(organizationId, scheduling, range.from, range.to, { now }).catch(() => null),
        LeadService.getTodayJourneyRows(organizationId).catch(() => null),
        scheduling.provider === 'none' ? Promise.resolve([]) : SchedulingService.between(organizationId, missedFrom, new Date(now + 365 * 86_400_000).toISOString()).catch(() => null),
        scheduling.provider === 'none' ? Promise.resolve(null) : SchedulingService.agendaBetween(organizationId, scheduling, tomorrowRange.from, tomorrowRange.to, { now }).catch(() => null),
        ActivityService.dueTasks(organizationId, today).catch(() => null),
        scheduling.provider === 'none' ? Promise.resolve([]) : SchedulingService.attendanceRows(organizationId, alertsFrom).catch(() => null),
        scheduling.provider === 'none' || switchRule.sessions === 0 ? Promise.resolve(null) : SchedulingService.modalityRows(
            organizationId, new Date(now - ONLINE_SWITCH_RULES.lookbackDays * 86_400_000).toISOString(), new Date(now + ONLINE_SWITCH_RULES.aheadDays * 86_400_000).toISOString(),
        ).catch(() => null),
    ]);
    const statusOf = new Map((journey?.leads ?? []).map((lead) => [lead.id, lead.status]));
    const noShows = recent
        ? pendingNoShows(recent, (leadId) => { const status = statusOf.get(leadId); return status ? leadStageKind(funnel, status) : null; }).slice(0, TODAY_LIMITS.noShows)
        : null;

    const hasAfterStages = funnel.stages.some((stage) => stage.kind === 'closed' || (stage.kind === 'open' && stage.phase === 'after'));
    const returnMonths = hasAfterStages ? funnel.returnMonths : null;
    const upcoming = new Set((recent ?? []).filter((item) => item.leadId && item.status === 'confirmed' && Date.parse(item.start) > now).map((item) => item.leadId as string));
    const returning = returnMonths && journey
        ? returningLeads(funnel, journey.leads, journey.events, now, returnMonths, (leadId) => upcoming.has(leadId)).slice(0, TODAY_LIMITS.returning)
        : null;

    const people = new Map((journey?.leads ?? []).map((lead) => [lead.id, lead]));
    const alerts = history && journey
        ? patientAlerts(history, now, (leadId) => {
            const lead = people.get(leadId);
            return lead ? { name: lead.contact_name?.trim() || lead.company?.trim() || 'Paciente', kind: leadStageKind(funnel, lead.status) } : null;
        })
        : null;

    // A low rating on the satisfaction survey also puts the patient at risk.
    // Only administrators see it: ratings and who gave them are theirs alone.
    if (alerts && journey) {
        const admin = await requirePermission('settings:manage_organization').then(() => true, () => false);
        const low = admin ? await PatientSurveyService.lowScoreLeadIds(organizationId, new Date(now - ATTENDANCE_RULES.riskDays * 86_400_000).toISOString()).catch(() => []) : [];
        const gone = new Set(alerts.gone.map((item) => item.leadId));
        for (const leadId of low) {
            const existing = alerts.risk.find((item) => item.leadId === leadId);
            if (existing) { existing.detail = `${existing.detail} · nota baixa na pesquisa`; existing.weight += 1; continue; }
            const lead = people.get(leadId);
            const kind = lead ? leadStageKind(funnel, lead.status) : null;
            if (!lead || gone.has(leadId) || kind === 'lost' || kind === 'closed') continue;
            alerts.risk.push({
                leadId, leadName: lead.contact_name?.trim() || lead.company?.trim() || 'Paciente', kind: 'risk',
                detail: 'Deu nota baixa na pesquisa de satisfação', professionalName: null, topReason: null, weight: 1,
            });
        }
        alerts.risk.sort((a, b) => b.weight - a.weight || a.leadName.localeCompare(b.leadName, 'pt-BR'));
    }

    // The free-text note may carry health information: only who may read the clinical notes of that professional writes it.
    const noteAccess: SessionNoteAccess = switchRule.sessions > 0
        ? await SessionNoteService.access(organizationId, userId).catch((): SessionNoteAccess => ({ kind: 'none' }))
        : { kind: 'none' };
    const onlineSwitch = switchRule.sessions === 0
        ? { sessions: 0, reasons: switchRule.reasons, items: [] }
        : modality && journey
        ? {
            sessions: switchRule.sessions, reasons: switchRule.reasons,
            items: onlineSwitchAlerts(modality, now, switchRule.sessions, timeZone, (leadId) => {
                const lead = people.get(leadId);
                return lead ? { name: lead.contact_name?.trim() || lead.company?.trim() || 'Paciente', kind: leadStageKind(funnel, lead.status) } : null;
            }).slice(0, ONLINE_SWITCH_RULES.todayRows).map((item) => ({ ...item, canNote: sessionNoteAccessCovers(noteAccess, item.professionalId) })),
        }
        : null;

    const slaMinutes = inbox ? inbox[1].responseMinutes : 15;
    const sourceSince = new Date(now - TODAY_LIMITS.sourceDays * 86_400_000).toISOString();
    const sources = journey ? sourceCounts(journey.leads, sourceSince) : [];
    return {
        greeting: greetingFor(zonedParts(now, timeZone).hour),
        userName: userName?.split(' ')[0] || null,
        timeZone,
        serverNow: new Date(now).toISOString(),
        slaMinutes,
        conversations: inbox ? summarizeConversations(inbox[0], now, slaMinutes) : null,
        appointments: scheduling.provider === 'none' ? [] : appointments ? todaysAppointments(appointments.appointments) : null,
        agendaSource: appointments?.source ?? (scheduling.provider === 'clinica_total' ? 'clinica_total' : 'crm'),
        agendaConfigured: scheduling.provider !== 'none',
        tomorrow: scheduling.provider === 'none' ? [] : tomorrow ? tomorrowReminders(tomorrow.appointments, tomorrow.source === 'clinica_total') : null,
        noShows,
        returnMonths,
        returning,
        stages: journey ? stalledStages(funnel, journey.leads, journey.events, now) : null,
        sources,
        newLeads: sources.reduce((sum, item) => sum + item.count, 0),
        alerts: alerts ? { risk: alerts.risk.slice(0, ATTENDANCE_RULES.todayRows), gone: alerts.gone.slice(0, ATTENDANCE_RULES.todayRows) } : null,
        onlineSwitch,
        tasks,
        today,
    };
}

/**
 * "Enviar lembretes de amanhã": sends the reminder of every confirmed
 * appointment of tomorrow (clinic time zone) that has none yet and was not
 * confirmed by the contact, even when automatic reminders are off. The same
 * claim as the scheduler keeps a reminder from going out twice.
 */
export async function sendTomorrowReminders(): Promise<{ success: true; sent: number; failed: number } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('leads:edit');
    const now = Date.now();
    const settings = await SchedulingService.settings(organizationId);
    if (settings.provider === 'none') return { success: false, error: 'A agenda não está ligada.' };
    const today = dayRange(now, settings.timeZone);
    const tomorrow = dayRange(Date.parse(today.to) + 3_600_000, settings.timeZone);
    try {
        const result = await SchedulingService.sendReminders(organizationId, settings, now, tomorrow);
        revalidatePath('/hoje');
        revalidatePath('/agenda');
        return { success: true, ...result };
    } catch {
        return { success: false, error: 'Não foi possível enviar os lembretes agora.' };
    }
}

/** Why a patient who comes in person is now online ("Mudou para online"), after the team asked; null clears it. */
export async function setOnlineSwitchReason(appointmentId: string, reason: string | null, note?: string | null): Promise<{ success: true } | { success: false; error: string }> {
    if (typeof appointmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appointmentId)) return { success: false, error: 'Sessão não encontrada.' };
    const { organizationId, userId } = await requirePermission('leads:edit');
    // The note may carry health information: it is kept only when the user may read the clinical notes of that session's professional.
    const noteAccess = await SessionNoteService.access(organizationId, userId).catch((): SessionNoteAccess => ({ kind: 'none' }));
    const result = await SchedulingService.setModalityChangeReason(organizationId, appointmentId, {
        reason: typeof reason === 'string' && reason ? reason : null, note: typeof note === 'string' ? note : null,
    }, userId, { noteAccess });
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/hoje');
    return { success: true };
}

/** "Motivo da falta" in the list of people who missed, after the team talked to them. */
export async function setNoShowReason(appointmentId: string, reason: string | null): Promise<{ success: true } | { success: false; error: string }> {
    if (typeof appointmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appointmentId)) return { success: false, error: 'Falta não encontrada.' };
    const { organizationId } = await requirePermission('leads:edit');
    const result = await SchedulingService.setNoShowReason(organizationId, appointmentId, typeof reason === 'string' && reason ? reason : null);
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/hoje');
    return { success: true };
}
