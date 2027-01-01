import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb } from './helpers/fake-supabase';

const db = createFakeDb();
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));

const services = vi.hoisted(() => ({
    extendAllSeries: vi.fn(), sendAllReminders: vi.fn(), releaseUnpaid: vi.fn(), payment: vi.fn(), purgeAuth: vi.fn(), discardStale: vi.fn(),
    surveys: vi.fn(), syncAll: vi.fn(), agendaRunAll: vi.fn(), alertRunAll: vi.fn(), inactivity: vi.fn(), issuance: vi.fn(), whatsapp: vi.fn(), payouts: vi.fn(),
}));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: { extendAllSeries: services.extendAllSeries, sendAllReminders: services.sendAllReminders, releaseUnpaid: services.releaseUnpaid } }));
vi.mock('@/services/SessionNoteService', () => ({ SessionNoteService: { discardStale: services.discardStale } }));
vi.mock('@/services/PatientSurveyService', () => ({ PatientSurveyService: { runAll: services.surveys } }));
vi.mock('@/services/ProfessionalProfileService', () => ({ ProfessionalProfileService: { syncAll: services.syncAll } }));
vi.mock('@/services/AgendaAlertService', () => ({ AgendaAlertService: { runAll: services.agendaRunAll, organizationOfToken: vi.fn(), check: vi.fn() } }));
vi.mock('@/services/AlertCenterService', () => ({ AlertCenterService: { runAll: services.alertRunAll, run: vi.fn() } }));
vi.mock('@/services/PaymentReminderService', () => ({ PaymentReminderService: { run: services.payment } }));
vi.mock('@/services/AuthGuardService', () => ({ AuthGuardService: { purge: services.purgeAuth } }));
vi.mock('@/services/LeadInactivityService', () => ({ LeadInactivityService: { runAll: services.inactivity } }));
vi.mock('@/services/MonthlyBillingPreviewService', () => ({ MonthlyBillingPreviewService: { runAutomaticIssuance: services.issuance } }));
vi.mock('@/services/MonthlyPixWhatsAppService', () => ({ MonthlyPixWhatsAppService: { runAutomaticNotifications: services.whatsapp } }));
vi.mock('@/services/ProfessionalPayoutService', () => ({ ProfessionalPayoutService: { runClosing: services.payouts } }));

import { CronRun, scrubError, summarize, purgeCronRuns } from '../src/lib/cron-run';
import { OperationsService } from '../src/services/OperationsService';
import { GET as health } from '../src/app/api/health/route';
import { GET as opsStatus } from '../src/app/api/ops/status/route';
import { GET as reminders } from '../src/app/api/cron/appointment-reminders/route';
import { GET as inactivity } from '../src/app/api/cron/lead-inactivity/route';
import { GET as agendaAlerts } from '../src/app/api/cron/agenda-alerts/route';
import { CRON_JOBS } from '../src/config/operations';
import { isPublicRoute } from '../src/lib/public-routes';

const SECRET = 'a-cron-secret-with-sixteen-plus-chars';
const request = (secret: string | null = SECRET) => new Request('http://localhost/api/x', { headers: secret ? { authorization: `Bearer ${secret}` } : {} });
const runs = () => db.tables.cron_runs ?? [];

beforeEach(() => {
    process.env.CRON_SECRET = SECRET;
    db.errors.tables.clear();
    db.tables = {};
    for (const mock of Object.values(services)) mock.mockReset();
    services.sendAllReminders.mockResolvedValue({ sent: 3 });
    services.alertRunAll.mockResolvedValue({ sent: 1 });
    services.agendaRunAll.mockResolvedValue({ checked: 2, sent: 1 });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('run recorder', () => {
    it('J-1: a clean run is one ok row with counts and times', async () => {
        const run = new CronRun('lead-inactivity');
        await run.finish({ moved: 4, name: 'Maria da Silva Souza Pereira dos Santos e outros nomes longos', nested: { a: 1, b: [1, 2, 3] } });
        expect(runs()).toHaveLength(1);
        expect(runs()[0]).toMatchObject({ job: 'lead-inactivity', status: 'ok', error: null, summary: { moved: 4, nested: { a: 1, b: 3 } } });
        expect(JSON.stringify(runs()[0].summary)).not.toContain('Maria');
        expect(Date.parse(String(runs()[0].finished_at))).toBeGreaterThanOrEqual(Date.parse(String(runs()[0].started_at)));
    });

    it('J-2: a failing step is named, scrubbed, uses its fallback and makes the run partial', async () => {
        const run = new CronRun('appointment-reminders');
        const value = await run.step('surveys', async () => { throw new Error('boom for maria@exemplo.com.br phone 11987654321'); }, 'fallback');
        expect(value).toBe('fallback');
        await run.finish({ ok: 1 });
        expect(runs()[0].status).toBe('partial');
        expect(String(runs()[0].error)).toContain('surveys: Error: boom for [email] phone [number]');
        expect(String(runs()[0].error)).not.toContain('maria@');
    });

    it('records the duration and marks a run that used most of its time limit as partial', async () => {
        let now = Date.parse('2027-01-01T09:00:00Z');
        const clock = () => new Date(now);
        const quick = new CronRun('agenda-alerts', clock);
        now += 10_000;
        await quick.finish({ sent: 1 });
        expect(runs()[0]).toMatchObject({ status: 'ok', error: null, summary: { sent: 1, durationMs: 10_000 } });

        now = Date.parse('2027-01-01T10:00:00Z');
        const slow = new CronRun('agenda-alerts', clock);
        now += 50_000; // 50 s of the 60 s limit
        await slow.finish({ sent: 2 });
        expect(runs()[1]).toMatchObject({ status: 'partial', error: 'slow: 50s of 60s', summary: { durationMs: 50_000 } });

        now = Date.parse('2027-01-01T11:00:00Z');
        const cut = new CronRun('professional-payouts', clock);
        now += 119_000;
        await cut.fail(new Error('timeout'));
        expect(runs()[2]).toMatchObject({ status: 'failed' });
        expect(String(runs()[2].error)).not.toContain('slow');
    });

    it('every cron route declares the same time limit the status view uses', async () => {
        const { readFileSync } = await import('node:fs');
        for (const [job, { maxSeconds }] of Object.entries(CRON_JOBS)) {
            const source = readFileSync(`src/app/api/cron/${job}/route.ts`, 'utf8');
            expect(source.match(/export const maxDuration = (\d+)/)?.[1], job).toBe(String(maxSeconds));
        }
    });

    it('a failed run keeps the short error', async () => {
        const run = new CronRun('professional-payouts');
        await run.fail(new Error('x'.repeat(500)));
        expect(runs()[0].status).toBe('failed');
        expect(String(runs()[0].error).length).toBeLessThanOrEqual(300);
    });

    it('recording failure never breaks the job', async () => {
        db.errors.tables.add('cron_runs');
        const run = new CronRun('lead-inactivity');
        await expect(run.finish({ a: 1 })).resolves.toBeUndefined();
        await expect(run.fail(new Error('x'))).resolves.toBeUndefined();
    });

    it('scrubs and summarizes defensively', () => {
        expect(scrubError('a@b.co 12345678')).toBe('a@b.co 12345678'.replace('a@b.co', '[email]').replace('12345678', '[number]'));
        expect(summarize({ n: Infinity, s: 'ok-word', long: 'this sentence has punctuation, so it is dropped', 'bad key!': 1 })).toEqual({ s: 'ok-word' });
    });

    it('old runs are purged', async () => {
        const now = Date.parse('2027-02-01T00:00:00Z');
        db.tables.cron_runs = [{ id: '1', job: 'a', started_at: '2026-12-01T00:00:00Z' }, { id: '2', job: 'a', started_at: '2027-01-30T00:00:00Z' }];
        expect(await purgeCronRuns(30, now)).toBe(1);
        expect(runs().map((r) => r.id)).toEqual(['2']);
    });
});

describe('scheduled routes record their runs', () => {
    it('J-1: lead-inactivity success and failure', async () => {
        services.inactivity.mockResolvedValueOnce({ moved: 2 });
        expect((await inactivity(request())).status).toBe(200);
        services.inactivity.mockRejectedValueOnce(new Error('db down'));
        const failed = await inactivity(request());
        expect(failed.status).toBe(500);
        expect(await failed.json()).toEqual({ error: 'failed' });
        expect(runs().map((r) => r.status)).toEqual(['ok', 'failed']);
    });

    it('J-2: appointment-reminders names the step that used to disappear, and the answer does not change', async () => {
        services.extendAllSeries.mockRejectedValue(new Error('series failed'));
        services.surveys.mockResolvedValue({ created: 1, sent: 1, summaries: 0 });
        const response = await reminders(request());
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ sent: 3, weekly: 0, surveys: { created: 1 } });
        expect(runs()).toHaveLength(1);
        expect(runs()[0].status).toBe('partial');
        expect(String(runs()[0].error)).toContain('weekly: Error: series failed');
    });

    it('J-2: appointment-reminders ends failed when the main step fails', async () => {
        services.sendAllReminders.mockRejectedValue(new Error('no reminders'));
        expect((await reminders(request())).status).toBe(500);
        expect(runs()[0].status).toBe('failed');
    });

    it('a request without the secret is refused and records nothing', async () => {
        expect((await reminders(request(null))).status).toBe(401);
        expect((await inactivity(request('wrong-secret-wrong-secret'))).status).toBe(401);
        expect(runs()).toHaveLength(0);
    });

    it('agenda-alerts: the run for every clinic is recorded, the per-clinic check is not', async () => {
        expect((await agendaAlerts(request())).status).toBe(200);
        expect(runs()).toHaveLength(1);
        expect(runs()[0]).toMatchObject({ job: 'agenda-alerts', status: 'ok' });
    });
});

describe('health and status routes', () => {
    it('H-1: health answers 200 without data, 503 when the database fails', async () => {
        db.tables.organizations = [{ id: '1', name: 'Segredo Clínica' }];
        const ok = await health();
        expect(ok.status).toBe(200);
        expect(await ok.json()).toEqual({ status: 'ok' });
        db.errors.tables.add('organizations');
        const down = await health();
        expect(down.status).toBe(503);
        expect(await down.json()).toEqual({ status: 'unavailable' });
    });

    it('H-2: status is closed without the secret, with a wrong one, or when none is configured', async () => {
        expect((await opsStatus(request(null))).status).toBe(401);
        expect((await opsStatus(request('wrong-secret-wrong-secret'))).status).toBe(401);
        process.env.CRON_SECRET = 'short';
        expect((await opsStatus(request('short'))).status).toBe(401);
    });

    it('J-3: status lists the last run per job, marks silent jobs stale and lists recent failures', async () => {
        const now = Date.now();
        const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
        db.tables.cron_runs = [
            { id: 'a', job: 'lead-inactivity', status: 'ok', started_at: hoursAgo(2), finished_at: hoursAgo(2), summary: {}, error: null },
            { id: 'b', job: 'appointment-reminders', status: 'ok', started_at: hoursAgo(50), finished_at: hoursAgo(50), summary: {}, error: null },
            { id: 'c', job: 'appointment-reminders', status: 'partial', started_at: hoursAgo(3), finished_at: hoursAgo(3), summary: {}, error: 'surveys: Error: x' },
            { id: 'd', job: 'professional-payouts', status: 'failed', started_at: hoursAgo(24 * 9), finished_at: hoursAgo(24 * 9), summary: {}, error: 'old' },
        ];
        const response = await opsStatus(request());
        expect(response.status).toBe(200);
        const body = await response.json();
        const byJob = Object.fromEntries(body.jobs.map((j: { job: string; stale: boolean; lastRun: { status: string } | null }) => [j.job, j]));
        expect(byJob['lead-inactivity']).toMatchObject({ stale: false, lastRun: { status: 'ok' } });
        expect(byJob['appointment-reminders']).toMatchObject({ stale: false, lastRun: { status: 'partial' } });
        expect(byJob['professional-payouts'].stale).toBe(true);
        expect(byJob['monthly-pix-issuance']).toMatchObject({ stale: true, lastRun: null });
        expect(body.failures.map((f: { job: string }) => f.job)).toEqual(['appointment-reminders']);
        expect(Object.keys(body.jobs)).toHaveLength(Object.keys(CRON_JOBS).length);
    });

    it('stale only after the interval with its margin', () => {
        const now = Date.now();
        const at = (h: number) => ({ started_at: new Date(now - h * 3_600_000).toISOString() });
        expect(OperationsService.isStale(at(35), 24, now)).toBe(false);
        expect(OperationsService.isStale(at(37), 24, now)).toBe(true);
        expect(OperationsService.isStale(null, 24, now)).toBe(true);
    });

    it('both routes are reachable without a session (the secret is checked inside)', () => {
        expect(isPublicRoute('/api/health')).toBe(true);
        expect(isPublicRoute('/api/ops/status')).toBe(true);
    });
});
