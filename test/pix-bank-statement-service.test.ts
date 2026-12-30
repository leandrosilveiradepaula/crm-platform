import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    rpc: vi.fn(),
    from: vi.fn(),
    requirePermission: vi.fn(),
    revalidatePath: vi.fn(),
    checkProofs: vi.fn(),
    rebuild: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: mocks.requirePermission }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/services/PixProofAlertService', () => ({ PixProofAlertService: { check: mocks.checkProofs } }));
vi.mock('@/services/MonthlyBillingPreviewService', () => ({ MonthlyBillingPreviewService: { rebuildReplaced: mocks.rebuild } }));

import {
    confirmMonthlyPixChargeFromOfx, createPixBankAccount, importPixBankStatement, recordPartialPixFromOfx, setPixBankAccountActive,
    unlinkPixOfxCredit,
} from '../src/app/(dashboard)/financeiro/conciliacao/actions';
import { PixBankStatementService } from '../src/services/PixBankStatementService';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const CHARGE = '44444444-4444-4444-8444-444444444444';
const CREDIT = '55555555-5555-4555-8555-555555555555';

const OFX = [
    'OFXHEADER:100', 'ENCODING:USASCII', 'CHARSET:1252', '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>', '<CURDEF>BRL',
    '<BANKTRANLIST>', '<DTSTART>20270101', '<DTEND>20270131',
    '<STMTTRN>', '<TRNTYPE>CREDIT', '<DTPOSTED>20270105', '<TRNAMT>200.00', '<FITID>f1', '<MEMO>Pix João', '</STMTTRN>',
    '<STMTTRN>', '<TRNTYPE>CREDIT', '<DTPOSTED>20270106', '<TRNAMT>50.00', '<MEMO>Pix sem id', '</STMTTRN>',
    '<STMTTRN>', '<TRNTYPE>DEBIT', '<DTPOSTED>20270106', '<TRNAMT>-10.00', '<FITID>d1', '<MEMO>Tarifa', '</STMTTRN>',
    '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
].join('\n');
/** Latin-1 bytes, as Brazilian banks export: "João" is not valid UTF-8 here. */
const bytes = new Uint8Array(Buffer.from(OFX, 'latin1'));

function upload(content: Uint8Array | string = bytes, name = 'C:\\extratos\\janeiro.ofx', accountId: string = ACCOUNT) {
    const form = new FormData();
    form.set('accountId', accountId);
    form.set('statement', new File([content as BlobPart], name));
    form.set('organization_id', 'another-organization');
    form.set('imported_by', 'another-user');
    return form;
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePermission.mockResolvedValue({ organizationId: ORG, userId: USER });
    mocks.rpc.mockResolvedValue({ data: { duplicate: false, creditCount: 2, newCreditCount: 1 }, error: null });
    mocks.checkProofs.mockResolvedValue(0);
    mocks.rebuild.mockResolvedValue({ rebuilt: 0, pending: 0 });
});

describe('OFX server actions', () => {
    it('requires billing:confirm before doing anything', async () => {
        mocks.requirePermission.mockRejectedValue(new Error('Forbidden'));

        await expect(importPixBankStatement(upload())).rejects.toThrow('Forbidden');
        await expect(createPixBankAccount(new FormData())).rejects.toThrow('Forbidden');
        await expect(setPixBankAccountActive(ACCOUNT, false)).rejects.toThrow('Forbidden');
        await expect(confirmMonthlyPixChargeFromOfx(CHARGE, CREDIT)).rejects.toThrow('Forbidden');
        await expect(unlinkPixOfxCredit(CREDIT, 'Motivo')).rejects.toThrow('Forbidden');
        expect(mocks.requirePermission.mock.calls.every(([permission]) => permission === 'billing:confirm')).toBe(true);
        expect(mocks.rpc).not.toHaveBeenCalled();
        expect(mocks.from).not.toHaveBeenCalled();
    });

    it('sends only server-read fields and positive credits, never the file', async () => {
        const result = await importPixBankStatement(upload());

        expect(result).toEqual({ success: true, message: expect.stringContaining('1 crédito(s) novo(s) de 2') });
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
        expect(mocks.rpc).toHaveBeenCalledWith('import_pix_bank_statement', {
            p_organization_id: ORG,
            p_bank_account_id: ACCOUNT,
            p_imported_by: USER,
            p_filename: 'janeiro.ofx',
            p_sha256: createHash('sha256').update(bytes).digest('hex'),
            p_file_size: bytes.byteLength,
            p_statement_start_on: '2027-01-01',
            p_statement_end_on: '2027-01-31',
            p_ignored_count: 1,
            p_invalid_count: 0,
            p_reused_fitid_count: 0,
            p_credits: [
                { amountCents: 20000, postedOn: '2027-01-05', transactionType: 'CREDIT', reference: 'Pix João f1', fitId: 'f1' },
                { amountCents: 5000, postedOn: '2027-01-06', transactionType: 'CREDIT', reference: 'Pix sem id', fitId: null },
            ],
        });
        // Only the audit log is written next to the import; no statement table is read or written directly.
        expect(mocks.from.mock.calls.every(([table]) => table === 'audit_logs')).toBe(true);
    });

    it('checks the proofs of the statement days and tells how many have no credit', async () => {
        mocks.checkProofs.mockResolvedValue(2);

        const result = await importPixBankStatement(upload());

        expect(mocks.checkProofs).toHaveBeenCalledWith(ORG, '2027-01-01', '2027-01-31');
        expect(result.message).toContain('2 comprovante(s) deste período sem crédito no extrato');
    });

    it('warns when the bank repeated a FITID and reads those entries without it', async () => {
        const result = await importPixBankStatement(upload(OFX.replace('<FITID>d1', '<FITID>f1')
            .replace('<TRNTYPE>DEBIT', '<TRNTYPE>CREDIT').replace('<TRNAMT>-10.00', '<TRNAMT>10.00')));

        expect(result.message).toContain('2 crédito(s) repetiam o identificador');
        const sent = mocks.rpc.mock.calls[0][1];
        expect(sent.p_reused_fitid_count).toBe(2);
        expect(sent.p_credits.map((credit: { fitId: string | null }) => credit.fitId)).toEqual([null, null, null]);
    });

    it.each([
        ['another extension', upload(bytes, 'extrato.pdf'), 'extensão'],
        ['more than 2 MB', upload(new Uint8Array(2 * 1024 * 1024 + 1)), '2 MB'],
        ['an empty file', upload(new Uint8Array()), '2 MB'],
        ['content that is not OFX', upload('hello'), 'extrato OFX válido'],
        ['another currency', upload(OFX.replace('<CURDEF>BRL', '<CURDEF>USD')), 'reais'],
        ['two statements', upload(OFX.replace('<STMTRS>', '<STMTRS><STMTRS>')), 'mais de um extrato'],
        ['an invalid account id', upload(bytes, 'a.ofx', 'x'), 'conta não está ativa'],
    ])('refuses %s without touching the database', async (_label, form, expected) => {
        const result = await importPixBankStatement(form);

        expect(result.success).toBe(false);
        expect(result.message).toContain(expected);
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('refuses more than 500 transactions', async () => {
        const entry = '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20270105<TRNAMT>1.00</STMTTRN>';
        const result = await importPixBankStatement(upload(`<OFX><CURDEF>BRL<BANKTRANLIST>${entry.repeat(501)}</BANKTRANLIST></OFX>`));

        expect(result.message).toContain('500');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it.each([
        [{ code: 'PGRST202', message: 'Could not find the function' }, 'ainda não foi aplicada'],
        [{ code: 'P0001', message: 'PIX_OFX_FILE_IN_OTHER_ACCOUNT' }, 'outra conta'],
        [{ code: 'XX000', message: 'internal detail' }, 'Nenhum lançamento foi gravado'],
    ])('turns a database error into a safe message (%o)', async (error, expected) => {
        mocks.rpc.mockResolvedValue({ data: null, error });

        const result = await importPixBankStatement(upload());

        expect(result.success).toBe(false);
        expect(result.message).toContain(expected);
        expect(result.message).not.toContain('internal detail');
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it('stores a new account with the session tenant and user only', async () => {
        const insert = vi.fn().mockResolvedValue({ error: null });
        mocks.from.mockReturnValue({ insert });
        const form = new FormData();
        form.set('institution', '  Banco QA ');
        form.set('accountLabel', 'Recebimentos');
        form.set('organization_id', 'another-organization');
        form.set('is_active', 'false');

        await expect(createPixBankAccount(form)).resolves.toMatchObject({ success: true });
        expect(insert).toHaveBeenCalledWith({
            organization_id: ORG, institution: 'Banco QA', account_label: 'Recebimentos', created_by: USER, updated_by: USER,
        });
    });

    it('confirms with the session tenant and user and revalidates the financial pages', async () => {
        mocks.rpc.mockResolvedValue({ data: true, error: null });

        await expect(confirmMonthlyPixChargeFromOfx(CHARGE, CREDIT)).resolves.toEqual({ success: true });
        expect(mocks.rpc).toHaveBeenCalledWith('confirm_monthly_billing_pix_charge_from_ofx', {
            p_organization_id: ORG, p_charge_id: CHARGE, p_credit_id: CREDIT, p_confirmed_by: USER,
            p_acknowledged_reasons: [],
        });
        expect(mocks.revalidatePath.mock.calls.map(([path]) => path))
            .toEqual(['/financeiro/saldos', '/financeiro/conciliacao', '/financeiro/revisao', '/agenda']);
    });

    it('records a partial payment first and settles with the remainder only when the credit is not partial', async () => {
        mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
        await expect(recordPartialPixFromOfx(CHARGE, CREDIT)).resolves.toEqual({ success: true });
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
        expect(mocks.rpc).toHaveBeenCalledWith('record_partial_pix_from_ofx', {
            p_organization_id: ORG, p_charge_id: CHARGE, p_credit_id: CREDIT, p_confirmed_by: USER, p_acknowledged_reasons: [],
        });

        mocks.rpc.mockReset();
        mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'PIX_OFX_NOT_PARTIAL' } })
            .mockResolvedValueOnce({ data: true, error: null });
        await expect(recordPartialPixFromOfx(CHARGE, CREDIT)).resolves.toEqual({ success: true });
        expect(mocks.rpc.mock.calls.map(([name]) => name))
            .toEqual(['record_partial_pix_from_ofx', 'confirm_monthly_billing_pix_charge_from_ofx']);

        mocks.rpc.mockReset();
        mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'PIX_OFX_CREDIT_BLOCKED:matched' } });
        await expect(recordPartialPixFromOfx(CHARGE, CREDIT)).resolves.toMatchObject({ success: false });
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });

    it('unlinks a credit with its reason and revalidates the financial pages', async () => {
        mocks.rpc.mockResolvedValue({ data: true, error: null });

        await expect(unlinkPixOfxCredit(CREDIT, '  Era de outro paciente ')).resolves.toEqual({ success: true });
        expect(mocks.rpc).toHaveBeenCalledWith('unlink_pix_ofx_credit', {
            p_organization_id: ORG, p_credit_id: CREDIT, p_actor: USER, p_reason: 'Era de outro paciente',
        });
        expect(mocks.revalidatePath.mock.calls.map(([path]) => path))
            .toEqual(['/financeiro/saldos', '/financeiro/conciliacao', '/financeiro/revisao', '/agenda']);
    });

    it('does not unlink without a reason or with a malformed credit', async () => {
        await expect(unlinkPixOfxCredit(CREDIT, '  a ')).resolves.toMatchObject({ success: false, error: expect.stringContaining('motivo') });
        await expect(unlinkPixOfxCredit('x', 'Motivo')).resolves.toMatchObject({ success: false });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it.each([
        ['PIX_OFX_UNLINK_FINAL_FIRST', 'Desfaça primeiro'],
        ['PIX_OFX_UNLINK_NOT_ALLOWED', 'Revisão financeira'],
        ['PIX_OFX_UNLINK_NOT_LINKED', 'não está vinculado'],
        ['anything else', 'Não foi possível desfazer'],
    ])('explains why the link stays (%s)', async (message, expected) => {
        mocks.rpc.mockResolvedValue({ data: null, error: { message } });

        await expect(unlinkPixOfxCredit(CREDIT, 'Motivo')).resolves.toEqual({ success: false, error: expect.stringContaining(expected) });
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it.each([
        ['PIX_OFX_CREDIT_BLOCKED:matched', 'já foi usado'],
        ['PIX_OFX_CREDIT_BLOCKED:day_amount_limit', 'dia inteiro'],
        ['PIX_OFX_AMOUNT_MISMATCH', 'saldo restante'],
        ['MONTHLY_BILLING_PIX_NOT_OPEN', 'em aberto'],
        ['PIX_OFX_REVIEW_REQUIRED', 'precisa da sua conferência'],
        ['PIX_OFX_CREDIT_BEFORE_CHARGE', 'até 30 dias antes'],
        ['anything else', 'Não foi possível registrar'],
    ])('explains the rejection %s', async (message, expected) => {
        mocks.rpc.mockResolvedValue({ data: null, error: { message } });

        const result = await confirmMonthlyPixChargeFromOfx(CHARGE, CREDIT);

        expect(result).toEqual({ success: false, error: expect.stringContaining(expected) });
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it('does not call the database with malformed identifiers', async () => {
        await expect(confirmMonthlyPixChargeFromOfx({ id: CHARGE }, CREDIT)).resolves.toMatchObject({ success: false });
        await expect(setPixBankAccountActive(ACCOUNT, 'yes')).resolves.toMatchObject({ success: false });
        expect(mocks.rpc).not.toHaveBeenCalled();
        expect(mocks.from).not.toHaveBeenCalled();
    });
});

describe('OFX snapshot', () => {
    const query = (data: unknown, error: unknown = null) => {
        const builder = {
            select: () => builder, eq: vi.fn(() => builder), order: () => builder,
            limit: () => Promise.resolve({ data, error }),
        };
        return builder;
    };

    it('reads only the session organization and widens the credit window around the filter', async () => {
        const accounts = query([{ id: ACCOUNT, institution: 'Banco QA', account_label: 'Pix', is_active: true }]);
        const imports = query([]);
        mocks.from.mockImplementation((table: string) => table === 'pix_bank_accounts' ? accounts : imports);
        mocks.rpc.mockResolvedValue({ error: null, data: [{
            credit_id: CREDIT, account_id: ACCOUNT, amount_cents: '20000', posted_on: '2027-01-05',
            transaction_type: 'CREDIT', bank_reference: 'Pix', has_fitid: true, matched_charge_id: null,
            confirmed_at: null, match_kind: null, block_reason: 'day_amount_limit',
            review_reasons: ['possible_manual_payment'],
        }] });

        const snapshot = await PixBankStatementService.snapshot(ORG, '2027-01-01', '2027-01-31');

        expect(accounts.eq).toHaveBeenCalledWith('organization_id', ORG);
        expect(imports.eq).toHaveBeenCalledWith('organization_id', ORG);
        expect(mocks.rpc).toHaveBeenCalledWith('list_pix_ofx_credits', {
            p_organization_id: ORG, p_from: '2026-12-01', p_to: '2027-03-03', p_limit: 901,
        });
        expect(snapshot.credits[0]).toMatchObject({
            amountCents: 20000, blockReason: 'day_amount_limit', reviewReasons: ['possible_manual_payment'],
        });
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
        expect(snapshot.creditsTruncated).toBe(false);
    });

    it('reports a missing migration instead of failing with a database error', async () => {
        mocks.from.mockImplementation(() => query(null, { code: 'PGRST205', message: 'missing table' }));
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });

        await expect(PixBankStatementService.snapshot(ORG, '2027-01-01', '2027-01-31'))
            .rejects.toThrow('PIX_OFX_MIGRATION_REQUIRED');
    });
});
