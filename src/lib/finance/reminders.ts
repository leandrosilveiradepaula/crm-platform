/**
 * When a due-date reminder goes out. Pure rules; the sending service reads the data and claims each
 * reminder before it leaves.
 */
import type { ReminderSettings } from '@/config/payment';

/** A charge this long past its last reminder step gets none: reminders turned on late do not dig up old debts. */
export const REMINDER_STALE_DAYS = 30;
/** Local hours in which reminders may go out. */
export const REMINDER_HOURS = { from: 8, until: 20 } as const;

export type ReminderKind = 'before' | 'after';
export type ReminderStep = { kind: ReminderKind; sequence: number };
export type StatementPeriod = { accountId: string; startOn: string; endOn: string };

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00.000Z`) / DAY_MS;

/** Whole days from one calendar day (YYYY-MM-DD) to another. */
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);
export const shiftDay = (day: string, days: number) => new Date((dayNumber(day) + days) * DAY_MS).toISOString().slice(0, 10);

/** The reminder a charge due on `dueOn` calls for today, or null. Nothing goes on the due day itself. */
export function reminderStep(rules: ReminderSettings, dueOn: string, today: string): ReminderStep | null {
    const late = daysBetween(dueOn, today);
    if (!Number.isFinite(late) || late === 0) return null;
    if (late < 0) return -late <= rules.daysBefore ? { kind: 'before', sequence: 1 } : null;
    const sequence = Math.min(rules.afterTimes, Math.floor(late / rules.afterEveryDays));
    if (sequence < 1 || late > rules.afterEveryDays * rules.afterTimes + REMINDER_STALE_DAYS) return null;
    return { kind: 'after', sequence };
}

/**
 * Whether the imported statements of every active account cover each day from `from` to `to`. The last
 * day of a file is left out: it may have been exported before that day ended.
 */
export function statementCovers(periods: readonly StatementPeriod[], accountIds: readonly string[], from: string, to: string): boolean {
    if (!accountIds.length) return false;
    return accountIds.every((accountId) => {
        let next = dayNumber(from);
        const own = periods.filter((period) => period.accountId === accountId).sort((a, b) => a.startOn.localeCompare(b.startOn));
        for (const period of own) {
            if (dayNumber(period.startOn) > next) break;
            next = Math.max(next, dayNumber(period.endOn));
        }
        return next > dayNumber(to);
    });
}
