/**
 * The "Hoje" screen of the service layout: who waits for the team, who has
 * an appointment today and where the journey stalled. Pure functions over
 * rows the server already loaded for the caller's organization.
 */

import { inboxSlaState, type InboxConversation } from './service-inbox';
import { leadStageKeyFor, type LeadFunnel } from './lead-funnel';
import { zonedParts, zonedTimeToUtc, type AppointmentView } from './scheduling';

export const TODAY_LIMITS = { waiting: 8, stalledDays: 3, sourceDays: 7 } as const;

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

export interface JourneyLeadRow { id: string; status: string; source: string | null; created_at: string }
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

/** "Bom dia", "Boa tarde" or "Boa noite" for the local hour. */
export function greetingFor(hour: number): string {
    if (hour >= 5 && hour < 12) return 'Bom dia';
    if (hour >= 12 && hour < 18) return 'Boa tarde';
    return 'Boa noite';
}
