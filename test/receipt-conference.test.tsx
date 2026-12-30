import React from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const fixture = vi.hoisted(() => ({
    role: 'finance',
    tables: {} as Record<string, Record<string, unknown>[]>,
    failing: '' as string,
    rpc: [] as { name: string; args: Record<string, unknown> }[],
    rpcError: null as { message: string } | null,
    alerts: [] as { kind: string; ref: unknown }[],
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/hooks/usePermissions', async () => {
    const { roleAllowsPermission } = await import('@/lib/permission-matrix');
    return { usePermissions: () => ({ can: (permission: Parameters<typeof roleAllowsPermission>[1]) => roleAllowsPermission(fixture.role, permission) }) };
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
        fixture.rpc.push({ name, args });
        return { data: fixture.rpcError ? null : '00000000-0000-4000-8000-000000000099', error: fixture.rpcError };
    },
    from: (table: string) => {
        const filters: ((row: Record<string, unknown>) => boolean)[] = [];
        const result = () => table === fixture.failing
            ? { data: null, error: new Error('unavailable') }
            : { data: (fixture.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row))), error: null };
        const query = {
            select: () => query,
            eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return query; },
            in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return query; },
            gte: (column: string, value: string) => { filters.push((row) => String(row[column]) >= value); return query; },
            lte: (column: string, value: string) => { filters.push((row) => String(row[column]) <= value); return query; },
            order: () => query,
            limit: () => query,
            maybeSingle: async () => { const { data, error } = result(); return { data: data?.[0] ?? null, error }; },
            then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
        };
        return query;
    },
}) }));
vi.mock('@/services/AlertService', () => ({ AlertService: {
    tryRaise: async (_org: string, kind: string, input: { ref: unknown }) => { fixture.alerts.push({ kind, ref: input.ref }); },
} }));

import { proofStillWaits } from '../src/lib/finance/pix-proof';
import { PixProofService } from '../src/services/PixProofService';
import { PixProofAlertService } from '../src/services/PixProofAlertService';
import { PaymentService } from '../src/services/PaymentService';
import { SchedulingService } from '../src/services/SchedulingService';
import { PlanReceivableService } from '../src/services/PlanReceivableService';
import { batchTotals, canSendToPlan, type PlanReceivableRow } from '../src/config/plan-receivables';
import { StatementSettlementLink } from '../src/components/financeiro/StatementSettlementLink';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = 'org';
const patient = id(1), otherPatient = id(2), charge = id(11), proof = id(21), appointment = id(31), batch = id(41);
const read = (path: string) => readFileSync(path, 'utf8');
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const proofRow = (patch: Row = {}): Row => ({
    organization_id: ORG, id: proof, charge_id: charge, patient_id: patient, received_at: '2027-01-05T15:00:00Z',
    is_pix_receipt: true, extracted_amount_cents: 7000, extracted_date: '2027-01-05', ...patch,
});
const chargeRow = (patch: Row = {}): Row => ({
    organization_id: ORG, id: charge, patient_id: patient, status: 'open', amount_cents: 7000, paid_at: null, ...patch,
});
const bankCredit = (patch: Row = {}): Row => ({
    organization_id: ORG, id: id(51), amount_cents: 7000, posted_on: '2027-01-06', matched_charge_id: null, ...patch,
});

beforeEach(() => {
    fixture.role = 'finance'; fixture.tables = {}; fixture.failing = ''; fixture.rpc = []; fixture.rpcError = null; fixture.alerts = [];
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);

describe('private payments are settled only by the bank statement', () => {
    it('has no code path that settles by hand, and the database refuses the old procedures', () => {
        const manual = /'(mark_appointment_paid|confirm_monthly_billing_paid|confirm_monthly_billing_pix_charge|link_pix_ofx_credit_to_paid_charge)'/;
        expect(sources('src').filter((file) => manual.test(read(file)))).toEqual([]);
        const sql = read('supabase/migrations/20270205000000_platform_receipt_conference.sql');
        // confirm_monthly_billing_pix_charge stays executable: the statement confirmation runs through it.
        for (const name of ['mark_appointment_paid', 'confirm_monthly_billing_paid']) {
            expect(sql).toContain(`REVOKE EXECUTE ON FUNCTION public.${name}(`);
        }
    });

    it('sends who may confirm to the reconciliation and shows nothing to the others', () => {
        expect(renderToStaticMarkup(<StatementSettlementLink />)).toContain('href="/financeiro/conciliacao"');
        fixture.role = 'manager';
        expect(renderToStaticMarkup(<StatementSettlementLink />)).toBe('');
    });
});

describe('a proof waits for the statement and never settles', () => {
    it('waits while the charge is open, until the patient pays', () => {
        const base = { receivedAt: '2027-01-05T15:00:00Z', isPixReceipt: true };
        expect(proofStillWaits({ ...base, chargeStatus: 'open' }, ['2027-01-06T12:00:00Z'])).toBe(true);
        expect(proofStillWaits({ ...base, chargeStatus: 'paid' }, [])).toBe(false);
        expect(proofStillWaits({ ...base, chargeStatus: null }, [])).toBe(true);
        expect(proofStillWaits({ ...base, chargeStatus: null }, ['2027-01-06T12:00:00Z'])).toBe(false);
        expect(proofStillWaits({ ...base, chargeStatus: 'open', isPixReceipt: false }, [])).toBe(false);
    });

    it('asks for what the image says, else for what the charge still misses, of one organization', async () => {
        vi.useFakeTimers().setSystemTime(new Date('2027-01-07T12:00:00Z'));
        fixture.tables = {
            monthly_pix_receipts: [proofRow({ extracted_amount_cents: null }), proofRow({ id: id(22), organization_id: 'other' })],
            monthly_billing_charges: [chargeRow()],
            monthly_billing_charge_partials: [{ organization_id: ORG, charge_id: charge, amount_cents: 2000 }],
        };
        expect(await PixProofService.awaiting(ORG)).toEqual([expect.objectContaining({ id: proof, patientId: patient, amountCents: 5000 })]);
        fixture.failing = 'monthly_pix_receipts';
        await expect(PixProofService.awaiting(ORG)).rejects.toThrow();
    });
});

describe('an imported statement that covers a proof without its credit', () => {
    const check = (start = '2027-01-01', end = '2027-01-10') => PixProofAlertService.check(ORG, start, end);
    beforeEach(() => {
        vi.useFakeTimers().setSystemTime(new Date('2027-01-12T12:00:00Z'));
        fixture.tables = { monthly_pix_receipts: [proofRow()], monthly_billing_charges: [chargeRow()], pix_bank_statement_credits: [] };
    });

    it('warns Finance, and only when the statement covers the whole day of the proof', async () => {
        expect(await check()).toBe(1);
        expect(fixture.alerts).toEqual([{ kind: 'pix_proof_not_found', ref: proof }]);
        fixture.alerts = [];
        expect(await check('2027-01-01', '2027-01-05')).toBe(0);
        expect(await check('2027-01-06', '2027-01-10')).toBe(0);
        expect(fixture.alerts).toEqual([]);
    });

    it('stays quiet when the value arrived, unless that credit paid someone else', async () => {
        fixture.tables.pix_bank_statement_credits = [bankCredit()];
        expect(await check()).toBe(0);
        fixture.tables.pix_bank_statement_credits = [bankCredit({ matched_charge_id: id(12) })];
        fixture.tables.monthly_billing_charges = [chargeRow(), chargeRow({ id: id(12), patient_id: otherPatient, status: 'paid' })];
        expect(await check()).toBe(1);
    });

    it('does not judge a proof whose value nobody knows', async () => {
        fixture.tables.monthly_pix_receipts = [proofRow({ charge_id: null, extracted_amount_cents: null })];
        expect(await check()).toBe(0);
    });
});

describe('a time held for an advance payment', () => {
    const release = () => {
        vi.spyOn(PaymentService, 'overdue').mockResolvedValue([{ id: appointment, organization_id: ORG, lead_id: patient }]);
        const cancel = vi.spyOn(SchedulingService, 'cancel').mockResolvedValue({ ok: false, message: 'x' } as Awaited<ReturnType<typeof SchedulingService.cancel>>);
        return SchedulingService.releaseUnpaid().then(() => cancel);
    };

    it('is kept while the patient has a proof waiting, or when the proofs cannot be read', async () => {
        fixture.tables = { monthly_pix_receipts: [proofRow({ charge_id: null, received_at: hoursAgo(2) })] };
        expect(await release()).not.toHaveBeenCalled();
        vi.restoreAllMocks();
        fixture.failing = 'monthly_pix_receipts';
        expect(await release()).not.toHaveBeenCalled();
    });

    it('is released when no proof arrived', async () => {
        expect(await release()).toHaveBeenCalledWith(ORG, appointment, 'Pagamento não confirmado', expect.anything());
    });
});

describe('health plan batch', () => {
    const session = (patch: Partial<PlanReceivableRow> = {}): PlanReceivableRow => ({
        appointmentId: appointment, patientId: patient, patientName: 'Paciente', date: '2027-01-05', serviceName: 'Consulta', planId: 'plan',
        planName: 'Plano', expectedCents: 9000, receivedCents: null, status: 'open', reason: null, settledOn: null, tokenMissing: false, batch: null, ...patch,
    });

    it('takes only priced sessions that were neither sent nor answered', () => {
        expect(canSendToPlan(session())).toBe(true);
        expect(canSendToPlan(session({ status: 'overdue' }))).toBe(true);
        expect(canSendToPlan(session({ expectedCents: null, status: 'unpriced' }))).toBe(false);
        expect(canSendToPlan(session({ status: 'paid' }))).toBe(false);
        expect(canSendToPlan(session({ batch: { id: batch, number: 1, sentOn: '2027-01-06', protocol: null } }))).toBe(false);
    });

    it('totals what was sent, paid and refused', () => {
        expect(batchTotals([
            { expectedCents: 9000, settlement: { status: 'paid', receivedCents: 8500 } },
            { expectedCents: 9000, settlement: { status: 'denied', receivedCents: null } },
            { expectedCents: 5000, settlement: null },
        ])).toEqual({ sessions: 3, pendingSessions: 1, sentCents: 23000, paidCents: 8500, deniedCents: 9000 });
    });

    it('refuses an unknown plan before the database and explains a session already sent', async () => {
        vi.spyOn(SchedulingService, 'settings').mockResolvedValue({ healthPlans: [{ id: 'plan', name: 'Plano' }], timeZone: 'America/Sao_Paulo' } as Awaited<ReturnType<typeof SchedulingService.settings>>);
        const input = { planId: 'plan', sentOn: '2027-01-06', protocol: ' P  1 ', appointmentIds: [appointment] };
        await expect(PlanReceivableService.createBatch(ORG, 'actor', { ...input, planId: 'ghost' })).rejects.toThrow('plano cadastrado');
        expect(fixture.rpc).toEqual([]);
        await PlanReceivableService.createBatch(ORG, 'actor', input);
        expect(fixture.rpc[0]).toMatchObject({ name: 'create_health_plan_batch', args: { p_plan_id: 'plan', p_protocol: 'P 1', p_appointments: [appointment] } });
        fixture.rpcError = { message: 'PLAN_BATCH_SESSION_ALREADY_SENT' };
        await expect(PlanReceivableService.createBatch(ORG, 'actor', input)).rejects.toThrow('já foi enviada');
    });

    it('exports the card number and token, never the plan password, and nothing of another organization', async () => {
        vi.spyOn(SchedulingService, 'settings').mockResolvedValue({ timeZone: 'America/Sao_Paulo' } as Awaited<ReturnType<typeof SchedulingService.settings>>);
        fixture.tables = {
            health_plan_batches: [{ organization_id: ORG, id: batch, number: 3, plan_id: 'plan', sent_on: '2027-01-06' }],
            health_plan_batch_items: [{ organization_id: ORG, batch_id: batch, appointment_id: appointment, expected_cents: 9000 }],
            appointments: [{ organization_id: ORG, id: appointment, lead_id: patient, service_name: 'Consulta', starts_at: '2027-01-05T15:00:00Z' }],
            appointment_plan_authorizations: [{ organization_id: ORG, appointment_id: appointment, token: 'TK9' }],
            patient_health_plans: [{ organization_id: ORG, lead_id: patient, plan_id: 'plan', card_number: 'CARD1', password_secret: 'SECRET' }],
            leads: [{ organization_id: ORG, id: patient, contact_name: '=Paciente', company: null }],
        };
        const file = await PlanReceivableService.batchCsv(ORG, batch);
        expect(file?.filename).toBe('malote-3-2027-01-06.csv');
        expect(file?.csv).toContain('"05/01/2027";"\'=Paciente";"CARD1";"Consulta";"90,00";"TK9"');
        expect(file?.csv).not.toContain('SECRET');
        expect(await PlanReceivableService.batchCsv('other', batch)).toBeNull();
        expect(read('src/services/PlanReceivableService.ts')).not.toMatch(/password_/);
        const route = read('src/app/api/financeiro/convenios/route.ts');
        expect(route).toContain("requirePermission('billing:confirm')");
        expect(route).toContain("'plan.batch_export'");
    });
});
