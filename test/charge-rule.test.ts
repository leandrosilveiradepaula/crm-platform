import { describe, expect, it, vi } from 'vitest';
import { changeChargeDue, appointmentChargeable } from '../src/config/payment';
import { changePreview, emptyChange } from '../src/components/inbox/ChangeFields';
import { PaymentService } from '../src/services/PaymentService';
import { cancelReasonGroup, CANCEL_REASON_GROUPS } from '../src/config/agenda-insights';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));

const settings = { cancellation: { enabled: true, freeHours: 24 }, timeZone: 'America/Sao_Paulo', loadedAt: '2026-12-17T12:00Z' };
const item = { payment: 'paid' as const, start: '2026-12-18T08:00-03:00' };

describe('charge decisions', () => {
    it.each([12, 24, 48, 72])('honors %i elapsed hours including offset changes', (freeHours) => {
        const start = '2026-11-01T02:30:00-05:00';
        const boundary = Date.parse(start) - freeHours * 3600000;
        const rule = { cancellation: { enabled: true, freeHours } };
        expect(changeChargeDue(rule, start, boundary, false, false)).toBe(false);
        expect(changeChargeDue(rule, start, boundary - 1, false, true, true)).toBe(false);
        expect(changeChargeDue(rule, start, boundary + 1, false, false)).toBe(true);
        expect(changeChargeDue(rule, start, boundary + 1, false, true)).toBeNull();
        for (const charge of [true, false]) expect(changeChargeDue(rule, start, boundary + 1, false, true, charge)).toBe(charge);
    });

    it('uses the recorded request for the matching operation and requires a paid disposition', () => {
        const requested = { ...item, cancelRequestedAt: '2026-12-17T11:00Z' };
        expect(changePreview(settings, requested, emptyChange, false, 'Viagem')).toMatchObject({ charge: false, valid: false });
        expect(changePreview(settings, requested, emptyChange, true)).toMatchObject({ choose: true, valid: false });
        expect(changePreview(settings, { ...item, payment: undefined, rescheduleRequestedAt: requested.cancelRequestedAt }, emptyChange, true))
            .toMatchObject({ choose: false, charge: false, valid: true, decision: { charge: null } });
        for (const reason of CANCEL_REASON_GROUPS.find((group) => group.key === 'clinic')!.reasons) {
            expect(cancelReasonGroup(reason)).toBe('clinic');
            expect(changePreview(settings, item, { ...emptyChange, resolution: 'refund', amount: '79,90' }, false, reason))
                .toMatchObject({ valid: true, decision: { charge: false, resolution: 'refund', amountCents: 7990 } });
        }
        expect(changePreview(settings, item, { ...emptyChange, choice: 'waive', resolution: 'credit', amount: '1,234' }, true).valid).toBe(false);
        expect(appointmentChargeable('cancelled', 'attended', false)).toBe(false);
        expect(appointmentChargeable('cancelled', null, true)).toBe(true);
    });

    it('sends only trusted identities and supported decisions, and propagates failures', async () => {
        const decision = { charge: false, resolution: 'credit' as const, amountCents: 8000, userId: 'forged', organization_id: 'foreign', requested_at: '2020-01-01' };
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_PIX_OPEN' } });
        const result = await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'user', userId: 'staff' }, 'Viagem', decision);
        expect(result).toMatchObject({ ok: false, message: expect.stringContaining('Pix aberto') });
        expect(rpc).toHaveBeenCalledWith('decide_appointment_change', { p_org: 'org', p_id: 'id', p_lead: 'lead',
            p_actor: 'user', p_user: 'staff', p_reason: 'Viagem', p_note: null, p_expected_charge: false, p_resolution: 'credit',
            p_cents: 8000, p_replacement: null });
        rpc.mockResolvedValueOnce({ data: {}, error: null });
        expect((await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'agent' }, 'Viagem')).ok).toBe(false);
    });
});
