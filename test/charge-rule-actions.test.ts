import { beforeEach, expect, it, vi } from 'vitest';
import { cancelAppointment, registerChangeNotice, rescheduleSlot } from '../src/app/(dashboard)/atendimento/scheduling-actions';

const auth = vi.hoisted(() => vi.fn());
const cancel = vi.hoisted(() => vi.fn());
const move = vi.hoisted(() => vi.fn());
const notice = vi.hoisted(() => vi.fn());
const leadId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const appointmentId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: auth }));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: {
    settings: async () => ({}), leadContext: async () => ({ leadId }), blockedReason: () => null,
    forLead: async () => [{ id: appointmentId, status: 'confirmed' }], cancel, reschedule: move,
} }));
vi.mock('@/services/AppointmentChangeService', () => ({ AppointmentChangeService: { registerRequest: notice } }));
vi.mock('@/services/WaitlistOfferService', () => ({ WaitlistOfferService: { offerFreedTime: async () => 0 } }));
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {} }));

beforeEach(() => {
    vi.clearAllMocks();
    auth.mockResolvedValue({ organizationId: 'organization', userId: 'operator' });
});

it('rejects unauthorized actions, unrelated appointments and missing confirmations', async () => {
    auth.mockRejectedValueOnce(new Error('Forbidden'));
    await expect(cancelAppointment({ leadId }, appointmentId, 'Viagem', { previewAt: '2026-12-17T12:00Z' })).rejects.toThrow('Forbidden');
    expect(auth).toHaveBeenCalledWith('leads:edit');
    expect((await cancelAppointment({ leadId }, leadId, 'Viagem', { previewAt: '2026-12-17T12:00Z' })).success).toBe(false);
    expect((await cancelAppointment({ leadId }, appointmentId, 'Viagem')).success).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
});

it('scopes the notice, cancellation and move and surfaces database conflicts', async () => {
    await registerChangeNotice({ leadId }, appointmentId, 'cancel');
    expect(notice).toHaveBeenCalledWith('organization', { id: appointmentId, leadId }, 'cancel');
    cancel.mockResolvedValueOnce({ ok: false, message: 'Pix aberto' });
    const decision = { previewAt: '2026-12-17T12:00Z', resolution: 'credit' as const, amountCents: 6300 };
    expect(await cancelAppointment({ leadId }, appointmentId, 'Profissional desmarcou', decision))
        .toEqual({ success: false, error: 'Pix aberto' });
    const actor = { type: 'user', userId: 'operator' };
    expect(cancel).toHaveBeenCalledWith('organization', appointmentId, 'Profissional desmarcou', { by: actor, leadId, decision });
    move.mockResolvedValueOnce({ ok: false, message: 'Atualize' });
    const input = { serviceId: 'svc', slotRef: 'slot', notifyContact: false, actor: { type: 'agent' }, confirmation: decision, reason: 'Profissional desmarcou' };
    expect((await rescheduleSlot({ leadId }, appointmentId, { ...input, reason: 'Pagamento não confirmado' })).success).toBe(false);
    expect(move).not.toHaveBeenCalled();
    expect(await rescheduleSlot({ leadId }, appointmentId, input)).toEqual({ success: false, error: 'Atualize' });
    expect(move).toHaveBeenCalledWith('organization', appointmentId, { serviceId: 'svc', slotRef: 'slot', actor, leadId, confirmation: decision, reason: 'Profissional desmarcou' });
});
