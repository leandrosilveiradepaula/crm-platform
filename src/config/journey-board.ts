/**
 * The journey board of the care layout: the funnel's stages grouped in three
 * phases, people who left before scheduling kept apart, and for each card
 * the next step and how long the person has been standing still. Pure
 * functions over rows the server already loaded for the caller's organization.
 */

import type { Lead } from '@/types/lead';
import { formatSlotHour, zonedParts } from './scheduling';
import { leadStageKeyFor, type LeadFunnel, type LeadJourneyPhase, type LeadStage } from './lead-funnel';

export const JOURNEY_STALLED_DAYS = 3;

export const JOURNEY_PHASES: readonly { key: LeadJourneyPhase; label: string; hint: string }[] = Object.freeze([
    { key: 'arrival', label: 'Chegada', hint: 'do primeiro contato até agendar' },
    { key: 'care', label: 'Cuidado', hint: 'na agenda e em atendimento' },
    { key: 'after', label: 'Depois', hint: 'encerramento e retorno' },
]);

/** Phase of a stage: the preset's own, or one derived from its kind. */
export function stagePhase(stage: Pick<LeadStage, 'phase' | 'kind'>): LeadJourneyPhase | null {
    if (stage.kind === 'lost') return null;
    if (stage.phase) return stage.phase;
    return stage.kind === 'won' ? 'care' : stage.kind === 'closed' ? 'after' : 'arrival';
}

export interface JourneyPhaseGroup {
    key: LeadJourneyPhase;
    label: string;
    hint: string;
    stages: LeadStage[];
}

/** Board columns grouped by phase, in funnel order; empty phases are left out. */
export function journeyPhaseGroups(funnel: LeadFunnel): JourneyPhaseGroup[] {
    return JOURNEY_PHASES.map((phase) => ({
        ...phase,
        stages: funnel.stages.filter((stage) => stagePhase(stage) === phase.key),
    })).filter((group) => group.stages.length > 0);
}

/** Stages where people left the journey (shown in a separate panel). */
export const exitStages = (funnel: LeadFunnel): LeadStage[] => funnel.stages.filter((stage) => stage.kind === 'lost');

/** Latest stage change per lead, from `lead_events` rows of kind `stage`. */
export function lastStageMoves(events: readonly { lead_id: string; created_at: string }[]): Record<string, string> {
    const latest: Record<string, string> = {};
    for (const event of events) {
        const at = Date.parse(event.created_at);
        if (!Number.isFinite(at)) continue;
        const current = latest[event.lead_id];
        if (!current || Date.parse(current) < at) latest[event.lead_id] = event.created_at;
    }
    return latest;
}

export interface UpcomingAppointment { start: string; serviceName: string; professionalName: string; contactConfirmed: boolean }

/** The first confirmed appointment from `now` on, per lead. */
export function nextAppointments(
    appointments: readonly (UpcomingAppointment & { leadId: string | null; status: string })[],
    now: number,
): Record<string, UpcomingAppointment> {
    const next: Record<string, UpcomingAppointment> = {};
    for (const item of appointments) {
        if (!item.leadId || item.status !== 'confirmed') continue;
        const at = Date.parse(item.start);
        if (!Number.isFinite(at) || at < now) continue;
        const current = next[item.leadId];
        if (!current || Date.parse(current.start) > at) {
            next[item.leadId] = { start: item.start, serviceName: item.serviceName, professionalName: item.professionalName, contactConfirmed: item.contactConfirmed };
        }
    }
    return next;
}

export interface JourneyCardState {
    /** Whole days since the last stage change (or arrival). */
    days: number | null;
    /** Open stage and no movement for JOURNEY_STALLED_DAYS or more. */
    stalled: boolean;
    /** Appointment ahead, when there is one; it replaces the stage's next step. */
    appointment: UpcomingAppointment | null;
    nextStep: string | null;
}

export function journeyCardState(
    funnel: LeadFunnel,
    lead: Pick<Lead, 'id' | 'status' | 'created_at'>,
    context: { lastMoves: Record<string, string>; appointments: Record<string, UpcomingAppointment>; now: number },
): JourneyCardState {
    const key = leadStageKeyFor(funnel, lead.status);
    const stage = funnel.stages.find((item) => item.key === key);
    const since = Date.parse(context.lastMoves[lead.id] || lead.created_at);
    const days = Number.isFinite(since) ? Math.max(0, Math.floor((context.now - since) / 86_400_000)) : null;
    const appointment = context.appointments[lead.id] ?? null;
    return {
        days,
        stalled: stage?.kind === 'open' && !appointment && days !== null && days >= JOURNEY_STALLED_DAYS,
        appointment,
        nextStep: stage?.nextStep ?? null,
    };
}

export const JOURNEY_QUICK_FILTERS = ['all', 'mine', 'stalled'] as const;
export type JourneyQuickFilter = typeof JOURNEY_QUICK_FILTERS[number];
export const JOURNEY_QUICK_FILTER_LABELS: Readonly<Record<JourneyQuickFilter, string>> = Object.freeze({
    all: 'Todas', mine: 'Minhas', stalled: 'Paradas',
});

export function matchesJourneyQuickFilter(filter: JourneyQuickFilter, lead: Pick<Lead, 'owner_id'>, state: JourneyCardState, userId: string | null): boolean {
    if (filter === 'mine') return Boolean(userId) && lead.owner_id === userId;
    if (filter === 'stalled') return state.stalled;
    return true;
}

/** "há 1 dia", "há 4 dias", "hoje". */
export function formatDaysAgo(days: number | null): string {
    if (days === null) return '';
    if (days === 0) return 'hoje';
    return days === 1 ? 'há 1 dia' : `há ${days} dias`;
}

/** "Hoje 16:30", "Amanhã 09:00" or "ter. 02/12 19:00" in the organization's time zone. */
export function formatAppointmentShort(iso: string, timeZone: string, now: number): string {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return '';
    const dayKey = (value: number) => { const p = zonedParts(value, timeZone); return Date.UTC(p.year, p.month - 1, p.day); };
    const diff = Math.round((dayKey(at) - dayKey(now)) / 86_400_000);
    const hour = formatSlotHour(iso, timeZone);
    if (diff === 0) return `Hoje ${hour}`;
    if (diff === 1) return `Amanhã ${hour}`;
    const day = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(at)).replace(',', '');
    return `${day} ${hour}`;
}
