/**
 * One timeline per lead: journey events, appointments (booked, cancelled,
 * rescheduled, came, missed) and the conversation, newest first. Pure: the
 * server loads the rows of one organization and the drawer renders this.
 */
import { describeLeadEvent, leadEventActorLabel, type LeadEvent } from './lead-journey';
import { formatSlotTime } from './scheduling';

export const LEAD_TIMELINE_LIMITS = { messages: 60, excerpt: 160 } as const;

export type LeadTimelineGroup = 'journey' | 'agenda' | 'conversation';
export type LeadTimelineIcon =
    | 'created' | 'stage' | 'owner' | 'converted'
    | 'booked' | 'cancelled' | 'rescheduled' | 'attended' | 'no_show'
    | 'contact' | 'team' | 'agent' | 'note';

export interface LeadTimelineEntry {
    id: string;
    group: LeadTimelineGroup;
    icon: LeadTimelineIcon;
    title: string;
    detail: string | null;
    actor: string | null;
    at: string;
}

export interface LeadTimelineAppointment {
    id: string;
    service_name: string;
    professional_name: string;
    starts_at: string;
    status: string;
    booked_by_type: string | null;
    created_at: string;
    cancelled_at: string | null;
    attendance: string | null;
    attendance_at: string | null;
    rescheduled_from: string | null;
}

export interface LeadTimelineMessage {
    id: string;
    sender_type: string;
    content: string | null;
    created_at: string;
}

export const LEAD_TIMELINE_GROUP_LABELS: Record<LeadTimelineGroup | 'all', string> = {
    all: 'Tudo', journey: 'Jornada', agenda: 'Agenda', conversation: 'Conversa',
};

const excerpt = (text: string | null) => {
    const clean = (text || '').replace(/\s+/g, ' ').trim();
    return clean.length > LEAD_TIMELINE_LIMITS.excerpt ? `${clean.slice(0, LEAD_TIMELINE_LIMITS.excerpt - 1)}…` : clean;
};

const MESSAGE: Record<string, { icon: LeadTimelineIcon; title: string }> = {
    contact: { icon: 'contact', title: 'Mensagem do contato' },
    human: { icon: 'team', title: 'Mensagem da equipe' },
    agent: { icon: 'agent', title: 'Mensagem do assistente' },
    note: { icon: 'note', title: 'Nota interna' },
};

export function buildLeadTimeline(input: {
    events: LeadEvent[];
    appointments: LeadTimelineAppointment[];
    messages: LeadTimelineMessage[];
    stageLabel: (status: string | null) => string;
    timeZone: string;
}): LeadTimelineEntry[] {
    const entries: LeadTimelineEntry[] = [];
    for (const event of input.events) {
        entries.push({
            id: `event-${event.id}`, group: 'journey', icon: event.kind,
            title: describeLeadEvent(event, input.stageLabel),
            detail: event.lostReason ? `Motivo: ${event.lostReason}` : null,
            actor: leadEventActorLabel(event), at: event.createdAt,
        });
    }
    const moved = new Set(input.appointments.map((item) => item.rescheduled_from).filter(Boolean));
    for (const item of input.appointments) {
        const what = `${item.service_name} com ${item.professional_name}, ${formatSlotTime(item.starts_at, input.timeZone)}`;
        entries.push({
            id: `booked-${item.id}`, group: 'agenda', icon: item.rescheduled_from ? 'rescheduled' : 'booked',
            title: item.rescheduled_from ? 'Remarcado' : 'Agendado', detail: what,
            actor: item.booked_by_type === 'agent' ? 'Assistente virtual' : item.booked_by_type === 'user' ? 'Equipe' : null,
            at: item.created_at,
        });
        // A cancellation that was part of a reschedule is already told by "Remarcado".
        if (item.status === 'cancelled' && item.cancelled_at && !moved.has(item.id)) {
            entries.push({ id: `cancelled-${item.id}`, group: 'agenda', icon: 'cancelled', title: 'Agendamento cancelado', detail: what, actor: null, at: item.cancelled_at });
        }
        if ((item.attendance === 'attended' || item.attendance === 'no_show') && item.attendance_at) {
            entries.push({
                id: `attendance-${item.id}`, group: 'agenda', icon: item.attendance,
                title: item.attendance === 'attended' ? 'Veio à consulta' : 'Faltou', detail: what, actor: 'Equipe', at: item.attendance_at,
            });
        }
    }
    for (const message of input.messages) {
        const kind = MESSAGE[message.sender_type];
        const text = excerpt(message.content);
        if (!kind || !text) continue;
        entries.push({ id: `message-${message.id}`, group: 'conversation', icon: kind.icon, title: kind.title, detail: text, actor: null, at: message.created_at });
    }
    return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
