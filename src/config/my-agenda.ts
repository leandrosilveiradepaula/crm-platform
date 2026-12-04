/**
 * "Minha agenda": the day of one professional, for people who are not
 * technical. Each appointment shows one plain situation with its own colour,
 * and each professional has a colour of their own in the team's Agenda.
 * Pure helpers only.
 */

import { zonedParts, type AppointmentView } from './scheduling';

/** The one situation a card shows, in the order a day goes. */
export type MyAgendaSituation = 'booked' | 'confirmed' | 'attended' | 'no_show' | 'cancelled';

export const MY_AGENDA_SITUATION_LABELS: Readonly<Record<MyAgendaSituation, string>> = Object.freeze({
    booked: 'Marcado',
    confirmed: 'Confirmou',
    attended: 'Veio',
    no_show: 'Faltou',
    cancelled: 'Cancelado',
});

/** What each colour means, for the legend. */
export const MY_AGENDA_SITUATION_HELP: Readonly<Record<MyAgendaSituation, string>> = Object.freeze({
    booked: 'Horário reservado',
    confirmed: 'Respondeu o lembrete',
    attended: 'Atendimento feito',
    no_show: 'A recepção liga para remarcar',
    cancelled: 'Horário livre de novo',
});

export function situationOf(item: Pick<AppointmentView, 'status' | 'attendance' | 'contactConfirmed'>): MyAgendaSituation {
    if (item.status === 'cancelled') return 'cancelled';
    if (item.attendance === 'attended') return 'attended';
    if (item.attendance === 'no_show') return 'no_show';
    return item.contactConfirmed ? 'confirmed' : 'booked';
}

/**
 * Colour of a professional: position in the settings over the five colours of
 * the person palette (`person-1` … `person-5`), the same the team Agenda uses,
 * so one person keeps one colour on every screen.
 */
export const PROFESSIONAL_COLOR_COUNT = 5;
export type ProfessionalColor = 1 | 2 | 3 | 4 | 5;

export function professionalColor(professionals: Array<{ id: string }>, professionalId: string | null | undefined): ProfessionalColor {
    const index = professionalId ? professionals.findIndex((item) => item.id === professionalId) : -1;
    return ((Math.max(0, index) % PROFESSIONAL_COLOR_COUNT) + 1) as ProfessionalColor;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Today in the organization's time zone, as YYYY-MM-DD. */
export function localToday(now: number, timeZone: string): string {
    const today = zonedParts(now, timeZone);
    return `${today.year}-${pad(today.month)}-${pad(today.day)}`;
}

/** The day `offset` days away from a YYYY-MM-DD date. */
export function shiftDay(date: string, offset: number): string {
    const [year, month, day] = date.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1, day + offset));
    return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAYS_LONG = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "Seg 7" for the day strip. */
export function shortDayLabel(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return `${WEEKDAYS_SHORT[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${day}`;
}

/** "Segunda-feira, 7 de dezembro" for the heading. */
export function longDayLabel(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return `${WEEKDAYS_LONG[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]}, ${day} de ${MONTHS[month - 1]}`;
}

/** Counts shown above the list: how many today, and how they went. */
export function daySummary(items: Array<Pick<AppointmentView, 'status' | 'attendance' | 'contactConfirmed'>>): Record<MyAgendaSituation, number> {
    const counts: Record<MyAgendaSituation, number> = { booked: 0, confirmed: 0, attended: 0, no_show: 0, cancelled: 0 };
    for (const item of items) counts[situationOf(item)] += 1;
    return counts;
}

/**
 * Whose days a user may open. A professional linked to the user (Configurações
 * → Agenda → Anotações de atendimento, chosen by an administrator) sees their
 * own; the team that runs the agenda (`leads:edit`) may open anyone's.
 */
export function myAgendaProfessionals(input: {
    userId: string;
    canManageAgenda: boolean;
    links: Record<string, string>;
    professionals: Array<{ id: string; name: string }>;
}): { own: string[]; visible: Array<{ id: string; name: string }> } {
    const userId = input.userId.toLowerCase();
    const own = input.professionals.filter((item) => input.links[item.id] === userId).map((item) => item.id);
    const visible = input.canManageAgenda ? input.professionals : input.professionals.filter((item) => own.includes(item.id));
    return { own, visible: visible.map((item) => ({ id: item.id, name: item.name })) };
}

/** The professional to show: the one asked for when visible, else the user's own, else the first. */
export function pickProfessional(requested: unknown, access: { own: string[]; visible: Array<{ id: string }> }): string | null {
    if (typeof requested === 'string' && access.visible.some((item) => item.id === requested)) return requested;
    return access.own.find((id) => access.visible.some((item) => item.id === id)) ?? access.visible[0]?.id ?? null;
}

/** YYYY-MM-DD dates only; anything else is null. */
export function validDay(value: unknown): string | null {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? value : null;
}
