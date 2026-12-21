import type { Lead } from '@/types/lead';

/**
 * Lead journey history (table `lead_events`) and the Kanban filters that the
 * journey needs: origin, unit, owner and arrival period. Pure helpers, shared
 * by the server and the browser.
 */

export const LEAD_EVENT_KINDS = ['created', 'stage', 'owner', 'converted'] as const;
export type LeadEventKind = typeof LEAD_EVENT_KINDS[number];

export const LEAD_EVENT_ACTORS = ['user', 'agent', 'integration', 'system'] as const;
export type LeadEventActor = typeof LEAD_EVENT_ACTORS[number];

export interface LeadEvent {
    id: string;
    kind: LeadEventKind;
    fromStatus: string | null;
    toStatus: string | null;
    lostReason: string | null;
    ownerName: string | null;
    actorType: LeadEventActor;
    actorName: string | null;
    createdAt: string;
}

/** A member of the organization who can own leads. */
export interface LeadMember { id: string; name: string }

const ACTOR_LABELS: Record<LeadEventActor, string> = {
    user: 'Equipe',
    agent: 'Assistente virtual',
    integration: 'Integração',
    system: 'Sistema',
};

/** Who did it, in words: the person's name, or the assistant / integration. */
export function leadEventActorLabel(event: Pick<LeadEvent, 'actorType' | 'actorName'>): string {
    if (event.actorType === 'user' && event.actorName) return event.actorName;
    return ACTOR_LABELS[event.actorType] || ACTOR_LABELS.system;
}

/** One line that says what happened, with stage names from the funnel. */
export function describeLeadEvent(event: LeadEvent, stageLabel: (status: string | null) => string): string {
    switch (event.kind) {
        case 'created':
            return event.toStatus ? `Lead criado em ${stageLabel(event.toStatus)}` : 'Lead criado';
        case 'stage':
            return event.fromStatus
                ? `${stageLabel(event.fromStatus)} → ${stageLabel(event.toStatus)}`
                : `Movido para ${stageLabel(event.toStatus)}`;
        case 'owner':
            return event.ownerName ? `Responsável: ${event.ownerName}` : 'Responsável removido';
        case 'converted':
            return 'Convertido em cliente e oportunidade';
        default:
            return 'Atualização';
    }
}

/** Display name of the lead owner: a member when set, else the legacy text. */
export function leadOwnerName(lead: Pick<Lead, 'owner' | 'owner_id'>, members: LeadMember[]): string | null {
    if (lead.owner_id) {
        const member = members.find((item) => item.id === lead.owner_id);
        if (member) return member.name;
    }
    return lead.owner?.trim() || null;
}

export const LEAD_PERIODS = [
    { key: 'all', label: 'Qualquer data', days: null },
    { key: '7', label: 'Últimos 7 dias', days: 7 },
    { key: '30', label: 'Últimos 30 dias', days: 30 },
    { key: '90', label: 'Últimos 90 dias', days: 90 },
] as const;
export type LeadPeriodKey = typeof LEAD_PERIODS[number]['key'];

/** Sentinel for "no owner" in the owner filter. */
export const LEAD_NO_OWNER = 'none';

export interface LeadJourneyFilters {
    source: string;   // 'all' or a source
    unit: string;     // 'all' or a unit
    owner: string;    // 'all', LEAD_NO_OWNER or a member id
    period: LeadPeriodKey;
}

export const EMPTY_LEAD_JOURNEY_FILTERS: LeadJourneyFilters = { source: 'all', unit: 'all', owner: 'all', period: 'all' };

export const leadSourceOf = (lead: Pick<Lead, 'source' | 'origin'>) => (lead.source || lead.origin || '').trim();

/** Clinical display label for the known legacy import marker; stored values stay unchanged. */
export function leadSourceLabel(source: string | null | undefined, care = false): string {
    const value = (source || '').trim();
    if (care && value.toLocaleLowerCase('pt-BR') === 'kommo') return 'Origem importada';
    return value;
}

export function matchesLeadJourneyFilters(lead: Lead, filters: LeadJourneyFilters, now = Date.now()): boolean {
    if (filters.source !== 'all' && leadSourceOf(lead) !== filters.source) return false;
    if (filters.unit !== 'all' && (lead.unit || '').trim() !== filters.unit) return false;
    if (filters.owner === LEAD_NO_OWNER && lead.owner_id) return false;
    if (filters.owner !== 'all' && filters.owner !== LEAD_NO_OWNER && lead.owner_id !== filters.owner) return false;
    const period = LEAD_PERIODS.find((item) => item.key === filters.period);
    if (period?.days) {
        const created = Date.parse(lead.created_at);
        if (!Number.isFinite(created) || now - created > period.days * 86_400_000) return false;
    }
    return true;
}

/** Distinct, sorted, non-empty values for a filter's options. */
export function leadFilterOptions(leads: Lead[], pick: (lead: Lead) => string | null | undefined): string[] {
    return Array.from(new Set(leads.map((lead) => (pick(lead) || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Interest choices from the agenda's and the assistant's services, in order, without repeats (case-insensitive). */
export function leadInterestOptions(...lists: Array<Array<{ name: string }>>): string[] {
    const seen = new Set<string>();
    const options: string[] = [];
    for (const list of lists) {
        for (const item of list) {
            const name = (item?.name || '').trim();
            const key = name.toLocaleLowerCase('pt-BR');
            if (!name || seen.has(key)) continue;
            seen.add(key);
            options.push(name);
        }
    }
    return options;
}
