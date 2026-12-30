import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    authorize: vi.fn(), confirm: vi.fn(), partial: vi.fn(), rebuild: vi.fn(), revalidate: vi.fn(),
}));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: mocks.authorize }));
vi.mock('@/lib/financial-audit', () => ({ financialAuditBlock: async () => null, recordFinancialAudit: async () => undefined }));
vi.mock('@/services/PixBankStatementService', () => ({
    PIX_OFX_MAX_FILE_BYTES: 1, PixBankStatementService: { confirmCredit: mocks.confirm, recordPartialOrRemainder: mocks.partial },
}));
vi.mock('@/services/PixProofAlertService', () => ({ PixProofAlertService: { check: vi.fn() } }));
vi.mock('@/services/MonthlyBillingPreviewService', () => ({ MonthlyBillingPreviewService: { rebuildReplaced: mocks.rebuild } }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
import { confirmMonthlyPixChargeFromOfx } from '../src/app/(dashboard)/financeiro/conciliacao/actions';

const id = '11111111-1111-1111-1111-111111111111';
describe('settling a charge from the statement', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.authorize.mockResolvedValue({ organizationId: 'org', userId: 'user' });
        mocks.rebuild.mockResolvedValue({ rebuilt: 1, pending: 0 });
    });
    it('rebuilds after the database succeeds and reports the result', async () => {
        mocks.confirm.mockResolvedValue({ ok: true });
        expect(await confirmMonthlyPixChargeFromOfx(id, id)).toEqual({ success: true, charges: { rebuilt: 1, pending: 0 } });
        expect(mocks.authorize).toHaveBeenCalledWith('billing:confirm');
        expect(mocks.rebuild).toHaveBeenCalledWith('org', expect.any(Number));
        expect(mocks.confirm.mock.invocationCallOrder[0]).toBeLessThan(mocks.rebuild.mock.invocationCallOrder[0]);
    });
    it('does not rebuild when the settlement is refused', async () => {
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'charge_not_open' });
        expect(await confirmMonthlyPixChargeFromOfx(id, id)).toMatchObject({ success: false });
        expect(mocks.rebuild).not.toHaveBeenCalled();
    });
    it('says nothing about charges when none was replaced', async () => {
        mocks.confirm.mockResolvedValue({ ok: true });
        mocks.rebuild.mockResolvedValue({ rebuilt: 0, pending: 0 });
        expect(await confirmMonthlyPixChargeFromOfx(id, id)).toEqual({ success: true });
    });
});
