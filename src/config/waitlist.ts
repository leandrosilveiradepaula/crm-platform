/**
 * Waiting list of the agenda: people who want an earlier time, optionally
 * for one service and one professional. Pure helpers that tell who fits a
 * time that opened; the server keeps the entries per organization.
 */
import type { FreeWindow } from './agenda';
import type { SchedulingProfessional, SchedulingServiceItem } from './scheduling';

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
    createdAt: string;
}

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
