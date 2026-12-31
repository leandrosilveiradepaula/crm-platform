import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    raised: [] as { kind: string; ref: string }[],
    resolved: [] as { kind: string; refs: string[] }[],
    eq: [] as { table: string; column: string; value: unknown }[],
    rpc: [] as string[],
}));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string) => { fixture.rpc.push(name); return { data: 0, error: null }; },
    from: (table: string) => {
        const query = {
            select: () => query, order: () => query, gte: () => query, lt: () => query, gt: () => query, in: () => query, limit: () => query,
            eq: (column: string, value: unknown) => { fixture.eq.push({ table, column, value }); return query; },
            maybeSingle: async () => ({ data: (fixture.tables[table] ?? [])[0] ?? null, error: null }),
            then: (done: (value: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: fixture.tables[table] ?? [], error: null }).then(done),
        };
        return query;
    },
}) }));
vi.mock('@/services/AlertService', () => ({ AlertService: {
    tryRaise: async (_org: string, kind: string, input: { ref: string }) => { fixture.raised.push({ kind, ref: input.ref }); },
    tryResolve: async (_org: string, kind: string, refs: string[]) => { fixture.resolved.push({ kind, refs }); },
    reportBillingJob: async () => undefined,
} }));
vi.mock('@/services/EvolutionService', () => ({ EvolutionService: {} }));
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {} }));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: {
    settings: async () => ({
        timeZone: 'America/Sao_Paulo',
        professionals: [{ id: 'prof-1', name: 'Ana Teste', phone: '' }, { id: 'prof-2', name: 'Bia Teste', phone: '' }],
        services: [{ id: 'svc-1', name: 'Psicoterapia' }],
    }),
} }));

import { ALERT_KIND_CONFIG } from '../src/config/alerts';
import { sanitizePayoutSettings } from '../src/config/professional-payouts';
import { PayoutUnpricedService } from '../src/services/PayoutUnpricedService';
import { ProfessionalPayoutService } from '../src/services/ProfessionalPayoutService';

const ORG = 'org-a';
const LEAD = '00000000-0000-4000-8000-0000000000a1';
const session = (id: string, professional: string, day: number) => ({
    id, professional_id: professional, service_id: 'svc-1', starts_at: `2027-02-${String(day).padStart(2, '0')}T13:00:00Z`, lead_id: LEAD, modality: null, place: null,
});

beforeEach(() => {
    fixture.tables = {}; fixture.raised = []; fixture.resolved = []; fixture.eq = []; fixture.rpc = [];
});

describe('attended sessions without a value', () => {
    it('lists the ones that would enter a payout with no value, with the reason, and skips priced ones and professionals already closed', async () => {
        fixture.tables.appointments = [session('priced', 'prof-1', 2), session('none', 'prof-1', 3), session('plan-null', 'prof-1', 4), session('closed-prof', 'prof-2', 5)];
        fixture.tables.appointment_price_snapshots = [
            { appointment_id: 'priced', coverage_kind: 'particular', amount_cents: 10_000, clinic_session_price_cents: null },
            { appointment_id: 'plan-null', coverage_kind: 'plan', amount_cents: 0, clinic_session_price_cents: null },
        ];
        fixture.tables.professional_payouts = [{ professional_id: 'prof-2' }];
        fixture.tables.leads = [{ id: LEAD, contact_name: 'Pessoa Teste', company: null }];
        const report = await PayoutUnpricedService.forPeriod(ORG, '2027-02-01');
        expect(report.total).toBe(2);
        expect(report.sessions.map((item) => [item.appointmentId, item.reason, item.day, item.professionalName, item.serviceName, item.patientName])).toEqual([
            ['none', 'no_price', '2027-02-03', 'Ana Teste', 'Psicoterapia', 'Pessoa Teste'],
            ['plan-null', 'plan_without_value', '2027-02-04', 'Ana Teste', 'Psicoterapia', 'Pessoa Teste'],
        ]);
        for (const table of ['appointments', 'appointment_price_snapshots', 'professional_payouts', 'leads']) {
            expect(fixture.eq).toContainEqual({ table, column: 'organization_id', value: ORG });
        }
    });

    it('counts without listing, and a month with nothing to fix is empty', async () => {
        fixture.tables.appointments = [session('none', 'prof-1', 3)];
        expect(await PayoutUnpricedService.count(ORG, '2027-02-01')).toBe(1);
        fixture.tables.appointments = [];
        expect((await PayoutUnpricedService.forPeriod(ORG, '2027-02-01')).sessions).toEqual([]);
    });

    it('the alert goes to the Financeiro and the Administrador and carries no patient, value or name', () => {
        expect(ALERT_KIND_CONFIG.payout_unpriced.audience).toEqual(['finance', 'admin']);
        expect(ALERT_KIND_CONFIG.payout_unpriced.showsPatient).toBe(false);
        expect(ALERT_KIND_CONFIG.payout_unpriced.href).toBe('/financeiro/repasses');
    });
});

describe('warning before the closing', () => {
    const settings = sanitizePayoutSettings({ enabled: true, closingDay: 10, defaultPercent: 60 });
    const run = async (day: number) => { fixture.raised = []; fixture.resolved = []; await ProfessionalPayoutService.closeOrganization(ORG, settings, Date.UTC(2027, 2, day, 15)); };

    it('warns on the first day of the window and on the last day before the closing, never on other days or after', async () => {
        fixture.tables.appointments = [session('none', 'prof-1', 3)];
        for (const day of [1, 6, 8, 11, 20]) { await run(day); expect(fixture.raised, `day ${day}`).toEqual([]); }
        for (const day of [7, 9]) { await run(day); expect(fixture.raised, `day ${day}`).toEqual([{ kind: 'payout_unpriced', ref: '2027-02' }]); }
    });

    it('closes the alert when nothing is left without a value', async () => {
        fixture.tables.appointments = [];
        await run(7);
        expect(fixture.raised).toEqual([]);
        expect(fixture.resolved).toEqual([{ kind: 'payout_unpriced', refs: ['2027-02'] }]);
    });

    it('the closing day starts the window earlier when the plan closes first', async () => {
        const early = sanitizePayoutSettings({ enabled: true, closingDay: 10, planClosingDay: 5 });
        fixture.tables.appointments = [session('none', 'prof-1', 3)];
        await ProfessionalPayoutService.closeOrganization(ORG, early, Date.UTC(2027, 2, 2, 15));
        expect(fixture.raised).toEqual([{ kind: 'payout_unpriced', ref: '2027-02' }]);
    });
});
