import { createAdminClient } from '@/lib/supabase/admin';
import { CRON_JOBS, STALE_FACTOR, STATUS_FAILURE_DAYS, type CronJobName, type CronRunStatus } from '@/config/operations';

export interface CronRunRow {
    job: string;
    status: CronRunStatus;
    started_at: string;
    finished_at: string;
    error: string | null;
    summary: Record<string, unknown>;
}

export interface JobStatus {
    job: CronJobName;
    lastRun: CronRunRow | null;
    /** No run for longer than the expected interval (with a margin), or never. */
    stale: boolean;
}

export interface OperationsStatus {
    checkedAt: string;
    jobs: JobStatus[];
    failures: CronRunRow[];
}

/** What the operator reads about the scheduled jobs. Counts and short errors only. */
export class OperationsService {
    static isStale(lastRun: Pick<CronRunRow, 'started_at'> | null, everyHours: number, now: number): boolean {
        if (!lastRun) return true;
        return now - Date.parse(lastRun.started_at) > everyHours * STALE_FACTOR * 3_600_000;
    }

    static async status(now: number = Date.now()): Promise<OperationsStatus> {
        const db = createAdminClient();
        const names = Object.keys(CRON_JOBS) as CronJobName[];
        const latest = await Promise.all(names.map(async (job) => {
            const { data, error } = await db.from('cron_runs').select('job,status,started_at,finished_at,error,summary').eq('job', job).order('started_at', { ascending: false }).limit(1);
            if (error) throw new Error('OPS_UNAVAILABLE');
            return ((data as CronRunRow[] | null) ?? [])[0] ?? null;
        }));
        const since = new Date(now - STATUS_FAILURE_DAYS * 86_400_000).toISOString();
        const failed = await db.from('cron_runs').select('job,status,started_at,finished_at,error,summary').neq('status', 'ok').gt('started_at', since).order('started_at', { ascending: false }).limit(50);
        if (failed.error) throw new Error('OPS_UNAVAILABLE');
        return {
            checkedAt: new Date(now).toISOString(),
            jobs: names.map((job, index) => ({ job, lastRun: latest[index], stale: this.isStale(latest[index], CRON_JOBS[job].everyHours, now) })),
            failures: (failed.data as CronRunRow[] | null) ?? [],
        };
    }
}
