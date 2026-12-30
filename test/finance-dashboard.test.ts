import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ ledgerFails: false, calls: [] as unknown[] }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('@/services/PaymentLedgerService', () => ({ PaymentLedgerService: {
    timeZone: async () => 'America/Sao_Paulo',
    report: async (_org: string, range: unknown) => {
        fixture.calls.push(range);
        if (fixture.ledgerFails) throw new Error('PAYMENT_LEDGER_UNAVAILABLE');
        return { totals: { pixCents: 10_000, planCents: 1_000, manualCents: 5_000, creditCents: 2_000, refundedCents: 3_000, unrecordedCount: 1 } };
    },
} }));
vi.mock('@/services/MonthlyBillingPreviewService', () => ({ MonthlyBillingPreviewService: { preview: async () => ({
    complete: true, reviews: [{ amountCents: 700 }],
    patients: [
        { status: 'ready', items: [{ amountCents: 15_000 }, { amountCents: null }], charges: [{ status: 'open', amountCents: 15_000, dueOn: '2026-12-01' }, { status: 'replaced', amountCents: 9_999, dueOn: '2026-11-01' }] },
        { status: 'review', items: [{ amountCents: 8_000 }], charges: [] },
        { status: 'ready', items: [], charges: [] },
    ],
}) } }));
vi.mock('@/services/PlanReceivableService', () => ({ PlanReceivableService: { report: async () => ({ totals: [
    { sessions: 4, expectedCents: 40_000, receivedCents: 10_000, openCents: 20_000, overdueCents: 5_000, deniedCents: 5_000, unpriced: 1 },
    { sessions: 2, expectedCents: 20_000, receivedCents: 20_000, openCents: 0, overdueCents: 0, deniedCents: 0, unpriced: 0 },
] }) } }));
vi.mock('@/services/ProfessionalPayoutService', () => ({ ProfessionalPayoutService: { report: async () => ({ settings: { enabled: true }, rows: [
    { status: 'waiting_invoice', amountCents: 6_000, invoiceDueOn: '2026-12-10', paidAt: null },
    { status: 'waiting_invoice', amountCents: 0, invoiceDueOn: '2026-12-10', paidAt: null },
    { status: 'invoice_received', amountCents: 4_000, invoiceDueOn: null, paidAt: null },
    { status: 'paid', amountCents: 3_000, invoiceDueOn: null, paidAt: '2026-12-05T15:00:00.000Z' },
    { status: 'paid', amountCents: 9_000, invoiceDueOn: null, paidAt: '2026-11-05T15:00:00.000Z' },
] }) } }));

import { monthBounds, monthLabel, parseMonth, shiftMonth } from '../src/config/finance-dashboard';
import { FinancialDashboardService } from '../src/services/FinancialDashboardService';
import { FinancialDashboardContent } from '../src/components/financeiro/FinancialDashboardContent';

describe('month helpers', () => {
    it('accepts only a real YYYY-MM', () => {
        expect(parseMonth('2026-12')).toBe('2026-12');
        for (const bad of ['2026-13', '2026-00', '26-12', '2026-1', '2019-12', '2101-01', '', null, undefined, 5]) expect(parseMonth(bad)).toBeNull();
    });
    it('moves across years and finds the last day', () => {
        expect(shiftMonth('2026-12', 1)).toBe('2027-01');
        expect(shiftMonth('2027-01', -1)).toBe('2026-12');
        expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
        expect(monthBounds('2027-02').to).toBe('2027-02-28');
        expect(monthBounds('2026-12').to).toBe('2026-12-31');
        expect(monthLabel('2026-12')).toBe('dezembro de 2026');
    });
});

describe('financial dashboard', () => {
    const now = Date.parse('2026-12-15T15:00:00.000Z');

    it('sums each block from the services that own the flow', async () => {
        fixture.ledgerFails = false;
        const dashboard = await FinancialDashboardService.report('org', '2026-12', now);
        expect(fixture.calls.at(-1)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
        expect(dashboard.received).toEqual({ ok: true, value: expect.objectContaining({ receivedCents: 18_000, planCents: 1_000, refundedCents: 3_000, netCents: 15_000, unrecordedCount: 1 }) });
        expect(dashboard.owed).toEqual({ ok: true, value: expect.objectContaining({
            patients: 2, owedCents: 23_000, unpricedSessions: 1, heldPatients: 1, openPixCount: 1, openPixCents: 15_000, overduePixCount: 1, overduePixCents: 15_000, reviewCount: 1, reviewCents: 700,
        }) });
        expect(dashboard.plans).toEqual({ ok: true, value: expect.objectContaining({ sessions: 6, expectedCents: 60_000, receivedCents: 30_000, openCents: 20_000, overdueCents: 5_000, deniedCents: 5_000, unpriced: 1 }) });
        expect(dashboard.payouts).toEqual({ ok: true, value: expect.objectContaining({
            enabled: true, waitingCount: 1, waitingCents: 6_000, lateInvoiceCount: 1, toPayCount: 1, toPayCents: 4_000, paidCount: 1, paidCents: 3_000,
        }) });
        expect(dashboard.today).toBe('2026-12-15');
    });

    it('shows one failed block as unavailable without hiding the others', async () => {
        fixture.ledgerFails = true;
        const dashboard = await FinancialDashboardService.report('org', '2026-12', now);
        expect(dashboard.received).toEqual({ ok: false });
        expect(dashboard.owed.ok && dashboard.plans.ok && dashboard.payouts.ok).toBe(true);
    });
});

describe('financial dashboard links', () => {
    it('end on the last day of the month, which the reports accept', async () => {
        fixture.ledgerFails = false;
        const dashboard = await FinancialDashboardService.report('org', '2027-02', Date.parse('2027-02-10T15:00:00.000Z'));
        const html = renderToStaticMarkup(createElement(FinancialDashboardContent, { dashboard }));
        expect(html.match(/inicio=2027-02-01&amp;fim=2027-02-28/g)).toHaveLength(2);
    });
});
