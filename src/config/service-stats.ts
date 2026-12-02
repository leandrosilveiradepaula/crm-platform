/**
 * Statistics of the service (Conversas): volume, resolution, backlog,
 * response times, the virtual assistant's share and each team member's work,
 * computed from conversations, messages and appointments of a period.
 * Pure functions; the server loads the rows (see ServiceStatsService).
 */
import { waitingSinceFrom } from './service-inbox';

export const SERVICE_STATS_PERIODS = ['7', '30', '90'] as const;
export type ServiceStatsPeriod = typeof SERVICE_STATS_PERIODS[number];
export const SERVICE_STATS_PERIOD_LABELS: Record<ServiceStatsPeriod, string> = { '7': 'Últimos 7 dias', '30': 'Últimos 30 dias', '90': 'Últimos 90 dias' };

export function isServiceStatsPeriod(value: unknown): value is ServiceStatsPeriod {
    return typeof value === 'string' && (SERVICE_STATS_PERIODS as readonly string[]).includes(value);
}

export interface StatsConversationRow {
    id: string; status: string | null; handled_by: string | null; assigned_to: string | null; queue: string | null;
    channel: string | null; created_at: string; closed_at: string | null;
}
export interface StatsMessageRow { conversation_id: string; sender_type: string | null; sender_id: string | null; created_at: string }
export interface StatsAppointmentRow { booked_by_type: string | null; status: string | null; attendance: string | null; created_at: string }
export interface StatsMember { id: string; name: string }

export interface ServiceStatsMemberRow {
    id: string | null; name: string; conversations: number; replies: number; closed: number; medianResponseMinutes: number | null;
}
export interface ServiceStatsDay { day: string; received: number; closed: number }

export interface ServiceStats {
    period: ServiceStatsPeriod;
    received: number;
    open: number;
    closed: number;
    resolutionRate: number | null;
    backlog: number;
    waitingTeam: number;
    medianFirstResponseMinutes: number | null;
    medianTeamResponseMinutes: number | null;
    assistant: { conversations: number; replies: number; resolvedAlone: number; handoffs: number; booked: number; share: number | null };
    members: ServiceStatsMemberRow[];
    queues: { name: string; count: number }[];
    days: ServiceStatsDay[];
}

const MINUTE = 60_000;
const median = (values: number[]): number | null => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return Math.round(value);
};

/** Calendar day (yyyy-mm-dd) of an instant in the time zone. */
export function dayIn(iso: string | number, timeZone: string): string {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
    const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
}

export function serviceStatsCutoff(period: ServiceStatsPeriod, now: number): number {
    return now - Number(period) * 24 * 60 * MINUTE;
}

export function computeServiceStats(input: {
    period: ServiceStatsPeriod; now: number; timeZone: string;
    conversations: StatsConversationRow[]; messages: StatsMessageRow[]; appointments: StatsAppointmentRow[]; members: StatsMember[];
}): ServiceStats {
    const { period, now, timeZone, conversations, members } = input;
    const cutoff = serviceStatsCutoff(period, now);
    const inPeriod = (iso: string | null | undefined) => Boolean(iso) && Date.parse(iso as string) >= cutoff && Date.parse(iso as string) <= now;

    const byConversation = new Map<string, StatsMessageRow[]>();
    for (const message of [...input.messages].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
        const list = byConversation.get(message.conversation_id) || [];
        list.push(message);
        byConversation.set(message.conversation_id, list);
    }

    const received = conversations.filter((row) => inPeriod(row.created_at));
    const closedInPeriod = conversations.filter((row) => row.status === 'closed' && inPeriod(row.closed_at));
    const open = conversations.filter((row) => row.status !== 'closed');

    let waitingTeam = 0;
    for (const row of open) {
        const recent = [...(byConversation.get(row.id) || [])].reverse()
            .filter((message) => message.sender_type !== 'note')
            .map((message) => ({ senderType: message.sender_type || '', createdAt: message.created_at }));
        if (waitingSinceFrom(recent, { handledBy: row.handled_by === 'human' ? 'human' : 'agent', status: row.status === 'pending' ? 'pending' : 'active' })) waitingTeam += 1;
    }

    const firstResponses: number[] = [];
    const teamResponses: number[] = [];
    const memberResponses = new Map<string, number[]>();
    const memberReplies = new Map<string, number>();
    const memberConversations = new Map<string, Set<string>>();
    let assistantConversations = 0;
    let assistantReplies = 0;
    let resolvedAlone = 0;
    let handoffs = 0;

    for (const row of conversations) {
        const messages = byConversation.get(row.id) || [];
        let firstAnswered = false;
        let pendingContact: string | null = null;
        let agentSpoke = false;
        let humanSpoke = false;
        for (const message of messages) {
            const type = message.sender_type;
            if (type === 'contact') {
                if (!pendingContact) pendingContact = message.created_at;
                continue;
            }
            if (type === 'agent' || type === 'human') {
                if (!inPeriod(message.created_at)) { pendingContact = null; continue; }
                const waited = pendingContact ? (Date.parse(message.created_at) - Date.parse(pendingContact)) / MINUTE : null;
                if (waited !== null && !firstAnswered) { firstResponses.push(waited); firstAnswered = true; }
                if (type === 'agent') { agentSpoke = true; assistantReplies += 1; }
                if (type === 'human') {
                    humanSpoke = true;
                    if (waited !== null) teamResponses.push(waited);
                    const key = message.sender_id || '';
                    memberReplies.set(key, (memberReplies.get(key) || 0) + 1);
                    if (!memberConversations.has(key)) memberConversations.set(key, new Set());
                    memberConversations.get(key)!.add(row.id);
                    if (waited !== null) memberResponses.set(key, [...(memberResponses.get(key) || []), waited]);
                }
                pendingContact = null;
            }
        }
        const active = inPeriod(row.created_at) || inPeriod(row.closed_at) || messages.some((message) => inPeriod(message.created_at));
        if (!active) continue;
        if (agentSpoke) assistantConversations += 1;
        if (agentSpoke && (humanSpoke || row.handled_by === 'human')) handoffs += 1;
        if (agentSpoke && !humanSpoke && row.status === 'closed' && inPeriod(row.closed_at)) resolvedAlone += 1;
    }

    const names = new Map(members.map((member) => [member.id, member.name]));
    const closedBy = new Map<string, number>();
    for (const row of closedInPeriod) if (row.assigned_to) closedBy.set(row.assigned_to, (closedBy.get(row.assigned_to) || 0) + 1);
    const memberIds = new Set<string>([...memberReplies.keys(), ...closedBy.keys()].filter(Boolean));
    const memberRows: ServiceStatsMemberRow[] = Array.from(memberIds).map((id) => ({
        id, name: names.get(id) || 'Pessoa da equipe',
        conversations: memberConversations.get(id)?.size || 0,
        replies: memberReplies.get(id) || 0,
        closed: closedBy.get(id) || 0,
        medianResponseMinutes: median(memberResponses.get(id) || []),
    })).sort((a, b) => b.replies - a.replies || a.name.localeCompare(b.name, 'pt-BR'));

    const queueCounts = new Map<string, number>();
    for (const row of received) queueCounts.set(row.queue || 'Sem fila', (queueCounts.get(row.queue || 'Sem fila') || 0) + 1);

    const dayCount = Number(period);
    const days: ServiceStatsDay[] = [];
    const index = new Map<string, ServiceStatsDay>();
    for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
        const day = dayIn(now - offset * 24 * 60 * MINUTE, timeZone);
        if (index.has(day)) continue;
        const entry = { day, received: 0, closed: 0 };
        index.set(day, entry);
        days.push(entry);
    }
    for (const row of received) { const entry = index.get(dayIn(row.created_at, timeZone)); if (entry) entry.received += 1; }
    for (const row of closedInPeriod) { const entry = index.get(dayIn(row.closed_at as string, timeZone)); if (entry) entry.closed += 1; }

    const booked = input.appointments.filter((row) => row.booked_by_type === 'agent' && inPeriod(row.created_at)).length;
    const activeConversations = conversations.filter((row) => inPeriod(row.created_at) || inPeriod(row.closed_at) || (byConversation.get(row.id) || []).some((message) => inPeriod(message.created_at))).length;

    return {
        period,
        received: received.length,
        open: open.length,
        closed: closedInPeriod.length,
        resolutionRate: received.length ? Math.round((closedInPeriod.length / received.length) * 100) : null,
        backlog: open.length,
        waitingTeam,
        medianFirstResponseMinutes: median(firstResponses),
        medianTeamResponseMinutes: median(teamResponses),
        assistant: {
            conversations: assistantConversations, replies: assistantReplies, resolvedAlone, handoffs, booked,
            share: activeConversations ? Math.round((assistantConversations / activeConversations) * 100) : null,
        },
        members: memberRows,
        queues: Array.from(queueCounts.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
        days,
    };
}

/** "8 min", "1 h 20 min", "—". */
export function formatMinutes(value: number | null): string {
    if (value === null) return '—';
    if (value < 60) return `${Math.max(0, Math.round(value))} min`;
    const hours = Math.floor(value / 60);
    const minutes = Math.round(value % 60);
    return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

const csvCell = (value: string | number | null) => {
    const text = value === null ? '' : String(value);
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Spreadsheet (semicolon separated, as Excel in Portuguese opens it) with the summary, each day and each person. */
export function serviceStatsCsv(stats: ServiceStats): string {
    const lines: (string | number | null)[][] = [
        ['Indicador', 'Valor'],
        ['Período', SERVICE_STATS_PERIOD_LABELS[stats.period]],
        ['Conversas recebidas', stats.received],
        ['Conversas encerradas', stats.closed],
        ['Taxa de resolução (%)', stats.resolutionRate],
        ['Em aberto agora', stats.open],
        ['Esperando a equipe agora', stats.waitingTeam],
        ['Primeira resposta (mediana, min)', stats.medianFirstResponseMinutes],
        ['Resposta da equipe (mediana, min)', stats.medianTeamResponseMinutes],
        ['Conversas com o assistente', stats.assistant.conversations],
        ['Resolvidas só pelo assistente', stats.assistant.resolvedAlone],
        ['Passadas para a equipe', stats.assistant.handoffs],
        ['Agendamentos feitos pelo assistente', stats.assistant.booked],
        [],
        ['Dia', 'Recebidas', 'Encerradas'],
        ...stats.days.map((day) => [day.day, day.received, day.closed]),
        [],
        ['Pessoa', 'Conversas', 'Respostas', 'Encerradas', 'Tempo de resposta (mediana, min)'],
        ...stats.members.map((member) => [member.name, member.conversations, member.replies, member.closed, member.medianResponseMinutes]),
    ];
    return '﻿' + lines.map((line) => line.map(csvCell).join(';')).join('\r\n');
}
