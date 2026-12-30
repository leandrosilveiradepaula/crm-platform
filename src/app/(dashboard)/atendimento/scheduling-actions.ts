'use server';

import { CANCEL_REASON_UNPAID, cleanCancelReason, isClinicChangeReason } from '@/config/agenda-insights';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { WaitlistOfferService } from '@/services/WaitlistOfferService';
import { SchedulingService } from '@/services/SchedulingService';
import { WhatsAppService } from '@/services/WhatsAppService';
import { PatientMinorService } from '@/services/PatientMinorService';
import { localDay } from '@/services/PatientReceivableService';
import { WaitlistService } from '@/services/WaitlistService';
import { AppointmentChangeService } from '@/services/AppointmentChangeService';
import { PaymentService } from '@/services/PaymentService';
import type { RebuildResult } from '@/services/MonthlyBillingPreviewService';
import { ServiceFlowService } from '@/services/ServiceFlowService';
import { CHANGE_NOTICE_REASON_MAX, type ChangeConfirmation, type PaymentSettings } from '../../../config/payment';
import type { WaitlistEntry } from '../../../config/waitlist';
import { isInsideCustomerWindow } from '../../../config/whatsapp';
import {
    SCHEDULING_PROVIDER_LABELS, agendaIsLocal, bookingMessage, isAppointmentModality, isAppointmentPlace, SESSION_PLACES, type SessionPlace, rescheduleMessage, weeklyLabel, weeklyOf,
    type AppointmentModality, type AppointmentPlace, type ClinicRoom, type AppointmentView, type SchedulingProfessional, type HealthPlan, type SchedulingServiceItem, type Slot,
} from '../../../config/scheduling';

/**
 * Booking from the service inbox and from the lead sheet. Requires
 * `leads:edit`, like the rest of the inbox. The target is a conversation of
 * the caller's organization (and its lead) or a lead of the organization;
 * a lead's latest conversation, when it has one, decides the simulator rule
 * and whether the contact can be told on WhatsApp.
 */

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

async function visibleCharges(organizationId: string, charges: RebuildResult | undefined): Promise<RebuildResult | undefined> {
    if (!charges || (!charges.rebuilt && !charges.pending && !charges.unavailable)) return undefined;
    try {
        const context = await requirePermission('billing:view');
        return context.organizationId === organizationId ? charges : undefined;
    } catch { return undefined; }
}

/** Where booking starts: a conversation, or a lead (which may have none). */
export type SchedulingTarget = { conversationId: string } | { leadId: string };

export interface ConversationScheduling {
    /** The patient is under 18 and has no written authorization of a guardian. */
    minorPending?: boolean;
    providerLabel: string;
    simulated: boolean;
    timeZone: string;
    services: SchedulingServiceItem[];
    /** Health plans, for the value of each service by plan. */
    healthPlans: HealthPlan[];
    /** Plan the contact told in the conversation (Fluxos), when it is one of the list. */
    contactPlanId: string | null;
    professionals: SchedulingProfessional[];
    /** Active rooms of the units, to pick one when booking. */
    rooms: ClinicRoom[];
    appointments: AppointmentView[];
    blocked: string | null;
    /** The contact can be told on WhatsApp now (conversation inside the 24-hour window). */
    canNotify: boolean;
    /** Server time of this answer; decides which appointments are still ahead. */
    loadedAt: string;
    /** The contact's open entry on the waiting list, if any. */
    waitlist: WaitlistEntry | null;
    /** The clinic's cancellation rule, to warn before a charged cancellation. */
    cancellation: PaymentSettings['cancellation'];
    /** The agenda keeps fixed weekly times (only the agendas kept in the CRM). */
    weeklyAllowed: boolean;
    /** What the triage (Fluxos) already decided: the sheet opens on it. */
    suggestion: { serviceId: string | null; professionalIds: string[] } | null;
}

type TargetConversation = { id: string | null; leadId: string | null; isSimulated: boolean; channel: string | null; lastInboundAt: string | null };

async function context(target: SchedulingTarget) {
    const { organizationId, userId } = await requirePermission('leads:edit');
    const settings = await SchedulingService.settings(organizationId);
    if (target && 'conversationId' in target) {
        if (!isId(target.conversationId)) return null;
        const conversation = await SchedulingService.conversation(organizationId, target.conversationId);
        return conversation ? { organizationId, userId, settings, conversation: conversation as TargetConversation } : null;
    }
    if (!target || !('leadId' in target) || !isId(target.leadId)) return null;
    const conversation = await SchedulingService.leadContext(organizationId, target.leadId);
    return conversation ? { organizationId, userId, settings, conversation: conversation as TargetConversation } : null;
}

const notFound = (target: SchedulingTarget) => target && 'leadId' in target ? 'Lead não encontrado.' : 'Conversa não encontrada.';
const canNotifyOn = (conversation: TargetConversation) => Boolean(conversation.id) && conversation.channel === 'whatsapp' && isInsideCustomerWindow(conversation.lastInboundAt);

/** Service and professionals the triage chose, kept only when they still exist in the agenda. */
async function triageSuggestion(organizationId: string, conversation: TargetConversation, settings: Awaited<ReturnType<typeof SchedulingService.settings>>) {
    const state = conversation.id
        ? await ServiceFlowService.readState(organizationId, conversation.id)
        : conversation.leadId ? await ServiceFlowService.answersForLead(organizationId, conversation.leadId) : null;
    if (!state) return null;
    const serviceId = state.serviceId && settings.services.some((service) => service.id === state.serviceId) ? state.serviceId : null;
    const professionalIds = (state.professionalIds || []).filter((id) => settings.professionals.some((professional) => professional.id === id));
    return serviceId || professionalIds.length ? { serviceId, professionalIds } : null;
}

/** The accepted plan the contact told in the flow (Fluxos → Plano de saúde), when it is still on the list. */
async function contactPlan(organizationId: string, conversation: TargetConversation, settings: Awaited<ReturnType<typeof SchedulingService.settings>>) {
    if (!settings.healthPlans.length) return null;
    const state = conversation.id
        ? await ServiceFlowService.readState(organizationId, conversation.id)
        : conversation.leadId ? await ServiceFlowService.answersForLead(organizationId, conversation.leadId) : null;
    const told = Object.values(state?.answers ?? {}).filter((answer) => answer.outcome === 'accepted').pop()?.value;
    if (!told) return null;
    const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    return settings.healthPlans.find((plan) => fold(plan.name) === fold(told))?.id ?? null;
}

export async function getScheduling(target: SchedulingTarget): Promise<Result<ConversationScheduling>> {
    const ready = await context(target);
    if (!ready) return { success: false, error: notFound(target) };
    const { organizationId, conversation, settings } = ready;
    try {
        const minorPending = conversation.leadId ? (await PatientMinorService.pendingSessions(organizationId,
            [{ key: conversation.leadId, leadId: conversation.leadId, day: localDay(settings.timeZone, Date.now()) }]).catch(() => new Set<string>())).size > 0 : false;
        return {
            success: true,
            data: {
                ...(minorPending ? { minorPending } : {}),
                providerLabel: SCHEDULING_PROVIDER_LABELS[settings.provider],
                simulated: settings.provider === 'simulated',
                timeZone: settings.timeZone,
                services: settings.services,
                healthPlans: settings.healthPlans,
                contactPlanId: await contactPlan(organizationId, conversation, settings).catch(() => null),
                professionals: settings.professionals.filter((professional) => professional.serviceIds.length),
                rooms: settings.rooms.filter((room) => room.active),
                appointments: conversation.leadId ? await SchedulingService.forLead(organizationId, conversation.leadId) : [],
                blocked: SchedulingService.blockedReason(settings, conversation),
                canNotify: canNotifyOn(conversation),
                loadedAt: new Date().toISOString(),
                waitlist: conversation.leadId ? await WaitlistService.forLead(organizationId, conversation.leadId).catch(() => null) : null,
                cancellation: (await PaymentService.settings(organizationId)).cancellation,
                weeklyAllowed: agendaIsLocal(settings.provider),
                suggestion: await triageSuggestion(organizationId, conversation, settings).catch(() => null),
            },
        };
    } catch {
        return { success: false, error: 'Não foi possível carregar a agenda.' };
    }
}

export async function searchSlots(target: SchedulingTarget, serviceId: string, professionalId: string | null, includeMore = false, place: SessionPlace = 'clinic'): Promise<Result<Slot[]>> {
    const ready = await context(target);
    if (!ready) return { success: false, error: notFound(target) };
    const blocked = SchedulingService.blockedReason(ready.settings, ready.conversation);
    if (blocked) return { success: false, error: blocked };
    const wanted = typeof professionalId === 'string' && professionalId ? professionalId : null;
    const newPatient = await SchedulingService.isNewPatient(ready.organizationId, ready.conversation.leadId);
    const found = await SchedulingService.search(ready.organizationId, {
        serviceId: typeof serviceId === 'string' ? serviceId : '',
        professionalId: wanted,
        newPatient,
        limit: includeMore === true || newPatient ? 200 : undefined,
        includeRoomFull: true,
        place: (SESSION_PLACES as readonly string[]).includes(place) ? place : 'clinic',
    }, ready.settings);
    if (!found.ok) return { success: false, error: found.message };
    // A new patient is first shown the times of the qualified professionals in turns; "see more" or one professional shows all.
    const slots = newPatient && !wanted && includeMore !== true ? await SchedulingService.offerForNewPatient(ready.organizationId, ready.settings, found.slots) : found.slots;
    return { success: true, data: slots };
}

export async function bookSlot(target: SchedulingTarget, input: { serviceId: string; slotRef: string; notifyContact: boolean; weekly?: boolean; modality?: AppointmentModality | null; place?: AppointmentPlace | null; roomId?: string | null }):
    Promise<Result<{ appointment: AppointmentView; leadMoved: boolean; notified: boolean; notifyError: string | null; paymentNote: string | null; weekly: string | null; skippedWeeks: string[] }>> {
    const ready = await context(target);
    if (!ready) return { success: false, error: notFound(target) };
    const { organizationId, userId, conversation, settings } = ready;
    const blocked = SchedulingService.blockedReason(settings, conversation);
    if (blocked || !conversation.leadId) return { success: false, error: blocked || 'Esta conversa não tem lead ligado.' };
    const booking = {
        serviceId: typeof input?.serviceId === 'string' ? input.serviceId : '',
        slotRef: typeof input?.slotRef === 'string' ? input.slotRef : '',
        leadId: conversation.leadId, conversationId: conversation.id, actor: { type: 'user' as const, userId },
        modality: isAppointmentModality(input?.modality) ? input.modality : null,
        place: isAppointmentPlace(input?.place) ? input.place : null,
        roomId: typeof input?.roomId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(input.roomId) ? input.roomId : null,
    };
    const result = input?.weekly === true
        ? await SchedulingService.bookWeekly(organizationId, booking)
        : await SchedulingService.book(organizationId, booking);
    if (!result.ok) return { success: false, error: result.message };
    const weekly = 'seriesId' in result && result.seriesId ? weeklyLabel(weeklyOf(result.slot.start, settings.timeZone)) : null;
    const skippedWeeks: string[] = 'skipped' in result && Array.isArray(result.skipped) ? result.skipped as string[] : [];
    let notified = false;
    let notifyError: string | null = null;
    if (input?.notifyContact === true && conversation.id && conversation.channel === 'whatsapp') {
        const sent = await WhatsAppService.sendTeamReply(organizationId, conversation.id, userId, bookingMessage(result.slot, result.timeZone) + (result.paymentNote ? `\n\n${result.paymentNote}` : ''));
        notified = sent.ok;
        notifyError = sent.ok ? null : sent.message;
    }
    revalidatePath('/atendimento');
    revalidatePath('/leads');
    revalidatePath('/agenda');
    return { success: true, data: { appointment: result.appointment, leadMoved: result.leadMoved, notified, notifyError, paymentNote: result.paymentNote, weekly, skippedWeeks } };
}

/**
 * Reception may record notice now and resolve the request later, or withdraw
 * it (with the exact timestamp shown). Both need a reason and are kept in the
 * appointment's trail with the person who did it. No caller-supplied clock.
 */
export async function registerChangeNotice(target: SchedulingTarget, appointmentId: string, kind: 'cancel' | 'reschedule',
    reason: string, withdrawAt?: string | null): Promise<Result> {
    const ready = await context(target);
    const why = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
    if (!ready?.conversation.leadId || !isId(appointmentId) || (kind !== 'cancel' && kind !== 'reschedule')
        || !why || why.length > CHANGE_NOTICE_REASON_MAX || (withdrawAt != null && (typeof withdrawAt !== 'string' || !Number.isFinite(Date.parse(withdrawAt))))) {
        return { success: false, error: 'Informe o motivo do aviso.' };
    }
    try {
        await AppointmentChangeService.registerRequest(ready.organizationId, { id: appointmentId, leadId: ready.conversation.leadId }, kind,
            { type: 'user', userId: ready.userId }, why, withdrawAt ?? null);
        revalidatePath('/agenda');
        return { success: true, data: undefined };
    } catch {
        return { success: false, error: 'Não foi possível registrar o aviso. Confira a agenda.' };
    }
}

/** Cancels one of the target's appointments and says how many people on the waiting list fit the time that opened. */
export async function cancelAppointment(target: SchedulingTarget, appointmentId: string, reason: string | null = null, decision?: ChangeConfirmation): Promise<Result<{ waitlistFits: number; charged: boolean; charges?: RebuildResult }>> {
    const ready = await context(target);
    if (!ready || !isId(appointmentId) || !ready.conversation.leadId) return { success: false, error: 'Agendamento não encontrado.' };
    const own = await SchedulingService.forLead(ready.organizationId, ready.conversation.leadId).catch(() => []);
    const appointment = own.find((item) => item.id === appointmentId);
    if (!appointment) return { success: false, error: 'Agendamento não encontrado.' };
    // A time the clinic or the professional called off is never charged to the patient.
    const clean = cleanCancelReason(reason);
    if (!clean || clean === CANCEL_REASON_UNPAID || typeof decision?.expectedCharged !== 'boolean') return { success: false, error: 'Informe o motivo e confirme a consequência do cancelamento.' };
    const result = await SchedulingService.cancel(ready.organizationId, appointmentId, clean, {
        by: { type: 'user', userId: ready.userId }, leadId: ready.conversation.leadId, decision,
    });
    revalidatePath('/agenda');
    if (!result.ok) return { success: false, error: result.message };
    return { success: true, data: { waitlistFits: await fitsFor(ready.organizationId, ready.settings, appointment, ready.conversation.leadId), charged: Boolean(result.charged), charges: await visibleCharges(ready.organizationId, result.charges) } };
}

/** How many people of the waiting list fit the freed time; the first one gets an offer task for the team. */
async function fitsFor(organizationId: string, settings: Awaited<ReturnType<typeof SchedulingService.settings>>, appointment: AppointmentView, exceptLeadId: string | null): Promise<number> {
    return WaitlistOfferService.offerFreedTime(organizationId, settings, appointment, exceptLeadId);
}

/** Puts the target's lead on the waiting list, optionally for one service and one professional. */
export async function joinWaitlist(target: SchedulingTarget, input: { serviceId?: string | null; professionalId?: string | null; preference?: string | null; weekdays?: number[]; periods?: string[]; notifyWhatsapp?: boolean }): Promise<Result<WaitlistEntry>> {
    const ready = await context(target);
    if (!ready || !ready.conversation.leadId) return { success: false, error: notFound(target) };
    const result = await WaitlistService.add(ready.organizationId, ready.userId, ready.settings, {
        leadId: ready.conversation.leadId,
        serviceId: typeof input?.serviceId === 'string' && input.serviceId ? input.serviceId : null,
        professionalId: typeof input?.professionalId === 'string' && input.professionalId ? input.professionalId : null,
        preference: input?.preference, weekdays: input?.weekdays, periods: input?.periods, notifyWhatsapp: input?.notifyWhatsapp === true,
    });
    revalidatePath('/agenda');
    return result.ok ? { success: true, data: result.entry } : { success: false, error: result.message };
}

/** Takes the target's lead off the waiting list. */
export async function leaveWaitlist(target: SchedulingTarget): Promise<Result> {
    const ready = await context(target);
    if (!ready || !ready.conversation.leadId) return { success: false, error: notFound(target) };
    const entry = await WaitlistService.forLead(ready.organizationId, ready.conversation.leadId).catch(() => null);
    if (!entry || !(await WaitlistService.remove(ready.organizationId, entry.id))) return { success: false, error: 'Esta pessoa não está na lista de espera.' };
    revalidatePath('/agenda');
    return { success: true, data: undefined };
}

/** Moves one of the target's confirmed appointments to another free slot. */
export async function rescheduleSlot(target: SchedulingTarget, appointmentId: string, input: { serviceId: string; slotRef: string; notifyContact: boolean; reason?: string | null; confirmation?: ChangeConfirmation }):
    Promise<Result<{ appointment: AppointmentView; notified: boolean; notifyError: string | null; waitlistFits: number; charges?: RebuildResult }>> {
    const ready = await context(target);
    if (!ready || !isId(appointmentId) || !ready.conversation.leadId) return { success: false, error: 'Agendamento não encontrado.' };
    const { organizationId, userId, conversation, settings } = ready;
    const own = await SchedulingService.forLead(organizationId, conversation.leadId!).catch(() => []);
    if (!own.some((item) => item.id === appointmentId && item.status === 'confirmed')) return { success: false, error: 'Agendamento não encontrado.' };
    const blocked = SchedulingService.blockedReason(settings, conversation);
    if (blocked) return { success: false, error: blocked };
    if (typeof input?.confirmation?.expectedCharged !== 'boolean' || (input.reason != null && !isClinicChangeReason(input.reason))) {
        return { success: false, error: 'Confira a origem da remarcação e atualize a agenda.' };
    }
    const result = await SchedulingService.reschedule(organizationId, appointmentId, {
        serviceId: typeof input?.serviceId === 'string' ? input.serviceId : '',
        slotRef: typeof input?.slotRef === 'string' ? input.slotRef : '',
        actor: { type: 'user', userId }, leadId: conversation.leadId!, reason: input.reason ?? null, confirmation: input.confirmation,
    });
    if (!result.ok) return { success: false, error: result.message };
    let notified = false;
    let notifyError: string | null = null;
    if (input?.notifyContact === true && conversation.id && conversation.channel === 'whatsapp') {
        const sent = await WhatsAppService.sendTeamReply(organizationId, conversation.id, userId, rescheduleMessage(result.slot, result.timeZone));
        notified = sent.ok;
        notifyError = sent.ok ? null : sent.message;
    }
    revalidatePath('/atendimento');
    revalidatePath('/leads');
    revalidatePath('/agenda');
    const old = own.find((item) => item.id === appointmentId);
    const waitlistFits = old ? await fitsFor(organizationId, settings, old, conversation.leadId) : 0;
    return { success: true, data: { appointment: result.appointment, notified, notifyError, waitlistFits, charges: await visibleCharges(organizationId, result.charges) } };
}
