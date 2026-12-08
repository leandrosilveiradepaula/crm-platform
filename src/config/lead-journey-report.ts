import type { ProfessionalLoadRow } from './agenda-insights';
import { LEAD_LOSS_REASON_NO_ANSWER, LEAD_STATUS_EVALUATION_SCHEDULED, leadStageKeyFor, leadStageKind, type LeadFunnel } from './lead-funnel';

/**
 * Lead journey indicators, computed from the leads that arrived in a period
 * and their recorded history (`lead_events`). Pure: the server loads the rows
 * of one organization and calls this; the browser only renders the result.
 */

export const LEAD_REPORT_PERIODS = [
    { key: '30', label: 'Últimos 30 dias', days: 30 },
    { key: '90', label: 'Últimos 90 dias', days: 90 },
    { key: '365', label: 'Últimos 12 meses', days: 365 },
    { key: 'all', label: 'Desde o início', days: null },
] as const;
export type LeadReportPeriod = typeof LEAD_REPORT_PERIODS[number]['key'];
export const isLeadReportPeriod = (value: unknown): value is LeadReportPeriod =>
    LEAD_REPORT_PERIODS.some((period) => period.key === value);

export interface LeadReportLead {
    id: string;
    status: string;
    source: string | null;
    owner_id: string | null;
    lost_reason: string | null;
    created_at: string;
}

export interface LeadReportEvent {
    lead_id: string;
    kind: string;
    from_status: string | null;
    to_status: string | null;
    created_at: string;
}

export interface LeadReportRow { key: string; label: string; leads: number; won: number; rate: number | null }
export interface LeadReportStage { key: string; label: string; kind: string; reached: number; share: number | null; current: number; medianDays: number | null; measured: number }
export interface LeadReportReason { reason: string; count: number }

export interface LeadJourneyReport {
    period: LeadReportPeriod;
    total: number;
    open: number;
    won: number;
    lost: number;
    wonRate: number | null;
    lostRate: number | null;
    /** True when no lead of the period has recorded history (legacy data). */
    historyMissing: boolean;
    stages: LeadReportStage[];
    sources: LeadReportRow[];
    owners: LeadReportRow[];
    reasons: LeadReportReason[];
    /** Care funnel by channel (agenda on); added by the server action. */
    care?: CareReportRow[] | null;
    /** Cancellation reasons and load per professional (agenda on); added by the server action. */
    /**
     * Agenda by professional; `detailed` (administrators) adds who came and
     * missed per professional and the cancellation reasons.
     */
    agenda?: { cancelReasons: { reason: string; count: number }[]; professionals: ProfessionalLoadRow[]; detailed: boolean } | null;
    /** The viewer may open "Cancelamentos e faltas" (administrators). */
    attendanceReport?: boolean;
    /** The viewer may open the "Painel da TV" (administrators). */
    ownerDashboard?: boolean;
}

const DAY = 86_400_000;
const rate = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : null);

function median(values: number[]): number | null {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return Math.round(value * 10) / 10;
}

export function leadReportCutoff(period: LeadReportPeriod, now = Date.now()): string | null {
    const days = LEAD_REPORT_PERIODS.find((item) => item.key === period)?.days;
    return days ? new Date(now - days * DAY).toISOString() : null;
}

export function computeLeadJourneyReport(
    funnel: LeadFunnel,
    period: LeadReportPeriod,
    leads: readonly LeadReportLead[],
    events: readonly LeadReportEvent[],
    memberNames: ReadonlyMap<string, string>,
): LeadJourneyReport {
    const key = (status: string | null | undefined) => leadStageKeyFor(funnel, status);
    const kindOf = (status: string) => leadStageKind(funnel, key(status));
    const byLead = new Map<string, LeadReportEvent[]>();
    for (const event of events) {
        const list = byLead.get(event.lead_id);
        if (list) list.push(event); else byLead.set(event.lead_id, [event]);
    }

    const reached = new Map<string, number>();
    const durations = new Map<string, number[]>();
    let won = 0, lost = 0, withHistory = 0;

    for (const lead of leads) {
        const history = (byLead.get(lead.id) || []).slice().sort((a, b) => a.created_at.localeCompare(b.created_at));
        if (history.length) withHistory++;
        const visited = new Set<string>([key(lead.status)]);
        const created = history.find((event) => event.kind === 'created');
        let stage = created?.to_status ? key(created.to_status) : null;
        let enteredAt = Date.parse(created?.created_at || lead.created_at);
        if (stage) visited.add(stage);
        for (const event of history) {
            if (event.kind !== 'stage' || !event.to_status) continue;
            const from = event.from_status ? key(event.from_status) : stage;
            const at = Date.parse(event.created_at);
            if (from) {
                visited.add(from);
                if (Number.isFinite(at) && Number.isFinite(enteredAt) && at >= enteredAt) {
                    const list = durations.get(from) || [];
                    list.push((at - enteredAt) / DAY);
                    durations.set(from, list);
                }
            }
            stage = key(event.to_status);
            visited.add(stage);
            enteredAt = at;
        }
        for (const visitedKey of visited) reached.set(visitedKey, (reached.get(visitedKey) || 0) + 1);
        const currentKind = kindOf(lead.status);
        if (currentKind === 'won' || visited.has(funnel.stages.find((item) => item.kind === 'won')?.key || '')) won++;
        else if (currentKind === 'lost') lost++;
    }

    const total = leads.length;
    const currentCounts = new Map<string, number>();
    for (const lead of leads) currentCounts.set(key(lead.status), (currentCounts.get(key(lead.status)) || 0) + 1);

    const stages: LeadReportStage[] = funnel.stages.map((stage) => ({
        key: stage.key, label: stage.label, kind: stage.kind,
        reached: reached.get(stage.key) || 0,
        share: rate(reached.get(stage.key) || 0, total),
        current: currentCounts.get(stage.key) || 0,
        medianDays: median(durations.get(stage.key) || []),
        measured: (durations.get(stage.key) || []).length,
    }));

    const wonKey = funnel.stages.find((item) => item.kind === 'won')?.key;
    const reachedWon = (lead: LeadReportLead) => {
        if (kindOf(lead.status) === 'won') return true;
        return (byLead.get(lead.id) || []).some((event) => event.kind === 'stage' && key(event.to_status) === wonKey);
    };
    const group = (pick: (lead: LeadReportLead) => { key: string; label: string }): LeadReportRow[] => {
        const rows = new Map<string, LeadReportRow>();
        for (const lead of leads) {
            const { key: groupKey, label } = pick(lead);
            const row = rows.get(groupKey) || { key: groupKey, label, leads: 0, won: 0, rate: null };
            row.leads++;
            if (reachedWon(lead)) row.won++;
            rows.set(groupKey, row);
        }
        return [...rows.values()]
            .map((row) => ({ ...row, rate: rate(row.won, row.leads) }))
            .sort((a, b) => b.leads - a.leads || a.label.localeCompare(b.label, 'pt-BR'));
    };

    const reasons = new Map<string, number>();
    for (const lead of leads) {
        if (kindOf(lead.status) !== 'lost') continue;
        const reason = lead.lost_reason?.trim() || 'Sem motivo registrado';
        reasons.set(reason, (reasons.get(reason) || 0) + 1);
    }

    return {
        period, total,
        open: leads.filter((lead) => kindOf(lead.status) === 'open').length,
        won, lost,
        wonRate: rate(won, total), lostRate: rate(lost, total),
        historyMissing: total > 0 && withHistory === 0,
        stages,
        sources: group((lead) => {
            const source = lead.source?.trim();
            return source ? { key: source, label: source } : { key: '', label: 'Sem origem' };
        }),
        owners: group((lead) => (lead.owner_id
            ? { key: lead.owner_id, label: memberNames.get(lead.owner_id) || 'Usuário removido' }
            : { key: '', label: 'Sem responsável' })),
        reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count }))
            .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, 'pt-BR')),
    };
}

/** How a lead reached the organization, by the marks the WhatsApp intake leaves. */
export function leadChannelOf(lead: { source: string | null; utm_source?: string | null; utm_medium?: string | null }): { key: string; label: string } {
    const medium = (lead.utm_medium || '').toLowerCase();
    const source = (lead.utm_source || '').toLowerCase();
    if (medium === 'click_to_whatsapp' || medium === 'post_to_whatsapp') {
        const network = source === 'instagram' ? 'Instagram' : source === 'facebook' ? 'Facebook' : 'Meta';
        return { key: `ad:${network}`, label: `Anúncio (${network})` };
    }
    if (medium === 'profile_to_whatsapp') return { key: 'profile:instagram', label: 'Perfil do Instagram' };
    if (source === 'whatsapp') return { key: 'whatsapp', label: 'WhatsApp direto' };
    const typed = lead.source?.trim();
    return typed ? { key: `manual:${typed.toLocaleLowerCase('pt-BR')}`, label: `Cadastro manual: ${typed}` } : { key: 'manual', label: 'Cadastro manual' };
}

export interface CareReportLead extends LeadReportLead { utm_source?: string | null; utm_medium?: string | null }
export interface CareReportAppointment { lead_id: string | null; attendance: string | null }
export interface CareReportRow {
    key: string; label: string;
    leads: number; booked: number; attended: number; noShow: number; noAnswer: number; won: number;
}

/**
 * Care funnel by channel: of the people who arrived through each channel,
 * how many booked, came, missed, left without answering and reached the
 * final stage. "Booked" counts anyone with an appointment or in/after the
 * scheduled stage; "came" and "missed" come from the Agenda marks.
 */
export function computeCareByChannel(funnel: LeadFunnel, leads: readonly CareReportLead[], appointments: readonly CareReportAppointment[]): CareReportRow[] {
    const visits = new Map<string, { any: boolean; attended: boolean; noShow: boolean }>();
    for (const item of appointments) {
        if (!item.lead_id) continue;
        const entry = visits.get(item.lead_id) || { any: false, attended: false, noShow: false };
        entry.any = true;
        if (item.attendance === 'attended') entry.attended = true;
        if (item.attendance === 'no_show') entry.noShow = true;
        visits.set(item.lead_id, entry);
    }
    const rows = new Map<string, CareReportRow>();
    for (const lead of leads) {
        const channel = leadChannelOf(lead);
        const row = rows.get(channel.key) || { ...channel, leads: 0, booked: 0, attended: 0, noShow: 0, noAnswer: 0, won: 0 };
        const key = leadStageKeyFor(funnel, lead.status);
        const kind = leadStageKind(funnel, key);
        const visit = visits.get(lead.id);
        row.leads++;
        if (visit?.any || kind === 'won' || key === LEAD_STATUS_EVALUATION_SCHEDULED) row.booked++;
        if (visit?.attended) row.attended++;
        if (visit?.noShow) row.noShow++;
        if (kind === 'lost' && lead.lost_reason?.trim() === LEAD_LOSS_REASON_NO_ANSWER) row.noAnswer++;
        if (kind === 'won') row.won++;
        rows.set(channel.key, row);
    }
    return [...rows.values()].sort((a, b) => b.leads - a.leads || a.label.localeCompare(b.label, 'pt-BR'));
}
