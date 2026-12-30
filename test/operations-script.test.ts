import { describe, expect, it, vi } from 'vitest';
import { createFakeDb } from './helpers/fake-supabase';
// @ts-expect-error plain ES module without types
import { CRON_JOBS as SCRIPT_JOBS, FAILURE_DAYS, STALE_FACTOR, makeMfaOptional, opsStatus, resetMfa } from '../scripts/lib/operations.mjs';
import { CRON_JOBS, STALE_FACTOR as APP_STALE_FACTOR, STATUS_FAILURE_DAYS } from '../src/config/operations';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('operator commands of step 4', () => {
    it('the script and the application agree on the jobs and the margins', () => {
        expect(SCRIPT_JOBS).toEqual(CRON_JOBS);
        expect(STALE_FACTOR).toBe(APP_STALE_FACTOR);
        expect(FAILURE_DAYS).toBe(STATUS_FAILURE_DAYS);
    });

    it('J-3: ops-status reports the last run, stale jobs and recent failures', async () => {
        const db = createFakeDb();
        const now = Date.now();
        db.tables.cron_runs = [
            { id: '1', job: 'lead-inactivity', status: 'ok', started_at: new Date(now - 3_600_000).toISOString(), finished_at: new Date(now).toISOString(), error: null },
            { id: '2', job: 'agenda-alerts', status: 'failed', started_at: new Date(now - 2 * 3_600_000).toISOString(), finished_at: new Date(now).toISOString(), error: 'Error: x' },
        ];
        const report = await opsStatus(db.client, now);
        const byJob = Object.fromEntries(report.jobs.map((j: { job: string }) => [j.job, j]));
        expect(byJob['lead-inactivity'].stale).toBe(false);
        expect(byJob['agenda-alerts'].lastRun.status).toBe('failed');
        expect(byJob['professional-payouts'].stale).toBe(true);
        expect(report.failures).toHaveLength(1);
    });

    it('M-8: mfa-reset removes the enrollment and the codes of one person and leaves a trace', async () => {
        const db = createFakeDb();
        db.tables = {
            profiles: [{ id: USER, organization_id: ORG, email: 'pessoa@exemplo.com.br' }],
            user_mfa: [{ user_id: USER }, { user_id: 'other' }],
            mfa_recovery_codes: [{ user_id: USER }, { user_id: USER }, { user_id: 'other' }],
        };
        await resetMfa(db.client, { email: ' Pessoa@Exemplo.com.br ' });
        expect(db.tables.user_mfa).toEqual([{ user_id: 'other' }]);
        expect(db.tables.mfa_recovery_codes).toEqual([{ user_id: 'other' }]);
        expect(db.tables.organization_events[0]).toMatchObject({ organization_id: ORG, kind: 'mfa_reset' });
    });

    it('M-8: an unknown or invalid e-mail is refused and nothing is removed', async () => {
        const db = createFakeDb();
        db.tables = { profiles: [], user_mfa: [{ user_id: USER }] };
        await expect(resetMfa(db.client, { email: 'ninguem@exemplo.com.br' })).rejects.toThrow('Não há uma pessoa única');
        await expect(resetMfa(db.client, { email: 'sem-arroba' })).rejects.toThrow('e-mail válido');
        expect(db.tables.user_mfa).toHaveLength(1);
    });

    it('mfa-optional turns the clinic requirement off', async () => {
        const db = createFakeDb();
        db.tables = { organizations: [{ id: ORG, name: 'Clínica', require_mfa: true }] };
        expect(await makeMfaOptional(db.client, { organizationId: ORG })).toMatchObject({ name: 'Clínica' });
        expect(db.tables.organizations[0].require_mfa).toBe(false);
        await expect(makeMfaOptional(db.client, { organizationId: 'x' })).rejects.toThrow('Organização inválida');
        vi.restoreAllMocks();
    });
});
