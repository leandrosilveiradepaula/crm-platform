/**
 * What the scheduled jobs are expected to do, for the operator's status view.
 * A job with no run for longer than its interval (plus a margin) is "stale".
 */
export const CRON_JOBS = {
    'lead-inactivity': { everyHours: 24 },
    'appointment-reminders': { everyHours: 24 },
    'monthly-pix-issuance': { everyHours: 24 },
    'professional-payouts': { everyHours: 24 },
    'agenda-alerts': { everyHours: 24 },
} as const satisfies Record<string, { everyHours: number }>;

export type CronJobName = keyof typeof CRON_JOBS;
export type CronRunStatus = 'ok' | 'partial' | 'failed';

/** A job is stale when its last run is older than its interval times this. */
export const STALE_FACTOR = 1.5;
/** How long rows of finished runs are kept. */
export const CRON_RUN_RETENTION_DAYS = 30;
/** The failures the status view lists. */
export const STATUS_FAILURE_DAYS = 7;
