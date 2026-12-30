import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const fixture = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    raised: [] as { kind: string; ref: string }[],
    reported: [] as { job: string; failed: boolean }[],
}));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async () => ({ data: true, error: null }),
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
    from: (table: string) => {
        const filters: ((row: Record<string, unknown>) => boolean)[] = [];
        let patch: Record<string, unknown> | null = null;
        let sort: string | null = null;
        const run = () => {
            const found = (fixture.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
            if (sort) found.sort((a, b) => String(a[sort!]).localeCompare(String(b[sort!])));
            if (patch) found.forEach((row) => Object.assign(row, patch));
            return found;
        };
        const where = (test: (row: Record<string, unknown>) => boolean) => { filters.push(test); return query; };
        const query = {
            select: () => query,
            update: (value: Record<string, unknown>) => { patch = value; return query; },
            eq: (column: string, value: unknown) => where((row) => row[column] === value),
            in: (column: string, values: unknown[]) => where((row) => values.includes(row[column])),
            gt: (column: string, value: number) => where((row) => Number(row[column]) > value),
            order: (column: string) => { sort = column; return query; },
            limit: () => query,
            maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
            then: (done: (value: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: run(), error: null }).then(done),
        };
        return query;
    },
}) }));
vi.mock('@/services/AlertService', () => ({ AlertService: {
    tryRaise: async (_org: string, kind: string, input: { ref: string }) => { fixture.raised.push({ kind, ref: input.ref }); },
    reportBillingJob: async (_org: string, job: string, failed: boolean) => { fixture.reported.push({ job, failed }); },
} }));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: {
    settings: async () => ({ timeZone: 'America/Sao_Paulo', professionals: [{ id: 'prof-1', name: 'Ana Teste', phone: '' }] }),
} }));
vi.mock('@/services/EvolutionService', () => ({ EvolutionService: {
    downloadMedia: async () => ({ bytes: new TextEncoder().encode('%PDF-1.7 test') }),
} }));

import { isPublicRoute } from '../src/lib/public-routes';
import { MonthlyBillingPreviewService } from '../src/services/MonthlyBillingPreviewService';
import { ProfessionalPayoutService } from '../src/services/ProfessionalPayoutService';

const ORG = 'org';
const PAYOUT = '00000000-0000-4000-8000-000000000001';
const payout = (patch: Row = {}): Row => ({
    id: PAYOUT, organization_id: ORG, professional_id: 'prof-1', professional_name: 'Ana Teste', period_start: '2026-11-01',
    status: 'waiting_invoice', alert_status: 'pending', amount_cents: 5000, ...patch,
});

beforeEach(() => {
    vi.restoreAllMocks();
    fixture.tables = {};
    fixture.raised = [];
    fixture.reported = [];
});

describe('scheduled routes', () => {
    const crons = (JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as { crons: { path: string }[] }).crons;

    // The scheduler has no session: a path the middleware protects answers 401 and the job never runs.
    it.each(crons.map((cron) => cron.path))('%s reaches its own secret check', (path) => {
        expect(isPublicRoute(path)).toBe(true);
        expect(readFileSync(resolve(process.cwd(), `src/app${path}/route.ts`), 'utf8')).toContain('CRON_SECRET');
    });
});

describe('invoice sent by the professional', () => {
    it('goes to the oldest payout with a value, never to a zero one', async () => {
        fixture.tables.professional_payouts = [
            payout({ id: 'zero', period_start: '2026-10-01', amount_cents: 0 }),
            payout({ id: 'valued', period_start: '2026-11-01' }),
        ];
        const result = await ProfessionalPayoutService.receiveInvoice(ORG, 'prof-1',
            { id: 'media', mimeType: 'application/pdf', channel: 'whatsapp_evolution' }, 'message-1');
        expect(result?.periodStart).toBe('2026-11-01');
        expect(fixture.tables.professional_payouts.map((row) => row.status)).toEqual(['waiting_invoice', 'invoice_received']);
    });
});

describe('failures of the money jobs', () => {
    const payouts = { app_settings: [{ organization_id: ORG, key: 'professional_payouts', value: { enabled: true } }] };
    const issuance = { app_settings: [{ organization_id: ORG, key: 'payment_policy', value: { monthlyBilling: {
        startsOn: '2027-01-01', automaticPixIssuanceEnabled: true, pixRecipient: { key: 'fixture', name: 'TEST', city: 'TEST' },
    } } }] };

    it('opens an alert when the payout closing fails and closes it on the next good run', async () => {
        fixture.tables = structuredClone(payouts);
        const close = vi.spyOn(ProfessionalPayoutService, 'closeOrganization').mockRejectedValueOnce(new Error('boom'));
        await ProfessionalPayoutService.runClosing();
        close.mockResolvedValueOnce({ created: 0, alerted: 0 });
        await ProfessionalPayoutService.runClosing();
        expect(fixture.reported).toEqual([{ job: 'payout_closing', failed: true }, { job: 'payout_closing', failed: false }]);
    });

    it('reports an incomplete billing read as a failed issuance', async () => {
        fixture.tables = structuredClone(issuance);
        vi.spyOn(MonthlyBillingPreviewService, 'preview').mockResolvedValue({ complete: false } as never);
        expect(await MonthlyBillingPreviewService.runAutomaticIssuance()).toMatchObject({ failed: 1, chargesCreated: 0 });
        expect(fixture.reported).toEqual([{ job: 'pix_issuance', failed: true }]);
    });

    it('warns the Financeiro when the professional has no phone for the payout notice', async () => {
        fixture.tables.professional_payouts = [payout()];
        expect(await ProfessionalPayoutService.resendAlert(ORG, PAYOUT)).toBe('no_phone');
        expect(fixture.raised).toEqual([{ kind: 'payout_send_failed', ref: PAYOUT }]);
    });
});
