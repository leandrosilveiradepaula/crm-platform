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

    it('uses the recorded request for the matching operation and requires a paid disposition', () => {
        const requested = { ...item, cancelRequestedAt: '2026-12-17T11:00Z' };
        expect(changePreview(settings, requested, emptyChange, false, 'Viagem')).toMatchObject({ charge: false, valid: false });
        expect(changePreview(settings, requested, emptyChange, true)).toMatchObject({ charge: true, valid: true, resolvePaid: false });
        expect(changePreview(settings, { ...item, payment: undefined, rescheduleRequestedAt: requested.cancelRequestedAt }, { ...emptyChange, moveReason: 'Profissional desmarcou' }, true))
            .toMatchObject({ showMoveReason: false, moveReason: null, charge: false, valid: true, confirmation: { previewAt: settings.loadedAt } });
        for (const reason of CANCEL_REASON_GROUPS.find((group) => group.key === 'clinic')!.reasons) {
            expect(cancelReasonGroup(reason)).toBe('clinic');
            expect(changePreview(settings, item, { ...emptyChange, resolution: 'refund', amount: '79,90' }, false, reason))
                .toMatchObject({ valid: true, charge: false, confirmation: { resolution: 'refund', amountCents: 7990 } });
        }
        expect(changePreview(settings, item, { ...emptyChange, moveReason: 'Profissional desmarcou', resolution: 'credit', amount: '1,234' }, true).valid).toBe(false);
        expect(appointmentChargeable('cancelled', 'attended', false)).toBe(false);
        expect(appointmentChargeable('cancelled', null, true)).toBe(true);
    });

    it.each(['Profissional desmarcou', 'Clínica precisou desmarcar'])('records %s as a clinic move and keeps the payment', (moveReason) => {
        const form = { ...emptyChange, moveReason };
        expect(changePreview(settings, item, form, true)).toMatchObject({ charge: false, resolvePaid: true, valid: false });
        expect(changePreview(settings, item, { ...form, resolution: 'credit', amount: '80' }, true))
            .toMatchObject({ valid: true, confirmation: { resolution: 'credit', amountCents: 8000 } });
    });

    it('sends only trusted identities and supported decisions, and propagates failures', async () => {
        const decision = { previewAt: settings.loadedAt, resolution: 'credit' as const, amountCents: 8000, userId: 'forged', organization_id: 'foreign', requested_at: '2020-01-01' };
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_PIX_OPEN' } });
        const result = await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'user', userId: 'staff' }, 'Viagem', decision);
        expect(result).toMatchObject({ ok: false, message: expect.stringContaining('Pix aberto') });
        expect(rpc).toHaveBeenCalledWith('decide_appointment_change', { p_org: 'org', p_id: 'id', p_lead: 'lead',
            p_actor: 'user', p_user: 'staff', p_reason: 'Viagem', p_note: null, p_preview_at: settings.loadedAt, p_resolution: 'credit',
            p_cents: 8000, p_replacement: null });
        rpc.mockResolvedValueOnce({ data: {}, error: null });
        expect((await PaymentService.recordCancellation('org', 'id', 'lead', { type: 'agent' }, 'Viagem')).ok).toBe(false);
    });
});
