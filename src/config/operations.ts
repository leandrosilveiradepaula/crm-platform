/**
 * What the scheduled jobs are expected to do, for the operator's status view.
 * A job with no run for longer than its interval (plus a margin) is "stale".
 */
export const CRON_JOBS = {
    'lead-inactivity': { everyHours: 24, maxSeconds: 120 },
    'appointment-reminders': { everyHours: 24, maxSeconds: 120 },
    'monthly-pix-issuance': { everyHours: 24, maxSeconds: 120 },
    'professional-payouts': { everyHours: 24, maxSeconds: 120 },
    'agenda-alerts': { everyHours: 24, maxSeconds: 60 },
} as const satisfies Record<string, { everyHours: number; maxSeconds: number }>;

export type CronJobName = keyof typeof CRON_JOBS;
export type CronRunStatus = 'ok' | 'partial' | 'failed';

/**
 * A run that used this share of its time limit ends as `partial` with a "slow" note, so the
 * operator sees the limit coming (the jobs walk every company in turn) before a run is cut off.
 */
export const SLOW_RUN_SHARE = 0.75;

/** A job is stale when its last run is older than its interval times this. */
export const STALE_FACTOR = 1.5;
/** How long rows of finished runs are kept. */
export const CRON_RUN_RETENTION_DAYS = 30;
/** The failures the status view lists. */
export const STATUS_FAILURE_DAYS = 7;
