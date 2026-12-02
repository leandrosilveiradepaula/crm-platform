'use server';

import { requirePermission } from '@/lib/server-authorization';
import { InboxService } from '@/services/InboxService';
import { LeadService } from '@/services/LeadService';
import { SchedulingService } from '@/services/SchedulingService';
import { SettingsService } from '@/services/SettingsService';
import { leadStageKind, resolveLeadFunnel } from '../../../config/lead-funnel';
import { zonedParts } from '../../../config/scheduling';
import {
    TODAY_LIMITS, dayRange, greetingFor, pendingNoShows, returningLeads, sourceCounts, stalledStages, summarizeConversations, todaysAppointments,
    type ConversationSummary, type PendingNoShow, type ReturningLead, type StalledStage, type TodayAppointment,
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
    /** Missed and not booked again (last 30 days); null when unavailable. */
    noShows: PendingNoShow[] | null;
    /** Months after discharge for "Quem pode voltar"; null hides the block (rule off or funnel without that stage). */
    returnMonths: number | null;
    /** Discharged long enough ago or authorized to be contacted again; null when unavailable. */
    returning: ReturningLead[] | null;
    stages: StalledStage[] | null;
    sources: { source: string; count: number }[];
    newLeads: number;
}

/**
 * Everything the "Hoje" screen shows, for the caller's organization. Needs
 * `leads:edit`, like the service inbox. Each block fails on its own: one
 * unavailable source shows as unavailable without hiding the others.
 */
export async function getTodayOverview(): Promise<TodayOverview> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const now = Date.now();
    const [scheduling, funnelSettings, userName] = await Promise.all([
        SchedulingService.settings(organizationId),
        SettingsService.getLeadFunnelSettings(organizationId),
        InboxService.memberName(organizationId, userId).catch(() => null),
    ]);
    const timeZone = scheduling.timeZone;
    const range = dayRange(now, timeZone);
    const funnel = resolveLeadFunnel(funnelSettings);

    const missedFrom = new Date(now - TODAY_LIMITS.noShowDays * 86_400_000).toISOString();
    const [inbox, appointments, journey, recent] = await Promise.all([
        Promise.all([InboxService.listConversations(organizationId), InboxService.slaSettings(organizationId)]).catch(() => null),
        scheduling.provider === 'none' ? Promise.resolve([]) : SchedulingService.between(organizationId, range.from, range.to).catch(() => null),
        LeadService.getTodayJourneyRows(organizationId).catch(() => null),
        scheduling.provider === 'none' ? Promise.resolve([]) : SchedulingService.between(organizationId, missedFrom, new Date(now + 365 * 86_400_000).toISOString()).catch(() => null),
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
        appointments: appointments ? todaysAppointments(appointments) : null,
        agendaConfigured: scheduling.provider !== 'none',
        noShows,
        returnMonths,
        returning,
        stages: journey ? stalledStages(funnel, journey.leads, journey.events, now) : null,
        sources,
        newLeads: sources.reduce((sum, item) => sum + item.count, 0),
    };
}
