import { describe, expect, it, vi } from 'vitest';
import { changeChargeDue, appointmentChargeable, parseAmountCents } from '../src/config/payment';
import { changePreview, emptyChange } from '../src/components/inbox/ChangeFields';
import { PaymentService } from '../src/services/PaymentService';
import { cancelReasonGroup, cleanCancelReason, CANCEL_REASON_GROUPS } from '../src/config/agenda-insights';
import { SchedulingService } from '../src/services/SchedulingService';
import { MonthlyBillingPreviewService } from '../src/services/MonthlyBillingPreviewService';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));

const settings = { cancellation: { enabled: true, freeHours: 24 }, timeZone: 'America/Sao_Paulo', loadedAt: '2026-12-17T12:00Z' };
const item = { payment: 'paid' as const, start: '2026-12-18T08:00-03:00' };

describe('charge decisions', () => {
    it.each([12, 24, 48, 72])('honors %i elapsed hours including offset changes', (freeHours) => {
        const start = '2026-11-01T02:30:00-05:00';
        const boundary = Date.parse(start) - freeHours * 3600000;
        const rule = { cancellation: { enabled: true, freeHours } };
        expect(changeChargeDue(rule, start, boundary, false)).toBe(false);
        expect(changeChargeDue(rule, start, boundary - 1, false)).toBe(false);
        expect(changeChargeDue(rule, start, boundary + 1, false)).toBe(true);
        expect(changeChargeDue(rule, start, boundary + 1, true)).toBe(false);
        const slot = { start };
        for (const moving of [false, true]) {
            const context = { ...settings, ...rule, loadedAt: new Date(boundary).toISOString() };
            expect(changePreview(context, slot, emptyChange, moving)).toMatchObject({ charge: false, valid: true, showMoveReason: false });
            expect(changePreview({ ...context, loadedAt: new Date(boundary + 1).toISOString() }, slot, emptyChange, moving))
                .toMatchObject({ charge: true, valid: true, resolvePaid: false });
        }
    });

    it('uses a timely cancellation request for rescheduling and requires a paid disposition', () => {
        const requested = { ...item, cancelRequestedAt: '2026-12-17T11:00Z' };
        expect(changePreview(settings, requested, emptyChange, false, 'Viagem')).toMatchObject({ charge: false, valid: false });
        expect(changePreview(settings, requested, emptyChange, true)).toMatchObject({ charge: false, valid: false, resolvePaid: true });
        expect(changePreview(settings, { ...item, payment: undefined, rescheduleRequestedAt: requested.cancelRequestedAt }, { ...emptyChange, moveReason: 'Profissional desmarcou' }, true))
            .toMatchObject({ showMoveReason: false, moveReason: null, charge: false, valid: true, confirmation: { expectedCharged: false } });
        // The reason for a lapsed advance payment belongs to the system: it is not offered to the team.
        expect(CANCEL_REASON_GROUPS.flatMap((group) => group.reasons)).not.toContain('Pagamento não confirmado');
        expect(CANCEL_REASON_GROUPS.find((group) => group.key === 'clinic')!.reasons).toEqual(['Profissional desmarcou', 'Clínica precisou desmarcar']);
        for (const reason of CANCEL_REASON_GROUPS.find((group) => group.key === 'clinic')!.reasons) {
            expect(cancelReasonGroup(reason)).toBe('clinic');
            expect(changePreview(settings, item, { ...emptyChange, resolution: 'refund', amount: '79,90' }, false, reason))
                .toMatchObject({ valid: true, charge: false, confirmation: { resolution: 'refund', amountCents: 7990 } });
        }
        expect(changePreview(settings, item, { ...emptyChange, moveReason: 'Profissional desmarcou', resolution: 'credit', amount: '1,234' }, true).valid).toBe(false);
        expect(appointmentChargeable('cancelled', 'attended', false, 'cancel')).toBe(false);
        expect(appointmentChargeable('cancelled', null, true, 'cancel')).toBe(true);
        expect(appointmentChargeable('cancelled', null, true, 'reschedule')).toBe(true);
        // Rows from before the rule have no recorded decision and are never converted.
        expect(appointmentChargeable('cancelled', null, true, null)).toBe(false);
        expect(appointmentChargeable('cancelled', null, true)).toBe(false);
    });

    it.each(['Profissional desmarcou', 'Clínica precisou desmarcar'])('records %s as a clinic move and keeps the payment', (moveReason) => {
        const form = { ...emptyChange, moveReason };
        expect(changePreview(settings, item, form, true)).toMatchObject({ charge: false, resolvePaid: true, valid: false });
        expect(changePreview(settings, item, { ...form, resolution: 'credit', amount: '80' }, true))
            .toMatchObject({ valid: true, confirmation: { resolution: 'credit', amountCents: 8000 } });
    });

    it('keeps the lapsed-payment reason valid for the system and out of the staff choices', () => {
        expect(cleanCancelReason('Pagamento não confirmado')).toBe('Pagamento não confirmado');
        expect(cancelReasonGroup('Pagamento não confirmado')).toBe('clinic');
        expect(CANCEL_REASON_GROUPS.flatMap((group) => group.reasons)).not.toContain('Pagamento não confirmado');
    });

    it('ends a fixed time only through the database decision, previewing first and aborting on any difference', async () => {
        const dates = { '11111111-1111-1111-1111-111111111111': true, '22222222-2222-2222-2222-222222222222': false };
        rpc.mockResolvedValueOnce({ data: dates, error: null });
        expect(await SchedulingService.endSeries('org', 'series', 'staff')).toEqual({ ok: true, decisions: dates });
        expect(rpc).toHaveBeenLastCalledWith('end_appointment_series', { p_org: 'org', p_series: 'series', p_user: 'staff', p_expected: null });
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_PREVIEW_EXPIRED' } });
        expect(await SchedulingService.endSeries('org', 'series', 'staff', dates)).toMatchObject({ ok: false, message: expect.stringContaining('mudaram') });
        expect(rpc).toHaveBeenLastCalledWith('end_appointment_series', { p_org: 'org', p_series: 'series', p_user: 'staff', p_expected: dates });
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_PIX_OPEN' } });
        expect(await SchedulingService.endSeries('org', 'series', 'staff', dates)).toMatchObject({ ok: false, message: expect.stringContaining('Pix') });
    });

    it('sends only trusted identities and supported decisions, and propagates failures', async () => {
        const decision = { expectedCharged: false, resolution: 'credit' as const, amountCents: 8000, userId: 'forged', organization_id: 'foreign', requested_at: '2020-01-01' };
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_PIX_OPEN' } });
        const result = await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'user', userId: 'staff' }, 'Viagem', decision);
        expect(result).toMatchObject({ ok: false, message: expect.stringContaining('Pix aberto') });
        expect(rpc).toHaveBeenCalledWith('decide_appointment_change', { p_org: 'org', p_id: 'id', p_lead: 'lead',
            p_actor: 'user', p_user: 'staff', p_reason: 'Viagem', p_note: null, p_expected_charged: false, p_resolution: 'credit',
            p_cents: 8000, p_replacement: null });
        rpc.mockResolvedValueOnce({ data: {}, error: null });
        expect((await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'agent' }, 'Viagem')).ok).toBe(false);
    });

    it('returns the rebuilding outcome after a successful cancellation', async () => {
        const rebuild = vi.spyOn(MonthlyBillingPreviewService, 'rebuildReplaced').mockResolvedValueOnce({ rebuilt: 1, pending: 1 });
        rpc.mockResolvedValueOnce({ data: { charged: false }, error: null });
        expect(await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'user', userId: 'staff' }, 'Viagem'))
            .toMatchObject({ ok: true, charged: false, charges: { rebuilt: 1, pending: 1 } });
        expect(rebuild).toHaveBeenCalledWith('org', expect.any(Number));
        rebuild.mockRestore();
    });
});

describe('confirming an advance payment', () => {
    it('asks for the amount when the database has no recorded price', async () => {
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'PAID_AMOUNT_REQUIRED' } });
        expect(await PaymentService.markPaid('org', 'id', 'staff')).toBe('amount_required');
        expect(rpc).toHaveBeenLastCalledWith('mark_appointment_paid', { p_org: 'org', p_id: 'id', p_user: 'staff', p_amount_cents: null });
        rpc.mockResolvedValueOnce({ data: true, error: null });
        expect(await PaymentService.markPaid('org', 'id', 'staff', 7990)).toBe('paid');
        expect(rpc).toHaveBeenLastCalledWith('mark_appointment_paid', { p_org: 'org', p_id: 'id', p_user: 'staff', p_amount_cents: 7990 });
        rpc.mockResolvedValueOnce({ data: false, error: null });
        expect(await PaymentService.markPaid('org', 'id', 'staff', 7990)).toBe('unavailable');
    });

    it('reads typed amounts and refuses what is empty, zero, malformed or too large', () => {
        expect(['79,90', '80', '100000'].map(parseAmountCents)).toEqual([7990, 8000, 10000000]);
        expect(['', '0', '-1', '1,234', '100000,01', 'abc'].map(parseAmountCents)).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('explains a payment whose amount was never recorded', async () => {
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'PAID_AMOUNT_UNKNOWN' } });
        expect(await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'user', userId: 'staff' }, 'Viagem'))
            .toMatchObject({ ok: false, message: expect.stringContaining('não foi registrado') });
    });
});
