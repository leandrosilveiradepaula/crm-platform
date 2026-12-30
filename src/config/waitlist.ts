/**
 * Waiting list of the agenda: people who want an earlier time, optionally
 * for one service and one professional. Pure helpers that tell who fits a
 * time that opened; the server keeps the entries per organization.
 */
import type { FreeWindow } from './agenda';
import { WEEKDAY_LABELS, formatSlotTime, weeklyOf, zonedParts, type SchedulingProfessional, type SchedulingServiceItem } from './scheduling';

export const WAITLIST_LIMITS = { preference: 300, entries: 200 } as const;

export interface WaitlistEntry {
    id: string;
    leadId: string;
    leadName: string;
    serviceId: string | null;
    serviceName: string | null;
    professionalId: string | null;
    professionalName: string | null;
    preference: string | null;
    /** Days of the week wanted (0 = Sunday); empty means any day. */
    weekdays: number[];
    /** Parts of the day wanted; empty means any. */
    periods: WaitlistPeriod[];
    /** The person agreed to be told about a free time by WhatsApp. */
    notifyConsent: boolean;
    createdAt: string;
}

export const WAITLIST_PERIODS = ['morning', 'afternoon', 'evening'] as const;
export type WaitlistPeriod = typeof WAITLIST_PERIODS[number];
export const WAITLIST_PERIOD_LABELS: Record<WaitlistPeriod, string> = { morning: 'Manhã', afternoon: 'Tarde', evening: 'Noite' };
/** Most people one offer goes to. */
export const WAITLIST_OFFER_MAX = 3;

/** A time that opened: who does it and, when known, for how long. */
export interface OpenTime { professionalId: string; start: string; end?: string | null }

/**
 * The entry fits when the professional is the one wanted (or any) and does
 * the wanted service (or any service), and the time is long enough for it.
 */
export function waitlistFits(
    entry: Pick<WaitlistEntry, 'serviceId' | 'professionalId'>,
    time: OpenTime,
    settings: { professionals: SchedulingProfessional[]; services: SchedulingServiceItem[] },
): boolean {
    if (entry.professionalId && entry.professionalId !== time.professionalId) return false;
    if (!entry.serviceId) return true;
    const professional = settings.professionals.find((item) => item.id === time.professionalId);
    if (!professional || !professional.serviceIds.includes(entry.serviceId)) return false;
    const service = settings.services.find((item) => item.id === entry.serviceId);
    if (!service || !time.end) return Boolean(service);
    return Date.parse(time.end) - Date.parse(time.start) >= service.durationMinutes * 60_000;
}

/** Who fits a time that opened, first come first served. */
export function waitlistForTime(entries: WaitlistEntry[], time: OpenTime, settings: { professionals: SchedulingProfessional[]; services: SchedulingServiceItem[] }): WaitlistEntry[] {
    return entries.filter((entry) => waitlistFits(entry, time, settings)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The first free window (from now on) that fits each entry, for the Agenda. */
export function firstFitPerEntry(
    entries: WaitlistEntry[], windows: FreeWindow[], settings: { professionals: SchedulingProfessional[]; services: SchedulingServiceItem[] }, now: number,
): Map<string, FreeWindow> {
    const ordered = windows.filter((window) => Date.parse(window.end) > now).sort((a, b) => a.start.localeCompare(b.start));
    const result = new Map<string, FreeWindow>();
    for (const entry of entries) {
        const fit = ordered.find((window) => waitlistFits(entry, { professionalId: window.professionalId, start: window.start, end: window.end }, settings));
        if (fit) result.set(entry.id, fit);
    }
    return result;
}

export function cleanWaitlistPreference(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const clean = value.replace(/\s+/g, ' ').trim().slice(0, WAITLIST_LIMITS.preference);
    return clean || null;
}

export function cleanWaitlistWeekdays(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b);
}

export function cleanWaitlistPeriods(value: unknown): WaitlistPeriod[] {
    if (!Array.isArray(value)) return [];
    return WAITLIST_PERIODS.filter((period) => value.includes(period));
}

/** Morning until 12:00, afternoon until 18:00, evening after. */
export function periodOf(hour: number): WaitlistPeriod {
    return hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
}

/** Whether the time is on a day and in a part of the day the person asked for (nothing asked accepts anything). */
export function waitlistAcceptsTime(entry: Pick<WaitlistEntry, 'weekdays' | 'periods'>, startIso: string, timeZone: string): boolean {
    const { weekday } = weeklyOf(startIso, timeZone);
    if (entry.weekdays.length && !entry.weekdays.includes(weekday)) return false;
    if (entry.periods.length && !entry.periods.includes(periodOf(zonedParts(Date.parse(startIso), timeZone).hour))) return false;
    return true;
}

/** What the person asked for, in words ("segundas e quartas, manhã"). */
export function waitlistPreferenceLabel(entry: Pick<WaitlistEntry, 'weekdays' | 'periods' | 'preference'>): string {
    const days = entry.weekdays.map((day) => WEEKDAY_LABELS[day]?.toLowerCase()).filter(Boolean).join(', ');
    const periods = entry.periods.map((period) => WAITLIST_PERIOD_LABELS[period].toLowerCase()).join(', ');
    return [days, periods, entry.preference].filter(Boolean).join(' · ');
}

// ── Offering a freed time ────────────────────────────────────────────────

export const OFFER_BUTTON_TITLE = 'Quero este horário';
export const OFFER_REPLY_PREFIX = 'wl:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const offerReplyId = (offerId: string) => `${OFFER_REPLY_PREFIX}${offerId}`;
export function parseOfferReplyId(value: unknown): string | null {
    if (typeof value !== 'string' || !value.startsWith(OFFER_REPLY_PREFIX)) return null;
    const id = value.slice(OFFER_REPLY_PREFIX.length);
    return UUID.test(id) ? id.toLowerCase() : null;
}

/** "Sim", "quero", "quero este horário", "aceito": short and plain, so a longer sentence is never read as acceptance. */
export function isOfferAcceptance(text: string): boolean {
    const plain = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
    return /^(sim|quero|eu quero|aceito|pode ser|quero sim|quero este horario|quero esse horario)$/.test(plain);
}

/** Day and time only: the message may appear on a locked screen, so it names nobody and no service. */
export function offerText(startIso: string, timeZone: string, withButton: boolean): string {
    const when = formatSlotTime(startIso, timeZone);
    return withButton
        ? `Abriu uma vaga na clínica: ${when}. Se o horário serve para você, toque no botão abaixo.`
        : `Abriu uma vaga na clínica: ${when}. Se o horário serve para você, responda SIM.`;
}

/** The two values of the approved template: day and time. */
export function offerTemplateValues(startIso: string, timeZone: string): string[] {
    const { weekday, startTime } = weeklyOf(startIso, timeZone);
    const parts = zonedParts(Date.parse(startIso), timeZone);
    const day = `${WEEKDAY_LABELS[weekday].toLowerCase()}, ${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}`;
    return [day, startTime];
}

export const OFFER_TEXTS = {
    filled: 'Essa vaga já foi preenchida. Você continua na lista de espera e avisamos quando abrir outra.',
    unavailable: 'Esse horário não está mais disponível. Você continua na lista de espera e avisamos quando abrir outra.',
    booked: (when: string) => `Pronto! Seu horário está marcado: ${when}.`,
} as const;

export type OfferBlock = 'no_consent' | 'preference' | 'already_offered' | 'unavailable';
export const OFFER_BLOCK_LABELS: Record<OfferBlock, string> = {
    no_consent: 'Sem autorização para avisar por WhatsApp',
    preference: 'Fora do dia ou do período pedido',
    already_offered: 'Já recebeu esta oferta',
    unavailable: 'Horário ocupado ou perto demais para este paciente',
};

export interface OfferCandidate { entryId: string; leadName: string; block: OfferBlock | null; preference: string }
export interface OpenSlotView {
    id: string; professionalName: string; serviceName: string | null; start: string; end: string;
    /** How many people on the list fit the time; who can receive it is decided when the slot is opened. */
    fits: number;
}
