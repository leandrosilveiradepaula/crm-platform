/**
 * Patients under 18 need one legal guardian's written authorization before the
 * care starts (CFP Res. 13/2022, art. 12). The CRM records it and warns; it
 * never blocks a booking.
 */

export const MINOR_AUTHORIZATION_MAX_BYTES = 4 * 1024 * 1024;
export const MINOR_AUTHORIZATION_MIMES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const MINOR_PENDING_LABEL = 'Menor sem autorização do responsável';

export interface PatientMinorRecord {
    birthDate: string;
    authorization: {
        guardianName: string;
        relationship: string | null;
        signedOn: string;
        recordedAt: string;
        hasFile: boolean;
    } | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day written as YYYY-MM-DD. */
export function calendarDay(value: unknown): string | null {
    if (typeof value !== 'string' || !DAY.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function validBirthDate(value: unknown, today: string): string | null {
    const day = calendarDay(value);
    return day && day >= '1900-01-01' && day <= today ? day : null;
}

/** Under 18 on that day (both YYYY-MM-DD). */
export function isMinorOn(birthDate: string, day: string): boolean {
    return day.slice(0, 10) < `${Number(birthDate.slice(0, 4)) + 18}${birthDate.slice(4)}`;
}
