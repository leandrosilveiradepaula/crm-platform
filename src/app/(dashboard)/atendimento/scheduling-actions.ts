'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { SchedulingService } from '@/services/SchedulingService';
import { WhatsAppService } from '@/services/WhatsAppService';
import {
    SCHEDULING_PROVIDER_LABELS, bookingMessage,
    type AppointmentView, type SchedulingProfessional, type SchedulingServiceItem, type Slot,
} from '../../../config/scheduling';

/**
 * Booking from the service inbox. Requires `leads:edit`, like the rest of
 * the inbox, and always works through a conversation of the caller's
 * organization and the lead linked to it.
 */

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

export interface ConversationScheduling {
    providerLabel: string;
    simulated: boolean;
    timeZone: string;
    services: SchedulingServiceItem[];
    professionals: SchedulingProfessional[];
    appointments: AppointmentView[];
    blocked: string | null;
    /** Server time of this answer; decides which appointments are still ahead. */
    loadedAt: string;
}

async function context(conversationId: string) {
    const { organizationId, userId } = await requirePermission('leads:edit');
    if (!isId(conversationId)) return null;
    const [conversation, settings] = await Promise.all([
        SchedulingService.conversation(organizationId, conversationId),
        SchedulingService.settings(organizationId),
    ]);
    return conversation ? { organizationId, userId, conversation, settings } : null;
}

export async function getConversationScheduling(conversationId: string): Promise<Result<ConversationScheduling>> {
    const ready = await context(conversationId);
    if (!ready) return { success: false, error: 'Conversa não encontrada.' };
    const { organizationId, conversation, settings } = ready;
    try {
        return {
            success: true,
            data: {
                providerLabel: SCHEDULING_PROVIDER_LABELS[settings.provider],
                simulated: settings.provider === 'simulated',
                timeZone: settings.timeZone,
                services: settings.services,
                professionals: settings.professionals.filter((professional) => professional.serviceIds.length),
                appointments: conversation.leadId ? await SchedulingService.forLead(organizationId, conversation.leadId) : [],
                blocked: SchedulingService.blockedReason(settings, conversation),
                loadedAt: new Date().toISOString(),
            },
        };
    } catch {
        return { success: false, error: 'Não foi possível carregar a agenda.' };
    }
}

export async function searchConversationSlots(conversationId: string, serviceId: string, professionalId: string | null): Promise<Result<Slot[]>> {
    const ready = await context(conversationId);
    if (!ready) return { success: false, error: 'Conversa não encontrada.' };
    const blocked = SchedulingService.blockedReason(ready.settings, ready.conversation);
    if (blocked) return { success: false, error: blocked };
    const found = await SchedulingService.search(ready.organizationId, {
        serviceId: typeof serviceId === 'string' ? serviceId : '',
        professionalId: typeof professionalId === 'string' && professionalId ? professionalId : null,
    }, ready.settings);
    return found.ok ? { success: true, data: found.slots } : { success: false, error: found.message };
}

export async function bookConversationSlot(conversationId: string, input: { serviceId: string; slotRef: string; notifyContact: boolean }):
    Promise<Result<{ appointment: AppointmentView; leadMoved: boolean; notified: boolean; notifyError: string | null }>> {
    const ready = await context(conversationId);
    if (!ready) return { success: false, error: 'Conversa não encontrada.' };
    const { organizationId, userId, conversation, settings } = ready;
    const blocked = SchedulingService.blockedReason(settings, conversation);
    if (blocked || !conversation.leadId) return { success: false, error: blocked || 'Esta conversa não tem lead ligado.' };
    const result = await SchedulingService.book(organizationId, {
        serviceId: typeof input?.serviceId === 'string' ? input.serviceId : '',
        slotRef: typeof input?.slotRef === 'string' ? input.slotRef : '',
        leadId: conversation.leadId, conversationId: conversation.id, actor: { type: 'user', userId },
    });
    if (!result.ok) return { success: false, error: result.message };
    let notified = false;
    let notifyError: string | null = null;
    if (input?.notifyContact === true && conversation.channel === 'whatsapp') {
        const sent = await WhatsAppService.sendTeamReply(organizationId, conversation.id, userId, bookingMessage(result.slot, result.timeZone));
        notified = sent.ok;
        notifyError = sent.ok ? null : sent.message;
    }
    revalidatePath('/atendimento');
    revalidatePath('/leads');
    return { success: true, data: { appointment: result.appointment, leadMoved: result.leadMoved, notified, notifyError } };
}

export async function cancelConversationAppointment(conversationId: string, appointmentId: string): Promise<Result> {
    const ready = await context(conversationId);
    if (!ready || !isId(appointmentId) || !ready.conversation.leadId) return { success: false, error: 'Agendamento não encontrado.' };
    const own = await SchedulingService.forLead(ready.organizationId, ready.conversation.leadId).catch(() => []);
    if (!own.some((item) => item.id === appointmentId)) return { success: false, error: 'Agendamento não encontrado.' };
    const result = await SchedulingService.cancel(ready.organizationId, appointmentId);
    return result.ok ? { success: true, data: undefined } : { success: false, error: result.message };
}

