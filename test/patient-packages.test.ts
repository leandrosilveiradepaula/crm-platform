import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
    rpcResult: {} as Record<string, { data: unknown; error: { message: string } | null }>,
    eq: [] as { table: string; column: string; value: unknown }[],
    upserts: [] as { table: string; value: Record<string, unknown> }[],
    sent: [] as { patientId: string; text: string; metadata: Record<string, unknown> }[],
    sendResult: { ok: true, mode: 'text' } as Record<string, unknown>,
}));

vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {
    sendBillingMessage: async (_org: string, patientId: string, compose: (contact: { name: string; patientName: string; forGuardian: boolean }) => { text: string },
        sender: { metadata: Record<string, unknown> }) => {
        const message = compose({ name: 'Maria Responsável', patientName: 'Pessoa Teste', forGuardian: true });
        fixture.sent.push({ patientId, text: message.text, metadata: sender.metadata });
        return fixture.sendResult;
    },
} }));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
        fixture.rpcCalls.push({ name, args });
        return fixture.rpcResult[name] ?? { data: null, error: null };
    },
    from: (table: string) => {
        const query = {
            select: () => query, order: () => query, in: () => query, limit: () => query, contains: () => query, gte: () => query,
            upsert: async (value: Record<string, unknown>) => { fixture.upserts.push({ table, value }); return { error: null }; },
            eq: (column: string, value: unknown) => { fixture.eq.push({ table, column, value }); return query; },
            maybeSingle: async () => ({ data: (fixture.tables[table] ?? [])[0] ?? null, error: null }),
            then: (done: (value: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: fixture.tables[table] ?? [], error: null }).then(done),
        };
        return query;
    },
}) }));

import { packagePixText, parsePackageCatalog, parsePackageSale, sanitizePackageCatalog } from '../src/config/patient-packages';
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
    fixture.tables = {}; fixture.rpcCalls = []; fixture.rpcResult = {}; fixture.eq = []; fixture.upserts = []; fixture.sent = []; fixture.sendResult = { ok: true, mode: 'text' };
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

describe('package catalog', () => {
    it('reads the typed list with names and amounts in reais and keeps the order', () => {
        expect(parsePackageCatalog([{ label: ' Pacote  de 5 sessões ', amount: '450,00' }, { label: 'Pacote de 10 sessões', amount: '900,00' }]))
            .toEqual({ ok: true, items: [{ label: 'Pacote de 5 sessões', amountCents: 45_000 }, { label: 'Pacote de 10 sessões', amountCents: 90_000 }] });
        expect(parsePackageCatalog([])).toEqual({ ok: true, items: [] });
    });

    it('refuses a repeated name, a bad line, a list that is too long and anything that is not a list', () => {
        expect(parsePackageCatalog([{ label: 'Pacote', amount: '10,00' }, { label: 'PACOTE', amount: '20,00' }])).toMatchObject({ ok: false, error: expect.stringContaining('dois pacotes') });
        expect(parsePackageCatalog([{ label: '', amount: '10,00' }]).ok).toBe(false);
        expect(parsePackageCatalog([{ label: 'Pacote', amount: '0,10' }]).ok).toBe(false);
        expect(parsePackageCatalog(Array.from({ length: 21 }, (_, index) => ({ label: `Pacote ${index}`, amount: '10,00' }))).ok).toBe(false);
        expect(parsePackageCatalog('x').ok).toBe(false);
        expect(parsePackageCatalog([null]).ok).toBe(false);
    });

    it('drops what is stored malformed, repeated or out of range instead of showing it', () => {
        expect(sanitizePackageCatalog({ items: [
            { label: 'Pacote A', amountCents: 10_000 }, { label: 'pacote a', amountCents: 20_000 }, { label: 'Sem valor', amountCents: 'x' },
            { label: 'Barato', amountCents: 5 }, { label: '', amountCents: 10_000 }, null, { label: 'Pacote B', amountCents: 20_000.5 }, { label: 'Pacote C', amountCents: 30_000 },
        ] })).toEqual([{ label: 'Pacote A', amountCents: 10_000 }, { label: 'Pacote C', amountCents: 30_000 }]);
        expect(sanitizePackageCatalog(null)).toEqual([]);
        expect(sanitizePackageCatalog({ items: 'x' })).toEqual([]);
    });

    it('saves the whole list for the organization only, and refuses a bad list without writing', async () => {
        await expect(PatientPackageService.saveCatalog(ORG, [{ label: 'Pacote', amount: '100,00' }])).resolves.toEqual([{ label: 'Pacote', amountCents: 10_000 }]);
        expect(fixture.upserts).toHaveLength(1);
        expect(fixture.upserts[0]).toMatchObject({ table: 'app_settings', value: { organization_id: ORG, key: 'package_catalog', value: { items: [{ label: 'Pacote', amountCents: 10_000 }] } } });
        await expect(PatientPackageService.saveCatalog(ORG, [{ label: 'Pacote', amount: 'abc' }])).rejects.toThrow(/valor do pacote/);
        expect(fixture.upserts).toHaveLength(1);
    });

    it('is read with the organization filter and comes with the follow-up report', async () => {
        fixture.tables.app_settings = [{ value: { items: [{ label: 'Pacote A', amountCents: 10_000 }] } }];
        await expect(PatientPackageService.catalog(ORG)).resolves.toEqual([{ label: 'Pacote A', amountCents: 10_000 }]);
        expect(fixture.eq).toContainEqual({ table: 'app_settings', column: 'key', value: 'package_catalog' });
        expect(fixture.eq).toContainEqual({ table: 'app_settings', column: 'organization_id', value: ORG });
        expect((await PatientPackageService.report(ORG)).catalog).toEqual([{ label: 'Pacote A', amountCents: 10_000 }]);
    });
});

describe('sending the Pix of a package by WhatsApp', () => {
    it('has the name, the amount, the copy-and-paste Pix and says the proof does not confirm payment', () => {
        const text = packagePixText({ label: 'Pacote de 10 sessões', amountCents: 90_000, pixPayload: 'PIXCODE' }, { name: 'Maria Responsável', patientName: 'Pessoa Teste', forGuardian: true });
        expect(text).toContain('Olá, Maria!');
        expect(text).toContain('pacote "Pacote de 10 sessões" de Pessoa');
        expect(text).toMatch(/R\$\s?900,00/);
        expect(text).toContain('PIXCODE');
        expect(text).toContain('só vale depois que o Financeiro conferir');
        expect(packagePixText({ label: 'P', amountCents: 100, pixPayload: 'X' }, { name: 'Ana', patientName: 'Ana', forGuardian: false })).not.toContain(' de Ana');
    });

    it('sends only a sale that waits for payment, to the patient of the sale, recording which sale it was', async () => {
        fixture.tables.patient_package_sales = [row()];
        await expect(PatientPackageService.sendPix(ORG, USER, SALE)).resolves.toEqual({ ok: true, mode: 'crm' });
        expect(fixture.sent).toHaveLength(1);
        expect(fixture.sent[0]).toMatchObject({ patientId: PATIENT, metadata: { automation: 'package_pix', package_sale_id: SALE } });
        expect(fixture.sent[0].text).toContain('PIXPAYLOAD');
    });

    it('does not send a paid or cancelled sale, a malformed id or one that does not exist', async () => {
        fixture.tables.patient_package_sales = [row({ status: 'paid', paid_at: '2027-02-11T12:00:00Z' })];
        await expect(PatientPackageService.sendPix(ORG, USER, SALE)).resolves.toMatchObject({ ok: false, message: expect.stringContaining('não está mais aguardando') });
        await expect(PatientPackageService.sendPix(ORG, USER, 'x')).resolves.toMatchObject({ ok: false });
        fixture.tables.patient_package_sales = [];
        await expect(PatientPackageService.sendPix(ORG, USER, SALE)).resolves.toMatchObject({ ok: false, message: 'Pacote não encontrado.' });
        expect(fixture.sent).toEqual([]);
    });

    it('does not send again while a message for the same sale went out in the last 24 hours', async () => {
        fixture.tables.patient_package_sales = [row()];
        fixture.tables.omnichannel_messages = [{ id: 'm1' }];
        await expect(PatientPackageService.sendPix(ORG, USER, SALE)).resolves.toMatchObject({ ok: false, message: expect.stringContaining('últimas 24 horas') });
        expect(fixture.sent).toEqual([]);
    });

    it('turns a refusal into a clear message and offers the reviewed link when there is a number to open', async () => {
        fixture.tables.patient_package_sales = [row()];
        fixture.sendResult = { ok: false, code: 'consent_missing_or_revoked', attempted: false };
        await expect(PatientPackageService.sendPix(ORG, USER, SALE)).resolves.toEqual({ ok: false, message: expect.stringContaining('autorização') });
        fixture.sendResult = { ok: false, code: 'whatsapp_not_connected', attempted: false, manual: { phone: '5511988887777', text: 'Olá & pix' } };
        const manual = await PatientPackageService.sendPix(ORG, USER, SALE);
        expect(manual).toMatchObject({ ok: true, mode: 'manual', url: 'https://wa.me/5511988887777?text=Ol%C3%A1%20%26%20pix' });
    });
});
