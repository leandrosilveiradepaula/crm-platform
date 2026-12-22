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
    await expect(cancelAppointment({ leadId }, appointmentId, 'Viagem', { expectedCharged: false })).rejects.toThrow('Forbidden');
    expect(auth).toHaveBeenCalledWith('leads:edit');
    expect((await cancelAppointment({ leadId }, leadId, 'Viagem', { expectedCharged: false })).success).toBe(false);
    expect((await cancelAppointment({ leadId }, appointmentId, 'Viagem')).success).toBe(false);
    // The staff cannot waive a charge with the system-only reason.
    expect((await cancelAppointment({ leadId }, appointmentId, 'Pagamento não confirmado', { expectedCharged: false })).success).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
});

it('scopes the notice, cancellation and move and surfaces database conflicts', async () => {
    // A notice needs a reason, and the person who registered it travels with it.
    expect((await registerChangeNotice({ leadId }, appointmentId, 'cancel', '  ')).success).toBe(false);
    expect((await registerChangeNotice({ leadId }, appointmentId, 'cancel', 'x'.repeat(101))).success).toBe(false);
    expect((await registerChangeNotice({ leadId }, appointmentId, 'cancel', 'Paciente avisou', 'not a date')).success).toBe(false);
    expect(notice).not.toHaveBeenCalled();
    await registerChangeNotice({ leadId }, appointmentId, 'cancel', ' Paciente  avisou por WhatsApp ');
    expect(notice).toHaveBeenCalledWith('organization', { id: appointmentId, leadId }, 'cancel',
        { type: 'user', userId: 'operator' }, 'Paciente avisou por WhatsApp', null);
    await registerChangeNotice({ leadId }, appointmentId, 'reschedule', 'Paciente desistiu do pedido', '2026-12-17T11:00:00.123456+00:00');
    expect(notice).toHaveBeenLastCalledWith('organization', { id: appointmentId, leadId }, 'reschedule',
        { type: 'user', userId: 'operator' }, 'Paciente desistiu do pedido', '2026-12-17T11:00:00.123456+00:00');
    cancel.mockResolvedValueOnce({ ok: false, message: 'Pix aberto' });
    const decision = { expectedCharged: false, resolution: 'credit' as const, amountCents: 6300 };
    expect(await cancelAppointment({ leadId }, appointmentId, 'Profissional desmarcou', decision))
        .toEqual({ success: false, error: 'Pix aberto' });
    const actor = { type: 'user', userId: 'operator' };
    expect(cancel).toHaveBeenCalledWith('organization', appointmentId, 'Profissional desmarcou', { by: actor, leadId, decision });
    move.mockResolvedValueOnce({ ok: false, message: 'Atualize' });
    const input = { serviceId: 'svc', slotRef: 'slot', notifyContact: false, actor: { type: 'agent' }, confirmation: decision, reason: 'Profissional desmarcou' };
    expect((await rescheduleSlot({ leadId }, appointmentId, { ...input, reason: 'Pagamento nÃ£o confirmado' })).success).toBe(false);
    expect(move).not.toHaveBeenCalled();
    expect(await rescheduleSlot({ leadId }, appointmentId, input)).toEqual({ success: false, error: 'Atualize' });
    expect(move).toHaveBeenCalledWith('organization', appointmentId, { serviceId: 'svc', slotRef: 'slot', actor, leadId, confirmation: decision, reason: 'Profissional desmarcou' });
});

it('reports rebuilt charges after cancellation and rescheduling only to billing viewers', async () => {
    const charges = { rebuilt: 1, pending: 1 };
    const decision = { expectedCharged: false };
    cancel.mockResolvedValue({ ok: true, charged: false, charges });
    move.mockResolvedValue({ ok: true, appointment: {}, slot: {}, timeZone: 'UTC', charges });
    expect(await cancelAppointment({ leadId }, appointmentId, 'Viagem', decision))
        .toMatchObject({ success: true, data: { charges } });
    expect(await rescheduleSlot({ leadId }, appointmentId, { serviceId: 's', slotRef: 'slot', notifyContact: false, confirmation: decision }))
        .toMatchObject({ success: true, data: { charges } });
    cancel.mockResolvedValueOnce({ ok: true, charged: false, charges: { rebuilt: 0, pending: 0, unavailable: true } });
    expect(await cancelAppointment({ leadId }, appointmentId, 'Viagem', decision))
        .toMatchObject({ success: true, data: { charges: { unavailable: true } } });
    auth.mockImplementation(async (permission: string) => {
        if (permission === 'billing:view') throw new Error('Forbidden');
        return { organizationId: 'organization', userId: 'operator' };
    });
    expect(await cancelAppointment({ leadId }, appointmentId, 'Viagem', decision))
        .toMatchObject({ success: true, data: { charges: undefined } });
    expect(await rescheduleSlot({ leadId }, appointmentId, { serviceId: 's', slotRef: 'slot', notifyContact: false, confirmation: decision }))
        .toMatchObject({ success: true, data: { charges: undefined } });
});
