import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
    rpcResult: {} as Record<string, { data: unknown; error: { message: string } | null }>,
    eq: [] as { table: string; column: string; value: unknown }[],
}));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
        fixture.rpcCalls.push({ name, args });
        return fixture.rpcResult[name] ?? { data: null, error: null };
    },
    from: (table: string) => {
        const query = {
            select: () => query, order: () => query, in: () => query, limit: () => query,
            eq: (column: string, value: unknown) => { fixture.eq.push({ table, column, value }); return query; },
            maybeSingle: async () => ({ data: (fixture.tables[table] ?? [])[0] ?? null, error: null }),
            then: (done: (value: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: fixture.tables[table] ?? [], error: null }).then(done),
        };
        return query;
    },
}) }));

import { parsePackageSale } from '../src/config/patient-packages';
import { PatientPackageService } from '../src/services/PatientPackageService';

const ORG = 'org-a';
const USER = '00000000-0000-4000-8000-0000000000u1';
const PATIENT = '00000000-0000-4000-8000-0000000000a1';
const SALE = '00000000-0000-4000-8000-0000000000b1';
const CREDIT = '00000000-0000-4000-8000-0000000000c1';
const RECIPIENT = { key: 'clinica@example.test', name: 'Clinica Teste', city: 'Sao Paulo' };
const row = (over: Record<string, unknown> = {}) => ({
    id: SALE, patient_id: PATIENT, label: 'Pacote de 10 sessões', amount_cents: 90_000, status: 'open', pix_txid: 'TX1',
    pix_payload: 'PIXPAYLOAD'.repeat(6), created_at: '2027-02-10T15:00:00Z', paid_at: null, canceled_at: null, ...over,
});

beforeEach(() => {
    fixture.tables = {}; fixture.rpcCalls = []; fixture.rpcResult = {}; fixture.eq = [];
    fixture.tables.leads = [{ id: PATIENT, contact_name: 'Pessoa Teste', company: null }];
    fixture.tables.app_settings = [{ value: { monthlyBilling: { pixRecipient: RECIPIENT } } }];
});

describe('package name and amount', () => {
    it('accepts a name and an amount in reais', () => {
        expect(parsePackageSale({ label: '  Pacote   de 10 sessões ', amount: '900,00' })).toEqual({ ok: true, value: { label: 'Pacote de 10 sessões', amountCents: 90_000 } });
    });
    it('refuses an empty or long name and an amount out of range', () => {
        for (const input of [{ label: '', amount: '10,00' }, { label: 'x'.repeat(81), amount: '10,00' }, { label: 'ok', amount: '0,50' }, { label: 'ok', amount: 'abc' }, { label: 'ok', amount: 900 }, { label: 'ok', amount: '1000000,00' }]) {
            expect(parsePackageSale(input).ok).toBe(false);
        }
    });
});

describe('selling a package', () => {
    it('stores the sale with its own Pix for the typed amount and the acting user, and returns it with a QR', async () => {
        fixture.rpcResult.create_patient_package_sale = { data: SALE, error: null };
        fixture.tables.patient_package_sales = [row()];
        const sale = await PatientPackageService.create(ORG, USER, PATIENT, { label: 'Pacote de 10 sessões', amount: '900,00' });
        const call = fixture.rpcCalls.find((item) => item.name === 'create_patient_package_sale')!;
        expect(call.args).toMatchObject({ p_org: ORG, p_patient: PATIENT, p_label: 'Pacote de 10 sessões', p_amount: 90_000, p_actor: USER });
        expect(String(call.args.p_txid)).toMatch(/^[A-Za-z0-9]{25}$/);
        expect(String(call.args.p_payload)).toContain('BR.GOV.BCB.PIX');
        expect(String(call.args.p_payload)).toContain('900.00');
        expect(sale).toMatchObject({ id: SALE, patientName: 'Pessoa Teste', status: 'open', amountCents: 90_000 });
        expect(sale.qrCodeDataUrl).toMatch(/^data:image\/png/);
    });

    it('does not sell without the Pix details of the clinic, and never calls the database', async () => {
        fixture.tables.app_settings = [{ value: {} }];
        await expect(PatientPackageService.create(ORG, USER, PATIENT, { label: 'Pacote', amount: '100,00' })).rejects.toThrow(/chave Pix/);
        expect(fixture.rpcCalls).toEqual([]);
    });

    it('refuses a bad patient or amount before touching the database', async () => {
        await expect(PatientPackageService.create(ORG, USER, 'x', { label: 'Pacote', amount: '100,00' })).rejects.toThrow('Paciente não encontrado.');
        await expect(PatientPackageService.create(ORG, USER, PATIENT, { label: 'Pacote', amount: '0' })).rejects.toThrow(/valor do pacote/);
        expect(fixture.rpcCalls).toEqual([]);
    });

    it('turns the database refusals into clear messages', async () => {
        for (const [code, text] of [['BILLING_ACTOR_NOT_ALLOWED', /Seu perfil/], ['PACKAGE_SALE_TOO_MANY_OPEN', /5 pacotes/], ['PACKAGE_SALE_PATIENT_NOT_FOUND', /Paciente não encontrado/]] as const) {
            fixture.rpcResult.create_patient_package_sale = { data: null, error: { message: code } };
            await expect(PatientPackageService.create(ORG, USER, PATIENT, { label: 'Pacote', amount: '100,00' })).rejects.toThrow(text);
        }
    });
});

describe('the sales of a patient and the follow-up list', () => {
    it('shows the Pix only while the sale waits for payment and filters by organization and patient', async () => {
        fixture.tables.patient_package_sales = [row(), row({ id: '00000000-0000-4000-8000-0000000000b2', status: 'paid', paid_at: '2027-02-11T12:00:00Z', bank_credit_id: CREDIT })];
        const sales = await PatientPackageService.forPatient(ORG, PATIENT);
        expect(sales.map((sale) => [sale.status, sale.pixPayload !== null])).toEqual([['open', true], ['paid', false]]);
        expect(fixture.eq).toContainEqual({ table: 'patient_package_sales', column: 'organization_id', value: ORG });
        expect(fixture.eq).toContainEqual({ table: 'patient_package_sales', column: 'patient_id', value: PATIENT });
    });

    it('rejects a malformed row instead of showing it', async () => {
        fixture.tables.patient_package_sales = [row({ status: 'weird' })];
        await expect(PatientPackageService.forPatient(ORG, PATIENT)).rejects.toThrow('PACKAGE_SALES_INVALID');
    });

    it('offers only free statement credits of the same amount that arrived on or after the sale', async () => {
        fixture.tables.patient_package_sales = [row()];
        const credit = (id: string, amount: number, postedOn: string, block: string | null, reasons: string[] = []) => ({
            credit_id: id, amount_cents: amount, posted_on: postedOn, bank_reference: 'PIX RECEBIDO', block_reason: block, review_reasons: reasons,
        });
        fixture.rpcResult.list_pix_ofx_credits = { error: null, data: [
            credit('00000000-0000-4000-8000-0000000000c1', 90_000, '2027-02-10', null),
            credit('00000000-0000-4000-8000-0000000000c2', 90_000, '2027-02-11', null, ['possible_manual_payment']),
            credit('00000000-0000-4000-8000-0000000000c3', 90_000, '2027-02-11', 'matched'),
            credit('00000000-0000-4000-8000-0000000000c4', 85_000, '2027-02-11', null),
            credit('00000000-0000-4000-8000-0000000000c5', 90_000, '2027-02-01', null),
        ] };
        const report = await PatientPackageService.report(ORG, Date.parse('2027-02-12T12:00:00Z'));
        expect(report.open).toHaveLength(1);
        expect(report.open[0].candidates.map((item) => [item.creditId.slice(-2), item.reviewReasons])).toEqual([['c1', []], ['c2', ['possible_manual_payment']]]);
        expect(report.open[0].qrCodeDataUrl).toBeNull();
        expect(report.pixRecipientReady).toBe(true);
        expect(fixture.rpcCalls.find((item) => item.name === 'list_pix_ofx_credits')!.args.p_organization_id).toBe(ORG);
    });
});

describe('confirming and cancelling', () => {
    it('confirms through the package function with the credit, the sale and only the known review reasons', async () => {
        fixture.rpcResult.confirm_patient_package_sale_from_ofx = { data: true, error: null };
        await expect(PatientPackageService.confirm(ORG, USER, SALE, CREDIT, ['possible_manual_payment', 'invented'])).resolves.toEqual({ ok: true });
        expect(fixture.rpcCalls[0]).toEqual({ name: 'confirm_patient_package_sale_from_ofx', args: {
            p_organization_id: ORG, p_sale_id: SALE, p_credit_id: CREDIT, p_confirmed_by: USER, p_acknowledged_reasons: ['possible_manual_payment'],
        } });
    });

    it('maps the refusals of the database', async () => {
        const cases: Array<[string, string]> = [
            ['PIX_OFX_CREDIT_BLOCKED:matched', 'matched'], ['PIX_OFX_AMOUNT_MISMATCH', 'amount_mismatch'], ['PACKAGE_SALE_NOT_OPEN', 'sale_not_open'],
            ['PIX_OFX_REVIEW_REQUIRED', 'review_required'], ['PIX_OFX_CREDIT_BEFORE_CHARGE', 'before_charge'], ['boom', 'unavailable'],
        ];
        for (const [message, reason] of cases) {
            fixture.rpcResult.confirm_patient_package_sale_from_ofx = { data: null, error: { message } };
            await expect(PatientPackageService.confirm(ORG, USER, SALE, CREDIT)).resolves.toEqual({ ok: false, reason });
        }
    });

    it('does not call the database for a malformed id', async () => {
        await expect(PatientPackageService.confirm(ORG, USER, 'x', CREDIT)).resolves.toEqual({ ok: false, reason: 'not_found' });
        await expect(PatientPackageService.cancel(ORG, USER, 'x')).resolves.toBe(false);
        expect(fixture.rpcCalls).toEqual([]);
    });

    it('cancels only what the database says was waiting', async () => {
        fixture.rpcResult.cancel_patient_package_sale = { data: true, error: null };
        await expect(PatientPackageService.cancel(ORG, USER, SALE)).resolves.toBe(true);
        fixture.rpcResult.cancel_patient_package_sale = { data: false, error: null };
        await expect(PatientPackageService.cancel(ORG, USER, SALE)).resolves.toBe(false);
        fixture.rpcResult.cancel_patient_package_sale = { data: null, error: { message: 'BILLING_ACTOR_NOT_ALLOWED' } };
        await expect(PatientPackageService.cancel(ORG, USER, SALE)).rejects.toThrow(/Seu perfil/);
    });
});
