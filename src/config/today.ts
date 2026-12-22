/**
 * The "Hoje" screen of the service layout: who waits for the team, who has
 * an appointment today and where the journey stalled. Pure functions over
 * rows the server already loaded for the caller's organization.
 */

import { inboxSlaState, type InboxConversation } from './service-inbox';
import { leadStageKeyFor, type LeadFunnel } from './lead-funnel';
import { zonedParts, zonedTimeToUtc, type AppointmentView } from './scheduling';

export const TODAY_LIMITS = { waiting: 8, agendaPreview: 5, tomorrowPreview: 5, stalledDays: 3, sourceDays: 7, noShowDays: 30, noShows: 10, returning: 10 } as const;

export interface WaitingConversation {
    id: string;
    contactName: string;
    channel: InboxConversation['channel'];
    lastMessage: string | null;
    minutes: number;
    late: boolean;
    assignedName: string | null;
    leadId: string | null;
}

export interface ConversationSummary {
    /** Open conversations held by the team where the contact waits for an answer, longest wait first. */
    waiting: WaitingConversation[];
    waitingCount: number;
    lateCount: number;
    withAssistant: number;
    open: number;
}

export function summarizeConversations(conversations: InboxConversation[], now: number, slaMinutes: number): ConversationSummary {
    const open = conversations.filter((conversation) => conversation.status !== 'closed');
    const waiting: WaitingConversation[] = [];
    for (const conversation of open) {
        const sla = inboxSlaState(conversation, now, slaMinutes);
        if (!sla) continue;
        waiting.push({
            id: conversation.id, contactName: conversation.contactName, channel: conversation.channel,
            lastMessage: conversation.lastMessage, minutes: sla.minutes, late: sla.late,
            assignedName: conversation.assignedName, leadId: conversation.lead?.id ?? null,
        });
    }
    waiting.sort((a, b) => b.minutes - a.minutes);
    return {
        waiting: waiting.slice(0, TODAY_LIMITS.waiting),
        waitingCount: waiting.length,
        lateCount: waiting.filter((item) => item.late).length,
        withAssistant: open.filter((conversation) => conversation.handledBy === 'agent').length,
        open: open.length,
    };
}

/** Start and end (exclusive) of the calendar day that contains `now` in a time zone, as ISO instants. */
export function dayRange(now: number, timeZone: string): { from: string; to: string } {
    const p = zonedParts(now, timeZone);
    const from = zonedTimeToUtc(p.year, p.month, p.day, 0, 0, timeZone);
    const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    const to = zonedTimeToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, timeZone);
    return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

export type TodayAppointment = AppointmentView & { leadId: string | null; leadName: string | null };

/** Confirmed appointments of the day in start order; cancelled ones are left out. */
export function todaysAppointments(appointments: TodayAppointment[]): TodayAppointment[] {
    return appointments.filter((item) => item.status === 'confirmed').sort((a, b) => a.start.localeCompare(b.start));
}

export interface TodayAgendaPreview {
    appointments: TodayAppointment[];
    remainingCount: number;
    hasUpcoming: boolean;
    showNowMarker: boolean;
}

/** Keep Today's list short and relevant while preserving the full list for totals and the Agenda link. */
export function todayAgendaPreview(appointments: TodayAppointment[], now: number): TodayAgendaPreview {
    const ordered = [...appointments].sort((a, b) => a.start.localeCompare(b.start));
    const upcoming = ordered.filter((item) => Date.parse(item.end) > now);
    const visible = upcoming.length > 0 ? upcoming.slice(0, TODAY_LIMITS.agendaPreview) : ordered.slice(-TODAY_LIMITS.agendaPreview);
    return {
        appointments: visible,
        remainingCount: ordered.length - visible.length,
        hasUpcoming: upcoming.length > 0,
        showNowMarker: upcoming.length > 0 && ordered.some((item) => Date.parse(item.end) <= now),
    };
}

export interface JourneyLeadRow { id: string; status: string; source: string | null; created_at: string; contact_name?: string | null; company?: string | null }
export interface JourneyStageEvent { lead_id: string; created_at: string }

export interface StalledStage { key: string; label: string; total: number; stalled: number }

/**
 * Open stages of the funnel with how many people are in each and how many
 * have not moved for `days` or more. A lead's clock starts at its latest
 * stage change, or at its arrival when it never moved.
 */
export function stalledStages(funnel: LeadFunnel, leads: JourneyLeadRow[], stageEvents: JourneyStageEvent[], now: number, days: number = TODAY_LIMITS.stalledDays): StalledStage[] {
    const lastMove = new Map<string, number>();
    for (const event of stageEvents) {
        const at = Date.parse(event.created_at);
        if (Number.isFinite(at) && at > (lastMove.get(event.lead_id) ?? -Infinity)) lastMove.set(event.lead_id, at);
    }
    const limit = days * 86_400_000;
    const result = new Map<string, StalledStage>();
    for (const stage of funnel.stages) {
        if (stage.kind === 'open') result.set(stage.key, { key: stage.key, label: stage.label, total: 0, stalled: 0 });
    }
    for (const lead of leads) {
        const entry = result.get(leadStageKeyFor(funnel, lead.status));
        if (!entry) continue;
        entry.total += 1;
        const since = lastMove.get(lead.id) ?? Date.parse(lead.created_at);
        if (Number.isFinite(since) && now - since >= limit) entry.stalled += 1;
    }
    return Array.from(result.values());
}

/** How many leads arrived per origin since `sinceIso`, biggest first; empty origins count as "Sem origem". */
export function sourceCounts(leads: JourneyLeadRow[], sinceIso: string): { source: string; count: number }[] {
    const since = Date.parse(sinceIso);
    const counts = new Map<string, number>();
    for (const lead of leads) {
        if (!(Date.parse(lead.created_at) >= since)) continue;
        const source = lead.source?.trim() || 'Sem origem';
        counts.set(source, (counts.get(source) || 0) + 1);
    }
    return Array.from(counts, ([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}

export interface PendingNoShow {
    appointmentId: string;
    leadId: string;
    leadName: string;
    start: string;
    serviceName: string;
    professionalName: string;
    /** Why the person missed, once the team talked to them. */
    noShowReason: string | null;
}

/**
 * People who missed an appointment ("Faltou" on the Agenda) and have no
 * appointment after it, latest miss first, one row per person. Someone who
 * left the journey (lost or closed stage) drops out of the list.
 */
export function pendingNoShows(appointments: TodayAppointment[], leadStage: (leadId: string) => 'open' | 'won' | 'lost' | 'closed' | null = () => 'open'): PendingNoShow[] {
    const latestMiss = new Map<string, TodayAppointment>();
    for (const item of appointments) {
        if (!item.leadId || item.status !== 'confirmed' || item.attendance !== 'no_show') continue;
        const current = latestMiss.get(item.leadId);
        if (!current || item.start > current.start) latestMiss.set(item.leadId, item);
    }
    const result: PendingNoShow[] = [];
    for (const [leadId, miss] of latestMiss) {
        const rebooked = appointments.some((item) => item.leadId === leadId && item.id !== miss.id && item.status === 'confirmed' && item.start > miss.start);
        const stage = leadStage(leadId);
        if (rebooked || stage === 'lost' || stage === 'closed') continue;
        result.push({
            appointmentId: miss.id, leadId, leadName: miss.leadName || 'Contato', start: miss.start,
            serviceName: miss.serviceName, professionalName: miss.professionalName, noShowReason: miss.noShowReason ?? null,
        });
    }
    return result.sort((a, b) => b.start.localeCompare(a.start));
}

export interface ReturningLead {
    leadId: string;
    leadName: string;
    /** Stage label, e.g. "Encerrado / alta" or "Reativação autorizada". */
    stageLabel: string;
    /** True for the stage where the person authorized a new contact. */
    authorized: boolean;
    /** When the person entered the stage (latest stage change, or arrival). */
    since: string;
}

/**
 * People who can be invited back: those discharged ("closed" stage) for
 * `months` or more, and those in an open stage of the "after" phase (the
 * person authorized a new contact) for any time. Anyone with an appointment
 * still ahead is left out. Authorized first, then the longest waiting.
 */
export function returningLeads(
    funnel: LeadFunnel, leads: JourneyLeadRow[], stageEvents: JourneyStageEvent[], now: number, months: number | null,
    hasUpcoming: (leadId: string) => boolean = () => false,
): ReturningLead[] {
    if (!months) return [];
    const lastMove = new Map<string, number>();
    for (const event of stageEvents) {
        const at = Date.parse(event.created_at);
        if (Number.isFinite(at) && at > (lastMove.get(event.lead_id) ?? -Infinity)) lastMove.set(event.lead_id, at);
    }
    const limit = months * 30 * 86_400_000;
    const result: ReturningLead[] = [];
    for (const lead of leads) {
        const key = leadStageKeyFor(funnel, lead.status);
        const stage = funnel.stages.find((item) => item.key === key);
        if (!stage) continue;
        const authorized = stage.kind === 'open' && stage.phase === 'after';
        if (stage.kind !== 'closed' && !authorized) continue;
        const since = lastMove.get(lead.id) ?? Date.parse(lead.created_at);
        if (!Number.isFinite(since)) continue;
        if (!authorized && now - since < limit) continue;
        if (hasUpcoming(lead.id)) continue;
        result.push({
            leadId: lead.id, leadName: lead.contact_name?.trim() || lead.company?.trim() || 'Contato',
            stageLabel: stage.label, authorized, since: new Date(since).toISOString(),
        });
    }
    return result.sort((a, b) => Number(b.authorized) - Number(a.authorized) || a.since.localeCompare(b.since));
}

/** `external`: read from the Clínica Total, which the CRM does not remind. */
export type TomorrowReminderState = 'confirmed' | 'sent' | 'failed' | 'pending' | 'external';

export interface TomorrowAppointment {
    appointmentId: string;
    leadId: string | null;
    leadName: string;
    start: string;
    serviceName: string;
    professionalName: string;
    state: TomorrowReminderState;
}

/** Keep the Today panel compact while retaining the full list for totals and actions. */
export function tomorrowPreview<T extends { start: string }>(appointments: readonly T[]): { appointments: T[]; remainingCount: number } {
    const chronological = [...appointments].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.start.localeCompare(b.start));
    const visible = chronological.slice(0, TODAY_LIMITS.tomorrowPreview);
    return { appointments: visible, remainingCount: chronological.length - visible.length };
}

/**
 * Tomorrow's confirmed appointments with where the reminder stands: the
 * contact confirmed, the reminder went out, it failed, or nothing was sent
 * yet (what the "Enviar lembretes" button sends). Pending and failed first.
 */
export function tomorrowReminders(appointments: TodayAppointment[], external = false): TomorrowAppointment[] {
    const order: Record<TomorrowReminderState, number> = { pending: 0, failed: 1, sent: 2, confirmed: 3, external: 4 };
    return appointments.filter((item) => item.status === 'confirmed').map((item) => ({
        appointmentId: item.id, leadId: item.leadId, leadName: item.leadName || 'Contato', start: item.start,
        serviceName: item.serviceName, professionalName: item.professionalName,
        state: (external ? 'external' : item.contactConfirmed ? 'confirmed' : item.reminder ?? 'pending') as TomorrowReminderState,
    })).sort((a, b) => order[a.state] - order[b.state] || a.start.localeCompare(b.start));
}

/** "Bom dia", "Boa tarde" or "Boa noite" for the local hour. */
export function greetingFor(hour: number): string {
    if (hour >= 5 && hour < 12) return 'Bom dia';
    if (hour >= 12 && hour < 18) return 'Boa tarde';
    return 'Boa noite';
}

// ── "Fazer agora" (reception) ───────────────────────────────────────────────

/** A pending task due today or earlier, for the reception's list. */
export interface TodayTask {
    id: string;
    title: string;
    leadId: string | null;
    leadName: string | null;
    dueDate: string | null;
    priority: string | null;
}

export type DoNowItem =
    | { kind: 'reply'; key: string; label: string; detail: string; late: boolean; conversationId: string }
    | { kind: 'task'; key: string; label: string; detail: string; late: boolean; leadId: string | null }
    | { kind: 'reminders'; key: string; label: string; detail: string; late: false; count: number }
    | { kind: 'rebook'; key: string; label: string; detail: string; late: false; leadId: string; leadName: string };

export const DO_NOW_LIMIT = 12;

/**
 * One list for the reception, in the order to work: people waiting (late
 * first), today's tasks (overdue first), tomorrow's reminders still to send,
 * then people who missed and have no new time. Every line starts with the
 * verb of what to do. Nothing is hidden elsewhere: the full panels stay
 * below.
 */
export function doNowList(input: {
    waiting: readonly WaitingConversation[] | null;
    tasks: readonly TodayTask[] | null;
    tomorrow: readonly Pick<TomorrowAppointment, 'state'>[] | null;
    noShows: readonly PendingNoShow[] | null;
    today: string;
    waitingLabel: (minutes: number) => string;
}): DoNowItem[] {
    const items: DoNowItem[] = [];
    const waiting = [...(input.waiting ?? [])].sort((a, b) => Number(b.late) - Number(a.late) || b.minutes - a.minutes);
    for (const item of waiting) {
        items.push({ kind: 'reply', key: `reply-${item.id}`, label: `Responder ${item.contactName}`, detail: `Esperando há ${input.waitingLabel(item.minutes)}${item.lastMessage ? `: ${item.lastMessage}` : ''}`, late: item.late, conversationId: item.id });
    }
    const tasks = [...(input.tasks ?? [])].sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
    for (const task of tasks) {
        const overdue = Boolean(task.dueDate && task.dueDate < input.today);
        items.push({ kind: 'task', key: `task-${task.id}`, label: task.title, detail: [task.leadName, overdue ? 'atrasada' : 'para hoje'].filter(Boolean).join(' · '), late: overdue, leadId: task.leadId });
    }
    const pendingReminders = (input.tomorrow ?? []).filter((item) => item.state === 'pending').length;
    if (pendingReminders) {
        items.push({ kind: 'reminders', key: 'reminders', label: 'Enviar lembretes de amanhã', detail: pendingReminders === 1 ? '1 pessoa ainda sem lembrete' : `${pendingReminders} pessoas ainda sem lembrete`, late: false, count: pendingReminders });
    }
    for (const item of input.noShows ?? []) {
        items.push({ kind: 'rebook', key: `rebook-${item.appointmentId}`, label: `Remarcar ${item.leadName}`, detail: `Faltou · ${item.serviceName} com ${item.professionalName}`, late: false, leadId: item.leadId, leadName: item.leadName });
    }
    return items.slice(0, DO_NOW_LIMIT);
}
