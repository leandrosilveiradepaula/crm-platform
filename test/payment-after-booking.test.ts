import { describe, expect, it, vi } from 'vitest';
import { PaymentService } from '../src/services/PaymentService';
import { sanitizePaymentSettings } from '../src/config/payment';

const state = vi.hoisted(() => ({ status: null as string | null, filter: '', updates: 0 }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: () => ({
        select: () => ({ eq: () => ({ eq: () => ({ neq: () => ({ limit: async () => ({ data: [] }) }) }) }) }),
        update: () => ({ eq: () => ({ eq: () => ({ or: (filter: string) => ({ select: async () => {
            state.filter = filter;
            const allowed = state.status === null || state.status !== 'paid';
            if (allowed) { state.status = 'pending'; state.updates++; }
            return { data: allowed ? [{ id: 'appt' }] : [], error: null };
        } }) }) }) }),
    }),
}) }));

describe('after booking advance payment', () => {
    it('does not reset a payment already confirmed and gives instructions only on an update', async () => {
        vi.spyOn(PaymentService, 'settings').mockResolvedValue(sanitizePaymentSettings({ firstVisit: { mode: 'advance', instructions: 'Pix', holdHours: 24 } }));
        const appointment = { id: 'appt', start: '2027-01-05T12:00:00Z' };
        state.status = 'paid'; state.updates = 0;
        expect(await PaymentService.afterBooking('org', appointment, 'lead', 'UTC', Date.parse('2027-01-01T12:00:00Z'))).toBeNull();
        expect(state.filter).toBe('payment_status.is.null,payment_status.neq.paid');
        expect(state.status).toBe('paid');
        expect(state.updates).toBe(0);
        state.status = null;
        expect(await PaymentService.afterBooking('org', appointment, 'lead', 'UTC', Date.parse('2027-01-01T12:00:00Z'))).toContain('Pix');
        expect(state.status).toBe('pending');
        expect(state.updates).toBe(1);
        vi.restoreAllMocks();
    });
});
