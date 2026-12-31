import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const fixture = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    rpc: [] as { name: string; args: Record<string, unknown> }[],
    eq: [] as { table: string; column: string; value: unknown }[],
    sent: [] as string[],
    audits: [] as { action: string; reference: string | null }[],
    permission: 'ok' as 'ok' | 'denied',
}));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => { fixture.rpc.push({ name, args }); return { data: name === 'create_professional_payouts' ? (args.p_payouts as unknown[]).length : null, error: null }; },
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
vi.mock('@/services/AlertService', () => ({ AlertService: { tryRaise: async () => undefined, reportBillingJob: async () => undefined } }));
vi.mock('@/services/EvolutionService', () => ({ EvolutionService: {} }));
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {
    sendToProfessional: async (_org: string, _professional: unknown, text: string) => { fixture.sent.push(text); return { ok: true }; },
} }));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: {
    settings: async () => ({
        timeZone: 'America/Sao_Paulo',
        professionals: [{ id: 'prof-1', name: 'Ana Teste', phone: '5511999990001' }, { id: 'prof-2', name: 'Bia Teste', phone: '' }],
        services: [{ id: 'svc-1', name: 'Psicoterapia' }],
    }),
} }));
vi.mock('@/lib/server-authorization', () => ({
    requirePermission: async () => { if (fixture.permission === 'denied') throw new Error('FORBIDDEN'); return { organizationId: 'org-a', userId: 'user-1' }; },
}));
vi.mock('@/lib/financial-audit', () => ({
    requireFinancialAudit: async (_context: unknown, action: string, reference?: string | null) => { fixture.audits.push({ action, reference: reference ?? null }); },
    recordFinancialAudit: async (_context: unknown, action: string, reference?: string | null) => { fixture.audits.push({ action, reference: reference ?? null }); },
}));

import { PayoutStatementPdf } from '../src/components/financeiro/PayoutStatementPdf';
import { payoutLineOf, sanitizePayoutSettings, totalsByPayout } from '../src/config/professional-payouts';
import { payoutStatementCsv, payoutStatementMessages } from '../src/lib/finance/payout-statement';
import { ProfessionalPayoutService, type PayoutStatement } from '../src/services/ProfessionalPayoutService';

const ORG = 'org-a';
const PAYOUT = '00000000-0000-4000-8000-0000000000aa';
const settings = sanitizePayoutSettings({ enabled: true, closingDay: 5, defaultPercent: 60, servicePercents: { 'svc-1': { online: 50 } } });
const session = (id: string, patch: Partial<Parameters<typeof payoutLineOf>[1]> = {}) => ({
    id, professionalId: 'prof-1', startsAt: '2027-03-02T13:00:00.000Z', serviceId: 'svc-1', serviceName: 'Psicoterapia', modality: null, place: null, ...patch,
});

beforeEach(() => {
    fixture.tables = {}; fixture.rpc = []; fixture.eq = []; fixture.sent = []; fixture.audits = []; fixture.permission = 'ok';
});

describe('lines of a payout', () => {
    it('a private session counts at the patient value, a plan session at the plan value for the clinic', () => {
        expect(payoutLineOf(settings, session('a'), { kind: 'particular', amount: 15_000, clinic: null })).toMatchObject({ coverage: 'particular', place: 'clinic', baseCents: 15_000, percent: 60, amountCents: 9_000 });
        expect(payoutLineOf(settings, session('b'), { kind: 'plan', amount: 0, clinic: '9000' })).toMatchObject({ coverage: 'plan', baseCents: 9_000, amountCents: 5_400 });
    });

    it('uses the percentage of the service and place, and rounds each session down on its own', () => {
        expect(payoutLineOf(settings, session('c', { modality: 'online' }), { kind: 'particular', amount: 10_001, clinic: null })).toMatchObject({ place: 'online', percent: 50, amountCents: 5_000 });
    });

    it('a session without a registered value has no money and is not worth zero', () => {
        for (const price of [undefined, { kind: 'plan', amount: 0, clinic: null }, { kind: 'particular', amount: -1, clinic: null }]) {
            expect(payoutLineOf(settings, session('d'), price)).toMatchObject({ baseCents: null, percent: null, amountCents: null });
        }
    });

    it('the totals of a payout are the sum of its lines, by professional and coverage', () => {
        const lines = [
            payoutLineOf(settings, session('1'), { kind: 'particular', amount: 10_000, clinic: null }),
            payoutLineOf(settings, session('2'), { kind: 'particular', amount: 10_001, clinic: null }),
            payoutLineOf(settings, session('3'), undefined),
            payoutLineOf(settings, session('4', { professionalId: 'prof-2' }), { kind: 'plan', amount: 0, clinic: 9_000 }),
        ];
        const totals = totalsByPayout(lines);
        expect(totals.get('prof-1|particular')).toMatchObject({ sessions: 3, unpriced: 1, baseCents: 20_001, amountCents: 12_000 });
        expect(totals.get('prof-2|plan')).toMatchObject({ sessions: 1, unpriced: 0, baseCents: 9_000, amountCents: 5_400 });
        for (const entry of totals.values()) expect(entry.lines.reduce((sum, line) => sum + (line.amountCents ?? 0), 0)).toBe(entry.amountCents);
    });
});

describe('closing writes the lines together with the payout', () => {
    it('sends the payouts and the lines in one call, without the patient', async () => {
        fixture.tables.appointments = [
            { id: 'ap-1', professional_id: 'prof-1', service_id: 'svc-1', modality: null, place: null, starts_at: '2027-03-02T13:00:00Z', lead_id: 'secret-patient' },
            { id: 'ap-2', professional_id: 'prof-1', service_id: 'svc-1', modality: 'online', place: null, starts_at: '2027-03-03T13:00:00Z', lead_id: 'secret-patient' },
            { id: 'ap-3', professional_id: 'prof-1', service_id: null, modality: null, place: null, starts_at: '2027-03-04T13:00:00Z', lead_id: 'secret-patient' },
        ];
        fixture.tables.appointment_price_snapshots = [
            { appointment_id: 'ap-1', coverage_kind: 'particular', amount_cents: 10_000, clinic_session_price_cents: null },
            { appointment_id: 'ap-2', coverage_kind: 'particular', amount_cents: 10_000, clinic_session_price_cents: null },
        ];
        const result = await ProfessionalPayoutService.closeOrganization(ORG, settings, Date.UTC(2027, 3, 10, 15));
        expect(result.created).toBe(1);
        const call = fixture.rpc.find((item) => item.name === 'create_professional_payouts');
        expect(call?.args.p_org).toBe(ORG);
        expect(call?.args.p_payouts).toEqual([expect.objectContaining({
            professional_id: 'prof-1', period_start: '2027-03-01', coverage: 'particular', sessions_count: 3, unpriced_count: 1, base_cents: 20_000, amount_cents: 11_000, percent: 55,
        })]);
        const items = call?.args.p_items as Row[];
        expect(items).toHaveLength(3);
        expect(items.map((item) => [item.place, item.amount_cents])).toEqual([['clinic', 6_000], ['online', 5_000], ['clinic', null]]);
        expect(items[0]).toMatchObject({ service_name: 'Psicoterapia', appointment_id: 'ap-1', period_start: '2027-03-01' });
        expect(JSON.stringify(call?.args)).not.toContain('secret-patient');
        expect(Object.keys(items[0]).sort()).toEqual(['amount_cents', 'appointment_id', 'base_cents', 'coverage', 'percent', 'period_start', 'place', 'professional_id', 'service_name', 'starts_at']);
    });
});

const statementOf = (patch: Partial<PayoutStatement['payout']> = {}, lines: PayoutStatement['lines'] = []): PayoutStatement => ({
    clinicName: 'Clínica Teste', timeZone: 'America/Sao_Paulo', lines,
    payout: {
        id: PAYOUT, professionalId: 'prof-1', professionalName: 'Ana Teste', periodStart: '2027-03-01', sessions: lines.length, unpriced: 0, baseCents: 20_000, percent: 55, amountCents: 11_000,
        status: 'waiting_invoice', alertStatus: 'pending', alertedAt: null, invoiceReceivedAt: null, hasInvoice: false, paidAt: null, paidNote: null,
        coverage: 'particular', invoiceDueOn: null, expectedPayOn: null, remindersCount: 0, deductionCents: 0, ...patch,
    },
});
const lineOf = (day: number, base: number | null): PayoutStatement['lines'][number] => ({
    startsAt: `2027-03-${String(day).padStart(2, '0')}T13:00:00.000Z`, serviceName: 'Psicoterapia', place: 'clinic',
    baseCents: base, percent: base === null ? null : 60, amountCents: base === null ? null : Math.floor(base * 0.6),
});

describe('statement of a payout', () => {
    it('reads the payout and its lines of the caller company only', async () => {
        fixture.tables.professional_payouts = [{ id: PAYOUT, organization_id: ORG, professional_id: 'prof-1', professional_name: 'Ana Teste', period_start: '2027-03-01', coverage: 'particular', sessions_count: 1, unpriced_count: 0, base_cents: 10_000, percent: 60, amount_cents: 6_000, status: 'waiting_invoice', alert_status: 'pending', deduction_cents: 0, reminders_count: 0 }];
        fixture.tables.professional_payout_items = [{ starts_at: '2027-03-02T13:00:00Z', service_name: 'Psicoterapia', place: 'clinic', base_cents: '10000', percent: '60.00', amount_cents: '6000' }];
        const statement = await ProfessionalPayoutService.statement(ORG, PAYOUT);
        expect(statement?.lines).toEqual([{ startsAt: '2027-03-02T13:00:00Z', serviceName: 'Psicoterapia', place: 'clinic', baseCents: 10_000, percent: 60, amountCents: 6_000 }]);
        for (const table of ['professional_payouts', 'professional_payout_items']) {
            expect(fixture.eq).toContainEqual({ table, column: 'organization_id', value: ORG });
        }
        await expect(ProfessionalPayoutService.statement(ORG, 'not-an-id')).rejects.toThrow('Repasse inválido.');
    });

    it('the CSV lists each session and ends with the total the payout was closed with', () => {
        const csv = payoutStatementCsv(statementOf({ sessions: 2, unpriced: 1, deductionCents: 1_000, amountCents: 10_000 }, [lineOf(2, 10_000), lineOf(3, null)]));
        const lines = csv.replace('\uFEFF', '').replace(/"/g, '').trim().split('\r\n');
        expect(lines[0]).toBe('Data;Hora;Serviço;Local;Valor da sessão (R$);Percentual;Repasse (R$)');
        expect(lines[1]).toBe('02/03/2027;10:00;Psicoterapia;Clínica;100,00;60%;60,00');
        expect(lines[2]).toContain('sem valor');
        expect(lines.at(-3)).toContain('110,00');
        expect(lines.at(-2)).toBe('Desconto de sessões recusadas pelo plano (já abatido);;;;;;10,00');
        expect(lines.at(-1)).toBe('Valor do repasse;;;;;;100,00');
    });

    it('renders the statement as a PDF, with and without lines', async () => {
        for (const lines of [[lineOf(2, 10_000), lineOf(3, null)], []]) {
            const pdf = await renderToBuffer(React.createElement(PayoutStatementPdf, { statement: statementOf({ deductionCents: 500 }, lines) }) as Parameters<typeof renderToBuffer>[0]);
            expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
        }
    });

    it('the WhatsApp text never passes the limit and always ends with the total', () => {
        const many = Array.from({ length: 120 }, (_, index) => lineOf((index % 27) + 1, 10_000));
        const parts = payoutStatementMessages(statementOf({ sessions: 120 }, many));
        expect(parts.length).toBeGreaterThan(1);
        for (const part of parts) expect(part.length).toBeLessThanOrEqual(3_600);
        expect(parts.join('\n').replace(/\u00a0/g, ' ')).toContain('Valor do repasse: R$ 110,00.');
        expect(parts.join('\n').split('\n').filter((line) => line.includes('Psicoterapia')).length).toBe(120);
        expect(payoutStatementMessages(statementOf({}, [lineOf(2, 10_000)]))).toHaveLength(1);
    });

    it('sends the statement to the professional, and refuses a payout without lines or without a phone', async () => {
        fixture.tables.professional_payouts = [{ id: PAYOUT, organization_id: ORG, professional_id: 'prof-1', professional_name: 'Ana Teste', period_start: '2027-03-01', coverage: 'particular', sessions_count: 1, base_cents: 10_000, percent: 60, amount_cents: 6_000, status: 'waiting_invoice', alert_status: 'pending', deduction_cents: 0, reminders_count: 0 }];
        await expect(ProfessionalPayoutService.sendStatement(ORG, PAYOUT)).rejects.toThrow('não tem as sessões registradas');
        fixture.tables.professional_payout_items = [{ starts_at: '2027-03-02T13:00:00Z', service_name: 'Psicoterapia', place: 'clinic', base_cents: 10_000, percent: 60, amount_cents: 6_000 }];
        await ProfessionalPayoutService.sendStatement(ORG, PAYOUT);
        expect(fixture.sent).toHaveLength(1);
        expect(fixture.sent[0]).toContain('02/03');
        fixture.tables.professional_payouts[0].professional_id = 'prof-2';
        await expect(ProfessionalPayoutService.sendStatement(ORG, PAYOUT)).rejects.toThrow('WhatsApp cadastrado');
    });
});

describe('who can open the statement', () => {
    it('the download needs billing:view and is logged first', async () => {
        const { GET } = await import('../src/app/api/financeiro/repasses/demonstrativo/route');
        fixture.permission = 'denied';
        expect((await GET(new Request(`http://crm.test/api/financeiro/repasses/demonstrativo?repasse=${PAYOUT}`))).status).toBe(403);
        expect(fixture.audits).toEqual([]);
        fixture.permission = 'ok';
        fixture.tables.professional_payouts = [{ id: PAYOUT, organization_id: ORG, professional_id: 'prof-1', professional_name: 'Ana Teste', period_start: '2027-03-01', coverage: 'particular', sessions_count: 1, base_cents: 10_000, percent: 60, amount_cents: 6_000, status: 'waiting_invoice', alert_status: 'pending', deduction_cents: 0, reminders_count: 0 }];
        fixture.tables.professional_payout_items = [{ starts_at: '2027-03-02T13:00:00Z', service_name: 'Psicoterapia', place: 'clinic', base_cents: 10_000, percent: 60, amount_cents: 6_000 }];
        const response = await GET(new Request(`http://crm.test/api/financeiro/repasses/demonstrativo?repasse=${PAYOUT}&formato=csv`));
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toContain('text/csv');
        expect(await response.text()).toContain('Psicoterapia');
        expect(fixture.audits).toEqual([{ action: 'payout.statement_export', reference: PAYOUT }]);
    });

    it('sending to the professional needs billing:confirm; reading the lines needs billing:view', async () => {
        const actions = await import('../src/app/(dashboard)/financeiro/repasses/actions');
        fixture.permission = 'denied';
        expect((await actions.sendPayoutStatement(PAYOUT)).success).toBe(false);
        expect((await actions.loadPayoutStatement(PAYOUT)).success).toBe(false);
        expect(fixture.sent).toEqual([]);
    });
});
