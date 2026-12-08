/**
 * Painel da TV: the owner's view of the whole clinic on one screen, read
 * from far away and refreshed on its own. Pure: the server loads the rows
 * of one organization and calls `computeOwnerDashboard`; the browser only
 * renders the result. No patient name ever goes into the result.
 *
 * Windows: the headline numbers compare the last 30 days with the 30 days
 * before; the trend covers the last 6 calendar months; the agenda looks at
 * the next 7 days.
 */
import { leadChannelOf } from './lead-journey-report';
import { leadStageKeyFor, leadStageKind, type LeadFunnel } from './lead-funnel';
import { computeAttendanceReport, patientAlerts, type AttendanceRow } from './attendance-insights';
import { zonedParts } from './scheduling';
import type { SurveyReport } from './patient-survey';

const DAY = 86_400_000;
/** app_settings key of the TV link that opens the panel without signing in (only a hash of its token is kept). */
export const OWNER_TV_LINK_KEY = 'owner_tv_link';
/** The token of a TV link: 48 hex characters. */
export const OWNER_TV_TOKEN = /^[a-f0-9]{48}$/;

export const OWNER_DASHBOARD_RULES = Object.freeze({
    windowDays: 30,
    months: 6,
    originsDays: 90,
    agendaDays: 7,
    /** A new contact still in the first stage after this many days counts as "parado". */
    stalledDays: 2,
    /** Rows of the professionals table. */
    professionals: 10,
    /** Minimum survey answers before a professional's rating shows. */
    minSurveyAnswers: 3,
    /** Shortest session assumed when a professional has no service with a duration. */
    defaultSlotMinutes: 50,
});

export interface DashboardLead {
    id: string;
    status: string;
    source: string | null;
    origin?: string | null;
    utm_source?: string | null;
    utm_medium?: string | null;
    lost_reason: string | null;
    created_at: string;
}
export interface DashboardEvent { lead_id: string; kind: string; from_status: string | null; to_status: string | null; created_at: string }

export interface DashboardAgendaItem { start: string; end: string; status: string; professionalId: string | null; professionalName: string }
export interface DashboardFreeWindow { professionalId: string; professionalName: string; start: string; end: string; kind?: 'single_date' | 'every_week' }
export interface DashboardProfessional { id: string; name: string; units: string[]; slotMinutes: number }

export interface OwnerDashboardInput {
    now: number;
    timeZone: string;
    funnel: LeadFunnel;
    leads: readonly DashboardLead[];
    events: readonly DashboardEvent[];
    /** Appointments since 6 months ago (for cancellations, misses and alerts); null without an agenda. */
    attendance: readonly AttendanceRow[] | null;
    /** The next 7 days of the official agenda; null when it did not answer. */
    agenda: { appointments: readonly DashboardAgendaItem[]; free: readonly DashboardFreeWindow[] } | null;
    professionals: readonly DashboardProfessional[];
    survey: SurveyReport | null;
    /** The official agenda is outside the CRM: cancellations and misses count only what passes through the CRM. */
    partialAttendance?: boolean;
}

export interface Trend { value: number; previous: number }
export interface LabeledCount { label: string; count: number }

export interface OwnerDashboard {
    generatedAt: string;
    timeZone: string;
    kpis: {
        newContacts: Trend;
        newPatients: Trend;
        /** Of the contacts of the last 30 days, % that already reached ongoing care. */
        conversionRate: number | null;
        activePatients: number;
        stopped: Trend;
        /** Stopped in 30 days ÷ (active + stopped). */
        churnRate: number | null;
        occupancy: number | null;
        freeSlots: number | null;
        satisfaction: { average: number | null; nps: number | null; answers: number } | null;
    };
    wonLabel: string;
    /** Contacts of the last 30 days and how far they got (each line counts who got there or further). */
    funnel: LabeledCount[];
    instagram: { total: number; converted: number; open: number; stalled: number; lost: LabeledCount[] } | null;
    origins: LabeledCount[];
    months: Array<{ key: string; label: string; newContacts: number; newPatients: number; stopped: number }>;
    attendance: {
        sessions: number;
        cancelRate: number | null;
        noShowRate: number | null;
        risk: number;
        gone: number;
        reasons: LabeledCount[];
        worstWeekday: { label: string; rate: number; average: number } | null;
        partial: boolean;
    } | null;
    agenda: {
        occupancy: number | null;
        freeSlots: number;
        freeSingle: number;
        freeWeekly: number;
        units: Array<{ label: string; occupancy: number | null; freeSlots: number }>;
        /** Each of the next 7 days (local), with its free slots and occupancy. */
        days: Array<{ key: string; label: string; occupancy: number | null; freeSlots: number }>;
    } | null;
    professionals: Array<{ name: string; occupancy: number | null; freeSlots: number; held: number; missRate: number | null; rating: number | null }>;
    /** Plain observations computed from the numbers; the AI may rewrite them. */
    facts: string[];
}

const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : null);
const WEEKDAYS_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const fmtPct = (value: number) => `${String(Math.round(value)).replace('.', ',')}%`;

function monthKey(at: number, timeZone: string): string {
    const parts = zonedParts(at, timeZone);
    return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
}

/** Short label of where a person came from, for the origins chart. */
export function originLabel(lead: DashboardLead): string {
    const channel = leadChannelOf({ source: lead.source || lead.origin || null, utm_source: lead.utm_source, utm_medium: lead.utm_medium });
    if (channel.key.startsWith('ad:')) return `Anúncio ${channel.key.slice(3)}`;
    if (channel.key === 'profile:instagram') return 'Perfil do Instagram';
    if (channel.key === 'whatsapp') return 'WhatsApp direto';
    const typed = (lead.source || lead.origin || '').trim();
    if (!typed) return 'Sem origem';
    return typed.charAt(0).toLocaleUpperCase('pt-BR') + typed.slice(1);
}

export function isInstagramLead(lead: DashboardLead): boolean {
    const key = leadChannelOf({ source: lead.source || lead.origin || null, utm_source: lead.utm_source, utm_medium: lead.utm_medium }).key;
    if (key === 'ad:Instagram' || key === 'profile:instagram') return true;
    return /instagram/i.test(`${lead.source || ''} ${lead.origin || ''} ${lead.utm_source || ''}`);
}

function topCounts(map: Map<string, number>, limit: number): LabeledCount[] {
    const sorted = [...map].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'));
    if (sorted.length <= limit) return sorted;
    const rest = sorted.slice(limit - 1).reduce((sum, item) => sum + item.count, 0);
    return [...sorted.slice(0, limit - 1), { label: 'Outros', count: rest }];
}

export function computeOwnerDashboard(input: OwnerDashboardInput): OwnerDashboard {
    const { now, timeZone, funnel, leads } = input;
    const rules = OWNER_DASHBOARD_RULES;
    const windowStart = now - rules.windowDays * DAY;
    const previousStart = windowStart - rules.windowDays * DAY;
    const keyOf = (status: string | null | undefined) => leadStageKeyFor(funnel, status);
    const kindOf = (status: string | null | undefined) => leadStageKind(funnel, keyOf(status));
    const wonStage = funnel.stages.find((stage) => stage.kind === 'won');
    const wonKeys = new Set(funnel.stages.filter((stage) => stage.kind === 'won').map((stage) => stage.key));
    const closedKeys = new Set(funnel.stages.filter((stage) => stage.kind === 'closed').map((stage) => stage.key));

    // When each person started care and when they stopped, from the history;
    // people brought from another system without history count from the day
    // they arrived, if they are (or were) in care.
    const starts = new Map<string, number[]>();
    const stops = new Map<string, number[]>();
    const withStageHistory = new Set<string>();
    const visited = new Map<string, Set<string>>();
    for (const event of input.events) {
        const at = Date.parse(event.created_at);
        if (!Number.isFinite(at)) continue;
        const to = event.to_status ? keyOf(event.to_status) : null;
        const set = visited.get(event.lead_id) || new Set<string>();
        if (to) set.add(to);
        if (event.from_status) set.add(keyOf(event.from_status));
        visited.set(event.lead_id, set);
        if (event.kind !== 'stage' || !to) continue;
        withStageHistory.add(event.lead_id);
        const from = event.from_status ? keyOf(event.from_status) : null;
        if (wonKeys.has(to) && !(from && wonKeys.has(from))) starts.set(event.lead_id, [...(starts.get(event.lead_id) || []), at]);
        if (closedKeys.has(to) && !(from && closedKeys.has(from))) stops.set(event.lead_id, [...(stops.get(event.lead_id) || []), at]);
    }
    for (const lead of leads) {
        if (withStageHistory.has(lead.id)) continue;
        const kind = kindOf(lead.status);
        const at = Date.parse(lead.created_at);
        if ((kind === 'won' || kind === 'closed') && Number.isFinite(at)) starts.set(lead.id, [at]);
    }
    const countIn = (map: Map<string, number[]>, from: number, to: number) => {
        let count = 0;
        for (const list of map.values()) if (list.some((at) => at >= from && at < to)) count++;
        return count;
    };

    const created = (from: number, to: number) => leads.filter((lead) => { const at = Date.parse(lead.created_at); return at >= from && at < to; });
    const cohort = created(windowStart, now + 1);
    const previousCohort = created(previousStart, windowStart);

    // Funnel: the stages a contact walks before care, then care itself.
    const path = funnel.stages.filter((stage) => stage.kind === 'open' && stage.phase !== 'after');
    const order = [...path.map((stage) => stage.key), ...(wonStage ? [wonStage.key] : [])];
    const furthest = (lead: DashboardLead) => {
        const seen = new Set(visited.get(lead.id) || []);
        seen.add(keyOf(lead.status));
        let index = 0;
        for (const key of seen) {
            if (closedKeys.has(key) || wonKeys.has(key)) { index = Math.max(index, order.length - 1); continue; }
            const position = order.indexOf(key);
            if (position > index) index = position;
        }
        return index;
    };
    const reachedWon = (lead: DashboardLead) => wonStage ? furthest(lead) >= order.length - 1 : false;
    const depth = cohort.map(furthest);
    const funnelRows: LabeledCount[] = order.map((key, index) => ({
        label: index === 0 ? 'Contatos' : funnel.stages.find((stage) => stage.key === key)?.label || key,
        count: depth.filter((value) => value >= index).length,
    }));
    const converted = cohort.filter(reachedWon).length;

    const activePatients = leads.filter((lead) => kindOf(lead.status) === 'won').length;
    const stopped30 = countIn(stops, windowStart, now + 1);

    // Instagram: of the people who came from Instagram in 30 days, who did not become patients and why.
    const instagramLeads = cohort.filter(isInstagramLead);
    const firstKey = funnel.stages[0]?.key;
    const lostReasons = new Map<string, number>();
    let instagramOpen = 0, instagramStalled = 0;
    for (const lead of instagramLeads) {
        if (reachedWon(lead)) continue;
        const kind = kindOf(lead.status);
        if (kind === 'lost') {
            const reason = lead.lost_reason?.trim() || 'Sem motivo registrado';
            lostReasons.set(reason, (lostReasons.get(reason) || 0) + 1);
        } else {
            instagramOpen++;
            if (keyOf(lead.status) === firstKey && now - Date.parse(lead.created_at) > rules.stalledDays * DAY) instagramStalled++;
        }
    }
    const instagramConverted = instagramLeads.filter(reachedWon).length;

    // Origins of the people who started care in the last 90 days.
    const originsFrom = now - rules.originsDays * DAY;
    const origins = new Map<string, number>();
    for (const lead of leads) {
        if (!(starts.get(lead.id) || []).some((at) => at >= originsFrom && at <= now)) continue;
        const label = originLabel(lead);
        origins.set(label, (origins.get(label) || 0) + 1);
    }

    // Six calendar months, the current one included.
    const nowParts = zonedParts(now, timeZone);
    const months: OwnerDashboard['months'] = [];
    for (let back = rules.months - 1; back >= 0; back--) {
        const date = new Date(Date.UTC(nowParts.year, nowParts.month - 1 - back, 1));
        const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
        months.push({ key, label: MONTHS[date.getUTCMonth()], newContacts: 0, newPatients: 0, stopped: 0 });
    }
    const monthIndex = new Map(months.map((month, index) => [month.key, index]));
    for (const lead of leads) {
        const index = monthIndex.get(monthKey(Date.parse(lead.created_at), timeZone));
        if (index !== undefined) months[index].newContacts++;
    }
    for (const [map, field] of [[starts, 'newPatients'], [stops, 'stopped']] as const) {
        for (const list of map.values()) {
            const seen = new Set<number>();
            for (const at of list) {
                const index = monthIndex.get(monthKey(at, timeZone));
                if (index !== undefined && !seen.has(index)) { months[index][field]++; seen.add(index); }
            }
        }
    }

    // Cancellations, misses and patients about to stop.
    let attendance: OwnerDashboard['attendance'] = null;
    const professionalAttendance = new Map<string, { held: number; missRate: number | null }>();
    if (input.attendance) {
        const report = computeAttendanceReport({ period: '30', rows: input.attendance, now, timeZone, leadNames: () => null });
        const statusOf = new Map(leads.map((lead) => [lead.id, lead.status]));
        const alerts = patientAlerts(input.attendance, now, (leadId) => {
            const status = statusOf.get(leadId);
            return status ? { name: '', kind: kindOf(status) } : null;
        });
        const reasons = new Map<string, number>();
        for (const group of report.cancelGroups) for (const item of group.reasons) reasons.set(item.reason, (reasons.get(item.reason) || 0) + item.count);
        if (report.totals.noShow) reasons.set('Faltou', report.totals.noShow);
        const missOf = (row: { total: number; patientCancelled: number; noShow: number }) => pct(row.patientCancelled + row.noShow, row.total);
        const average = missOf(report.totals);
        const worst = report.weekdays.filter((day) => day.total >= 10)
            .map((day) => ({ label: day.label, rate: missOf(day) ?? 0 }))
            .sort((a, b) => b.rate - a.rate)[0];
        for (const row of report.professionals) professionalAttendance.set(row.key, { held: row.held, missRate: missOf(row) });
        attendance = {
            sessions: report.totals.total,
            cancelRate: report.totals.patientCancelRate,
            noShowRate: report.totals.noShowRate,
            risk: alerts.risk.length,
            gone: alerts.gone.length,
            reasons: topCounts(reasons, 4),
            worstWeekday: worst && average !== null && worst.rate >= average * 1.5 && worst.rate - average >= 5 ? { label: worst.label, rate: worst.rate, average } : null,
            partial: Boolean(input.partialAttendance),
        };
    }

    // Agenda of the next 7 days: booked time ÷ (booked + free time).
    let agenda: OwnerDashboard['agenda'] = null;
    const professionalRows: OwnerDashboard['professionals'] = [];
    if (input.agenda) {
        const until = now + rules.agendaDays * DAY;
        const byId = new Map(input.professionals.map((professional) => [professional.id, professional]));
        const byName = new Map(input.professionals.map((professional) => [professional.name, professional]));
        const find = (id: string | null, name: string) => (id && byId.get(id)) || byName.get(name) || null;
        const load = new Map<string, { name: string; unit: string | null; booked: number; free: number; slots: number }>();
        const days = new Map<string, { label: string; booked: number; free: number; slots: number }>();
        const dayOf = (iso: string) => {
            const parts = zonedParts(Math.max(Date.parse(iso), now), timeZone);
            const key = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
            let item = days.get(key);
            if (!item) {
                const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
                item = { label: `${WEEKDAYS_SHORT[weekday]} ${parts.day}`, booked: 0, free: 0, slots: 0 };
                days.set(key, item);
            }
            return item;
        };
        const entry = (id: string | null, name: string) => {
            const professional = find(id, name);
            const key = professional?.id || `nome:${name}`;
            let item = load.get(key);
            if (!item) {
                item = { name: professional?.name || name, unit: professional && professional.units.length === 1 ? professional.units[0] : null, booked: 0, free: 0, slots: 0 };
                load.set(key, item);
            }
            return item;
        };
        const clip = (start: string, end: string) => {
            const from = Math.max(Date.parse(start), now), to = Math.min(Date.parse(end), until);
            return Number.isFinite(from) && Number.isFinite(to) && to > from ? to - from : 0;
        };
        for (const item of input.agenda.appointments) {
            if (item.status !== 'confirmed') continue;
            const length = clip(item.start, item.end);
            if (!length) continue;
            entry(item.professionalId, item.professionalName).booked += length;
            dayOf(item.start).booked += length;
        }
        let single = 0, weekly = 0, slots = 0;
        for (const window of input.agenda.free) {
            const length = clip(window.start, window.end);
            if (!length) continue;
            const item = entry(window.professionalId, window.professionalName);
            const slotMinutes = find(window.professionalId, window.professionalName)?.slotMinutes || rules.defaultSlotMinutes;
            const count = Math.floor(length / (slotMinutes * 60_000));
            item.free += length;
            item.slots += count;
            slots += count;
            const day = dayOf(window.start);
            day.free += length;
            day.slots += count;
            if (window.kind === 'single_date') single += count;
            else if (window.kind === 'every_week') weekly += count;
        }
        let booked = 0, free = 0;
        const units = new Map<string, { booked: number; free: number; slots: number }>();
        for (const item of load.values()) {
            booked += item.booked; free += item.free;
            if (item.unit) {
                const unit = units.get(item.unit) || { booked: 0, free: 0, slots: 0 };
                unit.booked += item.booked; unit.free += item.free; unit.slots += item.slots;
                units.set(item.unit, unit);
            }
        }
        agenda = {
            occupancy: pct(booked, booked + free),
            freeSlots: slots,
            freeSingle: single,
            freeWeekly: weekly,
            units: [...units].map(([label, unit]) => ({ label, occupancy: pct(unit.booked, unit.booked + unit.free), freeSlots: unit.slots }))
                .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
            days: [...days].sort(([a], [b]) => a.localeCompare(b))
                .map(([key, day]) => ({ key, label: day.label, occupancy: pct(day.booked, day.booked + day.free), freeSlots: day.slots })),
        };
        for (const [key, item] of load) {
            const seen = professionalAttendance.get(key) || professionalAttendance.get(`nome:${item.name}`);
            professionalRows.push({ name: item.name, occupancy: pct(item.booked, item.booked + item.free), freeSlots: item.slots, held: seen?.held ?? 0, missRate: seen?.missRate ?? null, rating: null });
        }
    }
    // Professionals seen only in the attendance (no agenda this week).
    for (const professional of input.professionals) {
        if (professionalRows.some((row) => row.name === professional.name)) continue;
        const seen = professionalAttendance.get(professional.id);
        if (seen?.held) professionalRows.push({ name: professional.name, occupancy: null, freeSlots: 0, held: seen.held, missRate: seen.missRate, rating: null });
    }
    if (input.survey) {
        for (const row of professionalRows) {
            const stat = input.survey.professionals.find((item) => item.label === row.name);
            if (stat && stat.answers >= rules.minSurveyAnswers) row.rating = stat.average;
        }
    }
    professionalRows.sort((a, b) => b.held - a.held || (b.occupancy ?? -1) - (a.occupancy ?? -1) || a.name.localeCompare(b.name, 'pt-BR'));

    const survey = input.survey && input.survey.answered > 0
        ? { average: input.survey.average, nps: input.survey.nps, answers: input.survey.answered }
        : null;

    const dashboard: OwnerDashboard = {
        generatedAt: new Date(now).toISOString(),
        timeZone,
        kpis: {
            newContacts: { value: cohort.length, previous: previousCohort.length },
            newPatients: { value: countIn(starts, windowStart, now + 1), previous: countIn(starts, previousStart, windowStart) },
            conversionRate: pct(converted, cohort.length),
            activePatients,
            stopped: { value: stopped30, previous: countIn(stops, previousStart, windowStart) },
            churnRate: pct(stopped30, activePatients + stopped30),
            occupancy: agenda?.occupancy ?? null,
            freeSlots: agenda ? agenda.freeSlots : null,
            satisfaction: survey,
        },
        wonLabel: wonStage?.label || 'Clientes',
        funnel: funnelRows,
        instagram: instagramLeads.length
            ? { total: instagramLeads.length, converted: instagramConverted, open: instagramOpen, stalled: instagramStalled, lost: topCounts(lostReasons, 3) }
            : null,
        origins: topCounts(origins, 5),
        months,
        attendance,
        agenda,
        professionals: professionalRows.slice(0, rules.professionals),
        facts: [],
    };
    dashboard.facts = dashboardFacts(dashboard);
    return dashboard;
}

const change = (trend: Trend) => (trend.previous > 0 ? Math.round(((trend.value - trend.previous) / trend.previous) * 100) : null);

/**
 * Observations worth saying out loud, most useful first. Only numbers and
 * units, never a patient or professional name (the AI receives these).
 */
export function dashboardFacts(dashboard: OwnerDashboard): string[] {
    const facts: string[] = [];
    const { kpis, instagram, attendance, agenda } = dashboard;
    if (instagram && instagram.stalled > 0) {
        facts.push(`${instagram.stalled} ${instagram.stalled === 1 ? 'contato do Instagram está parado' : 'contatos do Instagram estão parados'} na primeira etapa há mais de ${OWNER_DASHBOARD_RULES.stalledDays} dias. Uma nova tentativa de contato pode recuperar parte deles.`);
    }
    if (instagram && instagram.lost.length) {
        const top = instagram.lost[0];
        facts.push(`Entre quem veio do Instagram e não agendou, o motivo mais comum foi "${top.label}" (${top.count}).`);
    }
    const contacts = change(kpis.newContacts);
    if (contacts !== null && Math.abs(contacts) >= 15) {
        facts.push(`Os novos contatos ${contacts > 0 ? 'subiram' : 'caíram'} ${Math.abs(contacts)}% em relação aos 30 dias anteriores.`);
    }
    if (kpis.conversionRate !== null && kpis.newContacts.value >= 20) {
        facts.push(`${fmtPct(kpis.conversionRate)} dos contatos dos últimos 30 dias já viraram pacientes.`);
    }
    if (attendance?.worstWeekday) {
        const day = attendance.worstWeekday;
        facts.push(`${day.label} tem ${fmtPct(day.rate)} de cancelamentos e faltas, contra ${fmtPct(day.average)} na média. Vale reforçar o lembrete nesse dia.`);
    }
    if (attendance && attendance.risk + attendance.gone > 0) {
        const parts = [];
        if (attendance.risk) parts.push(`${attendance.risk} em risco de parar`);
        if (attendance.gone) parts.push(`${attendance.gone} sem vir há 3 semanas ou mais`);
        facts.push(`Pacientes que pedem atenção: ${parts.join(' e ')}. A lista está na tela Hoje.`);
    }
    if (agenda && agenda.units.length >= 2) {
        const known = agenda.units.filter((unit) => unit.occupancy !== null) as Array<{ label: string; occupancy: number; freeSlots: number }>;
        const sorted = [...known].sort((a, b) => b.occupancy - a.occupancy);
        if (sorted.length >= 2 && sorted[0].occupancy - sorted[sorted.length - 1].occupancy >= 25) {
            const high = sorted[0], low = sorted[sorted.length - 1];
            facts.push(`${high.label} está com ${fmtPct(high.occupancy)} da agenda ocupada e ${low.label} com ${fmtPct(low.occupancy)}: novos pacientes podem ir para ${low.label}.`);
        }
    }
    if (agenda && agenda.freeSingle > 0) {
        facts.push(`${agenda.freeSingle} ${agenda.freeSingle === 1 ? 'vaga avulsa' : 'vagas avulsas'} (só naquela data) nos próximos 7 dias: boas para triagem ou lista de espera.`);
    }
    const churn = change(kpis.stopped);
    if (churn !== null && churn >= 20 && kpis.stopped.value >= 3) {
        facts.push(`Mais pacientes pararam nos últimos 30 dias (${kpis.stopped.value}) do que nos 30 anteriores (${kpis.stopped.previous}).`);
    }
    if (kpis.satisfaction?.nps !== null && kpis.satisfaction?.nps !== undefined && kpis.satisfaction.answers >= 5) {
        facts.push(`A nota de recomendação (NPS) dos pacientes está em ${kpis.satisfaction.nps}, com ${kpis.satisfaction.answers} respostas.`);
    }
    return facts;
}

/** What goes to the AI: the numbers of the screen and the observations, never a name. */
export function insightsInput(dashboard: OwnerDashboard): string {
    const { kpis } = dashboard;
    const lines = [
        `Últimos 30 dias (comparado aos 30 anteriores):`,
        `- Novos contatos: ${kpis.newContacts.value} (antes ${kpis.newContacts.previous})`,
        `- Viraram pacientes: ${kpis.newPatients.value} (antes ${kpis.newPatients.previous}); conversão dos contatos do período: ${kpis.conversionRate ?? 'sem dados'}%`,
        `- Pacientes em acompanhamento agora: ${kpis.activePatients}`,
        `- Pararam (encerrados): ${kpis.stopped.value} (antes ${kpis.stopped.previous}); churn ${kpis.churnRate ?? 'sem dados'}%`,
        `- Ocupação da agenda nos próximos 7 dias: ${kpis.occupancy ?? 'sem dados'}%; vagas livres: ${kpis.freeSlots ?? 'sem dados'}`,
        `- Satisfação: média ${kpis.satisfaction?.average ?? 'sem dados'} (1 a 5), NPS ${kpis.satisfaction?.nps ?? 'sem dados'}`,
        `Funil dos contatos do período: ${dashboard.funnel.map((row) => `${row.label} ${row.count}`).join(' → ')}`,
    ];
    if (dashboard.instagram) {
        lines.push(`Instagram: ${dashboard.instagram.total} contatos, ${dashboard.instagram.converted} viraram pacientes, ${dashboard.instagram.open} ainda em aberto (${dashboard.instagram.stalled} parados na primeira etapa), motivos de quem saiu: ${dashboard.instagram.lost.map((item) => `${item.label} ${item.count}`).join(', ') || 'nenhum'}`);
    }
    if (dashboard.origins.length) lines.push(`Origem dos novos pacientes (90 dias): ${dashboard.origins.map((item) => `${item.label} ${item.count}`).join(', ')}`);
    lines.push(`Meses (contatos / novos pacientes / pararam): ${dashboard.months.map((month) => `${month.label} ${month.newContacts}/${month.newPatients}/${month.stopped}`).join(', ')}`);
    if (dashboard.attendance) {
        const item = dashboard.attendance;
        lines.push(`Sessões em 30 dias: ${item.sessions}; cancelamentos do paciente ${item.cancelRate ?? 0}%, faltas ${item.noShowRate ?? 0}%; em risco ${item.risk}, sumiram ${item.gone}; motivos: ${item.reasons.map((reason) => `${reason.label} ${reason.count}`).join(', ') || 'nenhum'}`);
    }
    if (dashboard.agenda?.units.length) lines.push(`Ocupação por unidade: ${dashboard.agenda.units.map((unit) => `${unit.label} ${unit.occupancy ?? '-'}% (${unit.freeSlots} vagas)`).join(', ')}`);
    if (dashboard.facts.length) lines.push('Observações calculadas:', ...dashboard.facts.map((fact) => `- ${fact}`));
    return lines.join('\n');
}

export const OWNER_INSIGHTS_INSTRUCTIONS = [
    'Você ajuda o dono de uma clínica a entender os números da clínica, mostrados numa TV na sala dele.',
    'Receberá os números do painel (sem nomes de pessoas).',
    'Escreva de 3 a 5 frases curtas em português do Brasil, linguagem simples, sem jargão, cada uma em uma linha começando com "- ".',
    'Cada frase traz um fato com número e, quando fizer sentido, uma ação prática para a equipe.',
    'Comece pelo que mais afeta pacientes novos e pacientes que podem parar.',
    'Use só os números recebidos. Não invente dados nem causas. Se faltar dado, não comente sobre ele.',
    'Máximo de 160 caracteres por frase. Sem títulos, sem emojis.',
].join('\n');

/** The AI's lines, cleaned: 3 to 5 short sentences, or null when the answer is not usable. */
export function parseInsights(text: string): string[] | null {
    const lines = text.split('\n').map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((line) => line.length >= 12);
    const items = lines.slice(0, 5).map((line) => (line.length > 220 ? `${line.slice(0, 217).trimEnd()}…` : line));
    return items.length >= 2 ? items : null;
}
