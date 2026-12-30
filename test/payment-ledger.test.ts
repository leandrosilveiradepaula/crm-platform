import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, calls: [] as Array<Record<string, unknown>>, fail: false, guardians: [] as Array<{ lead_id: string; name: string }> }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ in: async () => ({ data: fixture.guardians, error: null }) }) }) }) }),
    rpc: async (_name: string, args: Record<string, unknown>) => { fixture.calls.push(args); return fixture.fail ? { data: null, error: new Error('db') } : { data: fixture.rows, error: null }; },
}) }));

import { PaymentLedgerService, paymentLedgerCsv, startOfDay } from '../src/services/PaymentLedgerService';

const id = (n: number) => `aaaaaaaa-aaaa-aaaa-aaaa-${String(n).padStart(12, '0')}`;
const row = (n: number, extra: Record<string, unknown> = {}) => ({
    kind: 'payment', occurred_at: '2026-12-10T15:00:00Z', appointment_id: id(n), patient_id: id(100), patient_name: 'Paciente',
    service_name: 'Consulta', professional_name: 'Profissional', starts_at: '2026-12-09T12:00:00Z', amount_cents: 9000,
    method: 'pix_charge', charge_id: id(200), reference: null, ...extra,
});
beforeEach(() => { fixture.rows = []; fixture.calls = []; fixture.fail = false; fixture.guardians = []; });

describe('payment ledger', () => {
    it('queries whole local days and totals by method, refunds apart', async () => {
        fixture.rows = [row(1), row(2, { method: 'manual', amount_cents: 5000 }), row(3, { method: 'credit', amount_cents: 2000 }),
            row(4, { kind: 'refund', method: 'refund', amount_cents: 1000, reference: 'TED 1' }), row(5, { amount_cents: null, method: 'manual' }),
            row(6, { method: 'health_plan', amount_cents: 7000, charge_id: null })];
        const ledger = await PaymentLedgerService.report('org', { from: '2026-12-01', to: '2026-12-31' }, 'America/Sao_Paulo');
        expect(fixture.calls[0]).toMatchObject({ p_org: 'org', p_from: '2026-12-01T03:00:00.000Z', p_to: '2027-01-01T03:00:00.000Z', p_patient: null });
        expect(ledger.totals).toEqual({ pixCents: 9000, planCents: 7000, manualCents: 5000, creditCents: 2000, refundedCents: 1000, unrecordedCount: 1 });
    });

    it('rejects invalid ranges, patients, oversized and malformed data', async () => {
        await expect(PaymentLedgerService.report('org', { from: '2026-13-01', to: '2026-12-31' }, 'UTC')).rejects.toThrow('INVALID_RANGE');
        await expect(PaymentLedgerService.report('org', { from: '2026-12-02', to: '2026-12-01' }, 'UTC')).rejects.toThrow('INVALID_RANGE');
        await expect(PaymentLedgerService.report('org', { from: '2026-12-01', to: '2026-12-02', patientId: 'x' }, 'UTC')).rejects.toThrow('INVALID_PATIENT');
        fixture.rows = Array.from({ length: 5001 }, (_, i) => row(i + 1));
        await expect(PaymentLedgerService.report('org', { from: '2026-12-01', to: '2026-12-02' }, 'UTC')).rejects.toThrow('TOO_LARGE');
        fixture.rows = [row(1, { method: 'other' })];
        await expect(PaymentLedgerService.report('org', { from: '2026-12-01', to: '2026-12-02' }, 'UTC')).rejects.toThrow('INVALID_DATA');
        fixture.fail = true;
        await expect(PaymentLedgerService.report('org', { from: '2026-12-01', to: '2026-12-02' }, 'UTC')).rejects.toThrow('UNAVAILABLE');
    });

    it('exports a safe CSV with negative refunds and formula guards', async () => {
        fixture.rows = [row(1, { patient_name: '=cmd' }), row(2, { kind: 'refund', method: 'refund', amount_cents: 1000 })];
        const csv = paymentLedgerCsv(await PaymentLedgerService.report('org', { from: '2026-12-01', to: '2026-12-31' }, 'America/Sao_Paulo'));
        expect(csv.startsWith('\uFEFF')).toBe(true);
        expect(csv).toContain(`"'=cmd"`);
        expect(csv).toContain('"-10,00"');
        expect(csv).toContain('"90,00"');
    });

    it('finds the start of a day in the clinic time zone', () => {
        expect(startOfDay('2026-12-01', 'America/Sao_Paulo')).toBe('2026-12-01T03:00:00.000Z');
        expect(startOfDay('2026-12-01', 'UTC')).toBe('2026-12-01T00:00:00.000Z');
    });

    it('shows the financial guardian of the patient in the screen data and the CSV', async () => {
        fixture.rows = [row(1)];
        fixture.guardians = [{ lead_id: id(100), name: 'Mãe da paciente' }];
        const ledger = await PaymentLedgerService.report('org', { from: '2026-12-01', to: '2026-12-31' }, 'UTC');
        expect(ledger.rows[0].guardianName).toBe('Mãe da paciente');
        expect(paymentLedgerCsv(ledger)).toContain('"Responsável financeiro"');
        expect(paymentLedgerCsv(ledger)).toContain('"Mãe da paciente"');
    });
});
