import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    authorize: vi.fn(), markPaid: vi.fn(), rebuild: vi.fn(), revalidate: vi.fn(),
}));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: mocks.authorize }));
vi.mock('@/lib/agenda-alert-trigger', () => ({ queueAgendaAlertCheck: vi.fn() }));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: {} }));
vi.mock('@/services/MonthlyBillingPreviewService', () => ({ MonthlyBillingPreviewService: { rebuildReplaced: mocks.rebuild } }));
vi.mock('@/services/WaitlistService', () => ({ WaitlistService: {} }));
vi.mock('@/services/PaymentService', () => ({ PaymentService: { markPaid: mocks.markPaid } }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
import { markAppointmentPaid } from '../src/app/(dashboard)/agenda/actions';

const id = '11111111-1111-1111-1111-111111111111';
describe('marking an appointment paid', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.authorize.mockResolvedValue({ organizationId: 'org', userId: 'user' });
        mocks.rebuild.mockResolvedValue({ rebuilt: 1, pending: 0 });
    });
    it('rebuilds after the database succeeds and reports the result', async () => {
        mocks.markPaid.mockResolvedValue('paid');
        expect(await markAppointmentPaid(id)).toEqual({ success: true, charges: { rebuilt: 1, pending: 0 } });
        expect(mocks.authorize).toHaveBeenCalledWith('billing:confirm');
        expect(mocks.rebuild).toHaveBeenCalledWith('org', expect.any(Number));
        expect(mocks.markPaid.mock.invocationCallOrder[0]).toBeLessThan(mocks.rebuild.mock.invocationCallOrder[0]);
    });
    it('does not rebuild when payment is refused', async () => {
        mocks.markPaid.mockResolvedValue('unavailable');
        expect(await markAppointmentPaid(id)).toMatchObject({ success: false });
        expect(mocks.rebuild).not.toHaveBeenCalled();
    });
    it('keeps working before the migration when no charge is replaced', async () => {
        mocks.markPaid.mockResolvedValue('paid');
        mocks.rebuild.mockResolvedValue({ rebuilt: 0, pending: 0 });
        expect(await markAppointmentPaid(id)).toEqual({ success: true });
    });
});
