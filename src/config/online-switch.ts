/**
 * "Mudou para online": a patient who comes in person and has had a number of
 * sessions in a row online (configurable, 2 by default), so the clinic asks
 * why (a trip, an illness, a broken leg...). Pure: the server loads the
 * appointments of one organization.
 *
 * Only appointments that say their modality count: a session with no
 * modality neither starts nor breaks a streak. Booked future sessions count
 * too, so the alert comes as soon as the agenda is changed. Once the team
 * records the reason, the alert goes away until the patient comes in person
 * again and a new streak starts.
 */
import { movedIds, sessionOutcome, type AttendanceRow } from './attendance-insights';
import { zonedParts } from './scheduling';

const DAY = 86_400_000;

export const ONLINE_SWITCH_RULES = Object.freeze({
    /** History read for the alert. */
    lookbackDays: 180,
    /** Booked sessions up to this far ahead count. */
    aheadDays: 35,
    /** A streak whose last session is older than this is history, not an alert. */
    staleDays: 30,
    /** Rows shown on "Hoje". */
    todayRows: 8,
});

export interface ModalityRow extends AttendanceRow {
    modality: string | null;
    modality_change_reason?: string | null;
    modality_change_note?: string | null;
    modality_change_at?: string | null;
}

export interface OnlineStreak {
    /** First online appointment of the streak: where the reason is kept. */
    appointmentId: string;
    since: string;
    /** Sessions in a row online (held, missed or booked). */
    sessions: number;
    /** Of `sessions`, the ones still to come. */
    upcoming: number;
    lastAt: string;
    professionalName: string;
    /** Professional of the first session of the streak, where the reason and its note are kept. */
    professionalId: string | null;
    /** Professional of the session where the recorded reason is (the first one unless it was recorded elsewhere). */
    noteProfessionalId: string | null;
    reason: string | null;
    note: string | null;
}

/** Online streak after the patient's last in-person session; null when there is none. */
export function currentOnlineStreak(rows: readonly ModalityRow[], now: number, moved = movedIds(rows)): OnlineStreak | null {
    const until = now + ONLINE_SWITCH_RULES.aheadDays * DAY;
    const sessions = [...rows]
        .filter((row) => row.modality === 'online' || row.modality === 'in_person')
        .filter((row) => {
            const outcome = sessionOutcome(row, moved, now);
            if (outcome === 'held' || outcome === 'no_show') return true;
            return outcome === 'future' && row.status === 'confirmed' && Date.parse(row.starts_at) <= until;
        })
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    let first = sessions.length;
    while (first > 0 && sessions[first - 1].modality === 'online') first--;
    // Never came in person (or nothing online after it): no switch.
    if (first === 0 || first === sessions.length) return null;
    const streak = sessions.slice(first);
    const recorded = streak.find((row) => row.modality_change_reason);
    const last = streak[streak.length - 1];
    return {
        appointmentId: streak[0].id,
        since: streak[0].starts_at,
        sessions: streak.length,
        upcoming: streak.filter((row) => Date.parse(row.starts_at) > now).length,
        lastAt: last.starts_at,
        professionalName: last.professional_name,
        professionalId: streak[0].professional_id,
        noteProfessionalId: (recorded ?? streak[0]).professional_id,
        reason: recorded?.modality_change_reason ?? null,
        note: recorded?.modality_change_note ?? null,
    };
}

export interface OnlineSwitchAlert {
    leadId: string;
    leadName: string;
    appointmentId: string;
    since: string;
    sessions: number;
    /** "3 sessões seguidas online, desde 03/12 (1 já marcada)". */
    detail: string;
    professionalName: string | null;
    /** Professional of the session that keeps the reason (who may write its note). */
    professionalId: string | null;
}

const pad = (value: number) => String(value).padStart(2, '0');
export function shortDate(iso: string, timeZone: string): string {
    const parts = zonedParts(Date.parse(iso), timeZone);
    return `${pad(parts.day)}/${pad(parts.month)}`;
}

export function onlineStreakLine(streak: OnlineStreak, timeZone: string): string {
    const upcoming = streak.upcoming ? ` (${streak.upcoming} ${streak.upcoming === 1 ? 'já marcada' : 'já marcadas'})` : '';
    return `${streak.sessions} sessões seguidas online, desde ${shortDate(streak.since, timeZone)}${upcoming}`;
}

/**
 * Patients who come in person and have `minSessions` or more sessions in a
 * row online, with no reason recorded. Someone who left the journey (lost
 * or closed) is not an alert. `minSessions` 0 turns the alert off.
 */
export function onlineSwitchAlerts(
    rows: readonly ModalityRow[], now: number, minSessions: number, timeZone: string,
    lead: (leadId: string) => { name: string; kind: 'open' | 'won' | 'lost' | 'closed' | null } | null,
): OnlineSwitchAlert[] {
    if (!(minSessions >= 2)) return [];
    const moved = movedIds(rows);
    const byLead = new Map<string, ModalityRow[]>();
    for (const row of rows) {
        if (!row.lead_id) continue;
        const list = byLead.get(row.lead_id);
        if (list) list.push(row); else byLead.set(row.lead_id, [row]);
    }
    const alerts: OnlineSwitchAlert[] = [];
    for (const [leadId, list] of byLead) {
        const streak = currentOnlineStreak(list, now, moved);
        if (!streak || streak.reason || streak.sessions < minSessions) continue;
        if (now - Date.parse(streak.lastAt) > ONLINE_SWITCH_RULES.staleDays * DAY) continue;
        const info = lead(leadId);
        if (!info || info.kind === 'lost' || info.kind === 'closed') continue;
        alerts.push({
            leadId, leadName: info.name, appointmentId: streak.appointmentId, since: streak.since, sessions: streak.sessions,
            detail: onlineStreakLine(streak, timeZone), professionalName: streak.professionalName || null, professionalId: streak.professionalId,
        });
    }
    return alerts.sort((a, b) => b.sessions - a.sessions || a.since.localeCompare(b.since) || a.leadName.localeCompare(b.leadName, 'pt-BR'));
}
