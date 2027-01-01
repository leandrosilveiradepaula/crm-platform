import { createAdminClient } from '@/lib/supabase/admin';
import { CRON_JOBS, SLOW_RUN_SHARE, type CronJobName, type CronRunStatus } from '@/config/operations';

/**
 * Records one run of a scheduled job in `cron_runs`: when, how it ended, counts
 * and a short error. The record never carries personal data (the summary keeps
 * numbers, booleans and short words; the error is trimmed and scrubbed) and
 * never breaks the job: when it cannot be written, the job goes on.
 */
export function scrubError(error: unknown): string {
    const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return text
        .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
        .replace(/\d{6,}/g, '[number]')
        .replace(/\s+/g, ' ')
        .slice(0, 200);
}

/** Counts only: numbers and booleans, plus short words, at most two levels deep. */
export function summarize(value: unknown, depth = 0): unknown {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return /^[\w -]{1,40}$/.test(value) ? value : null;
    if (value && typeof value === 'object' && depth < 2) {
        const out: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
            if (!/^[\w-]{1,40}$/.test(key)) continue;
            const kept = Array.isArray(inner) ? inner.length : summarize(inner, depth + 1);
            if (kept !== null && kept !== undefined) out[key] = kept;
        }
        return out;
    }
    return null;
}

export class CronRun {
    private failures: string[] = [];
    private readonly started: Date;
    constructor(private readonly job: CronJobName, private readonly clock: () => Date = () => new Date()) {
        this.started = clock();
    }

    /**
     * Runs one step that must not stop the others. A failure is remembered (the run ends as
     * `partial`) and the fallback is used, as the old `.catch(() => fallback)` did, but visibly.
     */
    async step<T, F>(name: string, work: () => Promise<T>, fallback: F): Promise<T | F> {
        try {
            return await work();
        } catch (error) {
            this.failures.push(`${name}: ${scrubError(error)}`);
            return fallback;
        }
    }

    /** Ends the run as ok, or partial when a step failed. */
    async finish(result?: unknown): Promise<void> {
        const limitMs = CRON_JOBS[this.job].maxSeconds * 1000;
        const usedMs = this.clock().getTime() - this.started.getTime();
        if (usedMs >= limitMs * SLOW_RUN_SHARE) {
            this.failures.push(`slow: ${Math.round(usedMs / 1000)}s of ${limitMs / 1000}s`);
        }
        await this.write(this.failures.length ? 'partial' : 'ok', result);
    }

    /** Ends the run as failed. */
    async fail(error: unknown): Promise<void> {
        this.failures.push(scrubError(error));
        await this.write('failed');
    }

    private async write(status: CronRunStatus, result?: unknown): Promise<void> {
        try {
            const finished = this.clock();
            const counts = summarize(result);
            const { error } = await createAdminClient().from('cron_runs').insert({
                job: this.job,
                status,
                started_at: this.started.toISOString(),
                finished_at: finished.toISOString(),
                summary: { ...(counts && typeof counts === 'object' ? counts : {}), durationMs: finished.getTime() - this.started.getTime() },
                error: this.failures.length ? this.failures.join(' | ').slice(0, 300) : null,
            });
            if (error) throw error;
        } catch {
            console.error(`[cron-run] ${this.job}: run not recorded`);
        }
    }

    /** Test hook. */
    get failureCount(): number { return this.failures.length; }
}

export const startCronRun = (job: CronJobName): CronRun => new CronRun(job);

/** Removes rows of finished runs older than the retention; called by the daily job. */
export async function purgeCronRuns(retentionDays: number, now = Date.now()): Promise<number> {
    const before = new Date(now - retentionDays * 86_400_000).toISOString();
    const { data, error } = await createAdminClient().from('cron_runs').delete().lt('started_at', before).select('id');
    if (error) throw error;
    return Array.isArray(data) ? data.length : 0;
}
