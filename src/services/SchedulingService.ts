import { randomUUID } from 'node:crypto';
import { queueAgendaAlertCheck } from '@/lib/agenda-alert-trigger';
import { queueAlertRuleCheck } from '@/lib/alert-rule-trigger';
import type { AgentTools } from '@/services/ServiceAgentLlmService';
import { WhatsAppService } from '@/services/WhatsAppService';
import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import { retryOnCreditLock } from '@/lib/supabase/credit-retry';
import type { LeadTimelineAppointment } from '@/config/lead-timeline';
import type { ChangeConfirmation } from '@/config/payment';
import { PaymentService } from './PaymentService';
import { PixProofService } from './PixProofService';
import { MonthlyBillingPreviewService, type RebuildResult } from './MonthlyBillingPreviewService';
import { WaitlistService } from './WaitlistService';
import { WaitlistOfferService } from './WaitlistOfferService';
import { ClinicaTotalService } from './ClinicaTotalService';
import { AgendaBlockService } from './AgendaBlockService';
import { blocksAsBusy, withoutBlocked, type AgendaBlockView } from '@/config/agenda-blocks';
import type { FreeWindow } from '@/config/agenda';
import { cleanCancelReason, cleanNoShowReason, nextLocalDate, noShowTaskTitle, type AgendaReportAppointment } from '@/config/agenda-insights';
import type { AttendanceRow } from '@/config/attendance-insights';
import { ONLINE_SWITCH_RULES, currentOnlineStreak, type ModalityRow } from '@/config/online-switch';
import { sessionNoteAccessCovers, type SessionNoteAccess } from '@/config/session-notes';
import { SettingsService } from '@/services/SettingsService';
import { LeadService } from '@/services/LeadService';
import { AlertService } from './AlertService';
import { whatsappDigits } from '@/utils/whatsapp';
import {
    AGENT_MODALITIES, AGENT_SCHEDULING_TOOLS, SCHEDULING_LIMITS, agentWantsOnline, isAttendanceConfirmation, reminderMessage, reminderTemplateValues, videoLinkFor, videoLinkMessage, SCHEDULING_SETTINGS_KEY, appointmentLine, attendanceLine, canMarkAttendance, formatSlotTime, schedulingIssues, slotsForAgent, availableSlots, rotationOffer, rotationOrder, parseSlotRef, sanitizeSchedulingSettings, reminderCutoff, reminderDue,
    isAppointmentModality, isAppointmentPlace, needsRoom, sessionPlaceOf, type SessionPlace, pickRoom, roomPlan, type AppointmentPlace, type RoomBusy, weeklyDates, zonedParts, zonedTimeToUtc, WEEKLY_SERIES_WEEKS_AHEAD, agendaIsLocal,
    type SlotKind, type WeeklySeries, type AppointmentAttendance, type AppointmentModality, type AppointmentView, type BusyPeriod, type SchedulingSettings, type SchedulingProfessional, type ClinicRoom, type Slot,
} from '@/config/scheduling';
import { LEAD_STATUS_EVALUATION_SCHEDULED, isLeadStageKey, leadStageKeyFor, leadStageKind, resolveLeadFunnel } from '@/config/lead-funnel';

/**
 * Where bookings really happen. A provider answers which periods are taken
 * and books or cancels in the official agenda. The simulated agenda (tests)
 * and the CRM agenda (official) keep their records in the CRM's own table.
 * The Clínica Total is read through ClinicaTotalService (documented GET
 * endpoints only); booking and cancelling there stay off until the team
 * tests them together, so this provider still refuses and nothing is booked.
 */
interface SchedulingProvider {
    id: 'simulated' | 'crm' | 'clinica_total';
    simulated: boolean;
    busy(organizationId: string, from: string, to: string): Promise<BusyPeriod[]>;
    book(organizationId: string, slot: Slot): Promise<{ externalId: string }>;
    cancel(organizationId: string, externalId: string): Promise<void>;
}

async function localBusy(organizationId: string, from: string, to: string): Promise<BusyPeriod[]> {
    const supabase = createAdminClient();
    const { data, error } = await supabase.from('appointments').select('professional_id,starts_at,ends_at')
        .eq('organization_id', organizationId).eq('status', 'confirmed').lt('starts_at', to).gt('ends_at', from).limit(2000);
    if (error) throw new Error('AGENDA_UNAVAILABLE');
    return ((data || []) as { professional_id: string; starts_at: string; ends_at: string }[])
        .map((row) => ({ professionalId: row.professional_id, start: row.starts_at, end: row.ends_at }));
}

/** Rooms taken by confirmed sessions in a period. */
async function localRoomBusy(organizationId: string, from: string, to: string): Promise<RoomBusy[]> {
    const { data, error } = await createAdminClient().from('appointments').select('room_id,starts_at,ends_at')
        .eq('organization_id', organizationId).eq('status', 'confirmed').not('room_id', 'is', null).lt('starts_at', to).gt('ends_at', from).limit(2000);
    if (error) throw new Error('AGENDA_UNAVAILABLE');
    return ((data || []) as { room_id: string; starts_at: string; ends_at: string }[]).map((row) => ({ roomId: row.room_id, start: row.starts_at, end: row.ends_at }));
}

const simulatedProvider: SchedulingProvider = {
    id: 'simulated',
    simulated: true,
    busy: localBusy,
    // The record written by SchedulingService is the simulated agenda itself.
    async book() { return { externalId: `sim-${randomUUID()}` }; },
    async cancel() { /* the record's status is the simulated agenda */ },
};

/** The CRM's own agenda: the appointment records are the official agenda. */
const crmProvider: SchedulingProvider = {
    id: 'crm',
    simulated: false,
    busy: localBusy,
    async book() { return { externalId: `crm-${randomUUID()}` }; },
    async cancel() { /* the record's status is the agenda */ },
};

// The CRM only reads the Clínica Total for now: booking and cancelling there stay off until the team tests them together.
export const CLINICA_TOTAL_NOT_CONNECTED = 'Marcar pelo CRM no Clínica Total ainda não está ligado. Marque o horário no Clínica Total; o pedido fica com a recepção.';
const clinicaTotalProvider: SchedulingProvider = {
    id: 'clinica_total',
    simulated: false,
    async busy() { throw new Error('CLINICA_TOTAL_NOT_CONNECTED'); },
    async book() { throw new Error('CLINICA_TOTAL_NOT_CONNECTED'); },
    async cancel() { throw new Error('CLINICA_TOTAL_NOT_CONNECTED'); },
};

function providerFor(settings: SchedulingSettings): SchedulingProvider | null {
    if (settings.provider === 'simulated') return simulatedProvider;
    if (settings.provider === 'crm') return crmProvider;
    if (settings.provider === 'clinica_total') return clinicaTotalProvider;
    return null;
}

/** The provider can book right now (an external one only once connected). */
function providerReady(provider: SchedulingProvider | null): provider is SchedulingProvider {
    return Boolean(provider) && provider!.id !== 'clinica_total';
}

type SeriesRow = {
    id: string; organization_id: string; lead_id: string | null; provider: 'simulated' | 'crm'; service_id: string; service_name: string;
    professional_id: string; professional_name: string; weekday: number; start_time: string; duration_minutes: number;
    modality: string | null; unit: string | null; place: string | null; room_id: string | null; starts_on: string; ends_on: string | null; booked_until: string | null; created_by: string | null;
};
const seriesView = (row: Pick<SeriesRow, 'id' | 'professional_id' | 'weekday' | 'start_time' | 'duration_minutes' | 'starts_on' | 'ends_on'>): WeeklySeries => ({
    id: row.id, professionalId: row.professional_id, weekday: row.weekday, startTime: row.start_time,
    durationMinutes: row.duration_minutes, startsOn: row.starts_on, endsOn: row.ends_on,
});
const localDate = (now: number, timeZone: string) => {
    const parts = zonedParts(now, timeZone);
    return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
};

type AppointmentRow = {
    id: string; lead_id: string | null; conversation_id: string | null; provider: string; external_id: string;
    service_name: string; professional_name: string; professional_id?: string | null; starts_at: string; ends_at: string; status: 'confirmed' | 'cancelled'; booked_by_type: 'user' | 'agent';
    reminder_status: 'sending' | 'sent' | 'failed' | null; contact_confirmed_at: string | null;
    service_id?: string | null; attendance?: 'attended' | 'no_show' | null;
    modality?: string | null; unit?: string | null; place?: string | null; room_id?: string | null; series_id?: string | null;
    cancel_reason?: string | null; no_show_reason?: string | null;
};
const COLUMNS = 'id,lead_id,conversation_id,provider,external_id,service_id,service_name,professional_name,professional_id,starts_at,ends_at,status,booked_by_type,reminder_status,contact_confirmed_at,attendance,modality,unit,place,room_id,series_id,cancel_reason,no_show_reason';

const view = (row: AppointmentRow): AppointmentView => ({
    id: row.id, start: row.starts_at, end: row.ends_at, serviceName: row.service_name, professionalName: row.professional_name, professionalId: row.professional_id ?? null,
    status: row.status, isSimulated: row.provider === 'simulated', bookedBy: row.booked_by_type,
    reminder: row.reminder_status === 'sent' || row.reminder_status === 'failed' ? row.reminder_status : null,
    contactConfirmed: Boolean(row.contact_confirmed_at),
    attendance: row.attendance === 'attended' || row.attendance === 'no_show' ? row.attendance : null,
    modality: isAppointmentModality(row.modality) ? row.modality : null,
    unit: row.unit ?? null,
    place: isAppointmentPlace(row.place) ? row.place : null,
    roomId: row.room_id ?? null,
    seriesId: row.series_id ?? null,
    cancelReason: row.status === 'cancelled' ? cleanCancelReason(row.cancel_reason) : null,
    noShowReason: row.attendance === 'no_show' ? cleanNoShowReason(row.no_show_reason) : null,
});

export type BookingActor = { type: 'user'; userId: string } | { type: 'agent' };
/** Who cancelled: a team member, the assistant on WhatsApp or the system (payment rule). */
export type CancelActor = BookingActor | { type: 'system' };
export type BookingResult = { ok: true; appointment: AppointmentView; slot: Slot; timeZone: string; leadMoved: boolean; paymentNote: string | null; charges?: RebuildResult } | { ok: false; message: string };

/**
 * Agenda of an organization. The admin client bypasses RLS, so every
 * statement is keyed by organization; callers check permissions first.
 */
export class SchedulingService {
    static async settings(organizationId: string): Promise<SchedulingSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('value')
            .eq('key', SCHEDULING_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        if (error) throw new Error('Não foi possível carregar a configuração da agenda.');
        return sanitizeSchedulingSettings(!data ? null : data.value);
    }

    static async saveSettings(organizationId: string, input: unknown): Promise<SchedulingSettings> {
        const value = sanitizeSchedulingSettings(input);
        const supabase = createAdminClient();
        const { error } = await supabase.from('app_settings').upsert({
            key: SCHEDULING_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) throw new Error('Não foi possível salvar a agenda.');
        return value;
    }

    /** Free slots of a service; never throws. */
    static async search(organizationId: string, query: { serviceId: string; professionalId?: string | null; limit?: number; kind?: SlotKind | null; includeRoomFull?: boolean; place?: SessionPlace; newPatient?: boolean }, known?: SchedulingSettings):
        Promise<{ ok: true; slots: Slot[]; settings: SchedulingSettings } | { ok: false; message: string }> {
        const settings = known ?? await SchedulingService.settings(organizationId);
        const provider = providerFor(settings);
        if (!provider) return { ok: false, message: 'A agenda não está ligada. Veja em Configurações, Agenda.' };
        if (!providerReady(provider)) return { ok: false, message: CLINICA_TOTAL_NOT_CONNECTED };
        if (!settings.services.some((service) => service.id === query.serviceId)) return { ok: false, message: 'Serviço não encontrado.' };
        const now = Date.now();
        try {
            const from = new Date(now).toISOString();
            const to = new Date(now + (settings.horizonDays + 1) * 86_400_000).toISOString();
            const [busy, series, blocks, roomBusy] = await Promise.all([
                provider.busy(organizationId, from, to),
                SchedulingService.activeSeries(organizationId, settings.timeZone, now),
                // A period the professional closed is never offered, by the team or by the assistant.
                AgendaBlockService.between(organizationId, from, to),
                settings.rooms.length && agendaIsLocal(settings.provider) ? localRoomBusy(organizationId, from, to) : Promise.resolve([] as RoomBusy[]),
            ]);
            return { ok: true, settings, slots: availableSlots(settings, { ...query, busy: [...busy, ...blocksAsBusy(blocks)], roomBusy, series, now, limit: query.limit ?? SCHEDULING_LIMITS.slots }) };
        } catch {
            return { ok: false, message: 'A agenda não respondeu agora. Tente de novo.' };
        }
    }

    /** A patient with no session yet: nothing booked for the lead, or only cancelled sessions. */
    static async isNewPatient(organizationId: string, leadId: string | null): Promise<boolean> {
        if (!leadId) return false;
        const { data, error } = await createAdminClient().from('appointments').select('id')
            .eq('organization_id', organizationId).eq('lead_id', leadId).neq('status', 'cancelled').limit(1);
        // When unsure, the patient is treated as a return: no extra notice, no turns.
        return !error && !(data && data.length);
    }

    /**
     * When each professional last received a new patient: the first session ever
     * booked for a lead counts as a turn of whoever got it. Derived from the
     * sessions, so there is nothing else to keep in step.
     */
    static async newPatientTurns(organizationId: string): Promise<Map<string, string>> {
        const turns = new Map<string, string>();
        const { data, error } = await createAdminClient().from('appointments').select('lead_id,professional_id,created_at')
            .eq('organization_id', organizationId).not('lead_id', 'is', null).not('professional_id', 'is', null)
            .order('created_at', { ascending: false }).limit(5000);
        if (error) return turns;
        const rows = (data || []) as { lead_id: string; professional_id: string; created_at: string }[];
        const seen = new Set<string>();
        // Oldest first: the first row of a lead is the one that was a new patient.
        for (let index = rows.length - 1; index >= 0; index--) {
            const row = rows[index];
            if (seen.has(row.lead_id)) continue;
            seen.add(row.lead_id);
            const current = turns.get(row.professional_id);
            if (!current || row.created_at > current) turns.set(row.professional_id, row.created_at);
        }
        return turns;
    }

    /** What a new patient is shown: the times of the qualified professionals, taken in turns. */
    static async offerForNewPatient(organizationId: string, settings: SchedulingSettings, slots: Slot[]): Promise<Slot[]> {
        const ids = Array.from(new Set(slots.map((slot) => slot.professionalId)));
        if (ids.length < 2) return slots.slice(0, settings.offerSize);
        const order = rotationOrder(ids, await SchedulingService.newPatientTurns(organizationId));
        return rotationOffer(slots, order, { size: settings.offerSize, windowDays: settings.rotationWindowDays });
    }

    /**
     * Books a slot that is still free right now. The slot is looked up again
     * from the agenda, so a reference can never invent a time. On success the
     * lead moves to the scheduled stage when the funnel has it and the lead
     * is still in an open stage.
     */
    static async book(organizationId: string, input: { serviceId: string; slotRef: string; leadId: string; conversationId?: string | null; actor: BookingActor; modality?: AppointmentModality | null; place?: AppointmentPlace | null; roomId?: string | null },
        move?: { originalId: string; reason: string | null; confirmation?: ChangeConfirmation }): Promise<BookingResult> {
        const parsed = parseSlotRef(input.slotRef);
        if (!parsed) return { ok: false, message: 'Horário inválido.' };
        const supabase = createAdminClient();
        const { data: lead } = await supabase.from('leads').select('id,status,unit')
            .eq('id', input.leadId).eq('organization_id', organizationId).maybeSingle();
        if (!lead) return { ok: false, message: 'Lead não encontrado.' };
        const leadUnit = typeof (lead as { unit?: unknown }).unit === 'string' ? ((lead as { unit: string }).unit.trim().slice(0, SCHEDULING_LIMITS.name) || null) : null;
        let simulatedConversation = false;
        if (input.conversationId) {
            const { data: conversation } = await supabase.from('omnichannel_conversations').select('id,is_simulated')
                .eq('id', input.conversationId).eq('organization_id', organizationId).eq('lead_id', input.leadId).maybeSingle();
            if (!conversation) return { ok: false, message: 'Conversa não encontrada.' };
            simulatedConversation = Boolean((conversation as { is_simulated: boolean }).is_simulated);
        }
        // A moved session stays online / in the same place; a new one follows what was chosen.
        let effective: { modality: string | null; place: string | null } = { modality: input.modality ?? null, place: input.place ?? null };
        if (move) {
            const { data: originalRow } = await supabase.from('appointments').select('modality,place').eq('id', move.originalId).eq('organization_id', organizationId).maybeSingle();
            const original = originalRow as { modality: string | null; place: string | null } | null;
            if (original) effective = { modality: original.modality, place: original.place };
        }
        // A patient with no session yet needs the longer notice, even when the slot was offered earlier.
        const newPatient = !move && await SchedulingService.isNewPatient(organizationId, input.leadId);
        const found = await SchedulingService.search(organizationId, { serviceId: input.serviceId, professionalId: parsed.professionalId, limit: 200, includeRoomFull: true, place: sessionPlaceOf(effective.modality, effective.place), newPatient });
        if (!found.ok) return found;
        const slot = found.slots.find((item) => item.ref === input.slotRef);
        if (!slot) return { ok: false, message: 'Este horário não está mais livre. Escolha outro.' };
        // In-person sessions at the clinic need a free room; online and the professional's office do not.
        const professional = found.settings.professionals.find((item) => item.id === slot.professionalId);
        const chosenRoom = await SchedulingService.assignRoom(organizationId, found.settings, professional ?? null, slot, leadUnit, { modality: effective.modality as AppointmentModality | null, place: effective.place as AppointmentPlace | null, roomId: input.roomId });
        if (!chosenRoom.ok) return chosenRoom;
        const provider = providerFor(found.settings)!;
        // A simulated booking must never reach a real contact or a real lead's journey.
        if (provider.simulated && !simulatedConversation) {
            return { ok: false, message: 'A agenda simulada só agenda em conversas simuladas. Contatos reais dependem da agenda oficial.' };
        }

        let externalId: string;
        try { ({ externalId } = await provider.book(organizationId, slot)); } catch {
            return { ok: false, message: 'A agenda não confirmou o horário. Nada foi marcado.' };
        }
        const booking = {
            lead_id: input.leadId, conversation_id: input.conversationId || null,
            provider: provider.id, external_id: externalId, service_id: slot.serviceId, service_name: slot.serviceName,
            professional_id: slot.professionalId, professional_name: slot.professionalName, starts_at: slot.start, ends_at: slot.end,
            booked_by_type: input.actor.type, booked_by: input.actor.type === 'user' ? input.actor.userId : null,
            modality: isAppointmentModality(input.modality) ? input.modality : null, unit: chosenRoom.room?.unit ?? leadUnit, room_id: chosenRoom.room?.id ?? null,
            place: input.modality !== 'online' && isAppointmentPlace(input.place) ? input.place : null,
        };
        let row: AppointmentRow;
        let charges: RebuildResult | undefined;
        if (move) {
            // The replacement keeps where the original session was held.
            const { data: original } = await supabase.from('appointments').select('place').eq('id', move.originalId).eq('organization_id', organizationId).maybeSingle();
            const result = await PaymentService.recordCancellation(organizationId, move.originalId, input.leadId,
                input.actor, move.reason, move.confirmation, null, booking);
            if (!result.ok) {
                // The agenda holds the new time but nothing was recorded: release it.
                if (!provider.simulated) await provider.cancel(organizationId, externalId).catch(() => undefined);
                return result;
            }
            row = result.replacement as AppointmentRow;
            charges = result.charges;
            const originalPlace = (original as { place?: string | null } | null)?.place;
            if (isAppointmentPlace(originalPlace) && row.id) {
                await supabase.from('appointments').update({ place: originalPlace }).eq('id', row.id).eq('organization_id', organizationId);
                row.place = originalPlace;
            }
            if (chosenRoom.room && row.id) {
                // The replacement RPC does not know rooms: record it right after.
                await supabase.from('appointments').update({ room_id: chosenRoom.room.id }).eq('id', row.id).eq('organization_id', organizationId);
                row.room_id = chosenRoom.room.id;
            }
        } else {
            const { data, error } = await supabase.from('appointments').insert([{ ...booking, organization_id: organizationId }]).select(COLUMNS).single();
            if (error || !data) {
                if (!provider.simulated) await provider.cancel(organizationId, externalId).catch(() => undefined);
                return { ok: false, message: error?.code === '23505' ? 'Este horário acabou de ser ocupado. Escolha outro.' : 'Não foi possível registrar o agendamento.' };
            }
            row = data as AppointmentRow;
        }
        const appointment = view(row);
        const leadMoved = await SchedulingService.moveLead(organizationId, lead as { id: string; status: string }, input.actor);
        await WaitlistService.markBooked(organizationId, input.leadId).catch(() => undefined);
        // The time is no longer free: an open offer of it is over.
        await WaitlistOfferService.slotTaken(organizationId, slot.professionalId, slot.start);
        // The booked service fills the lead's interest when nobody set one.
        await supabase.from('leads').update({ interest: slot.serviceName })
            .eq('id', input.leadId).eq('organization_id', organizationId).or('interest.is.null,interest.eq.');
        // First appointment paid in advance (Configurações → Pagamento): it waits for payment until the deadline.
        const paymentNote = await PaymentService.afterBooking(organizationId, appointment, input.leadId, found.settings.timeZone).catch(() => null);
        if (paymentNote) { appointment.payment = 'pending'; }
        if (input.conversationId) {
            await supabase.from('omnichannel_messages').insert([{
                organization_id: organizationId, conversation_id: input.conversationId, direction: 'outbound', sender_type: 'system',
                content: appointmentLine('booked', appointment, found.settings.timeZone, provider.simulated, input.actor.type === 'agent')
                    + (paymentNote ? ' Aguardando pagamento antecipado.' : ''),
            }]);
        }
        // The professional's phone hears about it now, not on the next scheduled check.
        queueAgendaAlertCheck(organizationId, { soon: true });
        return { ok: true, appointment, slot, timeZone: found.settings.timeZone, leadMoved, paymentNote, charges };
    }

    private static async moveLead(organizationId: string, lead: { id: string; status: string }, actor: BookingActor): Promise<boolean> {
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const target = LEAD_STATUS_EVALUATION_SCHEDULED;
        if (!isLeadStageKey(funnel, target) || lead.status === target || leadStageKind(funnel, lead.status) !== 'open') return false;
        const order = funnel.stages.map((stage) => stage.key);
        if (order.indexOf(lead.status) > order.indexOf(target)) return false;
        const supabase = createAdminClient();
        const { error } = await supabase.from('leads').update({ status: target })
            .eq('id', lead.id).eq('organization_id', organizationId).eq('status', lead.status);
        if (error) return false;
        await LeadService.recordEvent(organizationId, lead.id, {
            kind: 'stage', fromStatus: lead.status, toStatus: target,
            actorType: actor.type === 'agent' ? 'agent' : 'user', actorId: actor.type === 'user' ? actor.userId : null,
        });
        return true;
    }

    static async forLead(organizationId: string, leadId: string): Promise<AppointmentView[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointments').select(COLUMNS)
            .eq('organization_id', organizationId).eq('lead_id', leadId).order('starts_at', { ascending: false }).limit(50);
        if (error) throw new Error('Não foi possível carregar os agendamentos.');
        return PaymentService.decorate(organizationId, ((data || []) as AppointmentRow[]).map(view));
    }

    /** Every appointment of one lead with its dates, for the lead's timeline. */
    static async historyForLead(organizationId: string, leadId: string): Promise<LeadTimelineAppointment[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointments')
            .select('id,service_name,professional_name,starts_at,status,booked_by_type,created_at,cancelled_at,attendance,attendance_at,rescheduled_from')
            .eq('organization_id', organizationId).eq('lead_id', leadId).order('created_at', { ascending: false }).limit(100);
        if (error) throw new Error('Não foi possível carregar os agendamentos.');
        return (data || []) as LeadTimelineAppointment[];
    }

    /** Lead and attendance of the appointments of these leads, for the indicators. */
    static async attendanceOf(organizationId: string, leadIds: string[]): Promise<Array<{ lead_id: string | null; attendance: string | null }>> {
        const supabase = createAdminClient();
        const rows: Array<{ lead_id: string | null; attendance: string | null }> = [];
        for (let index = 0; index < leadIds.length; index += 200) {
            const { data, error } = await supabase.from('appointments').select('lead_id,attendance')
                .eq('organization_id', organizationId).in('lead_id', leadIds.slice(index, index + 200)).limit(5000);
            if (error) throw new Error('Não foi possível carregar os agendamentos.');
            rows.push(...((data || []) as typeof rows));
        }
        return rows;
    }

    /** Appointments that start inside [from, to), with the lead's name, for the day overview. */
    static async between(organizationId: string, from: string, to: string, professionalIds?: string[]): Promise<Array<AppointmentView & { leadId: string | null; leadName: string | null }>> {
        const supabase = createAdminClient();
        if (professionalIds && !professionalIds.length) return [];
        let query = supabase.from('appointments').select(COLUMNS)
            .eq('organization_id', organizationId).gte('starts_at', from).lt('starts_at', to);
        if (professionalIds) query = query.in('professional_id', professionalIds);
        const { data, error } = await query.order('starts_at', { ascending: true }).limit(300);
        if (error) throw new Error('Não foi possível carregar os agendamentos.');
        const rows = (data || []) as AppointmentRow[];
        const leadIds = Array.from(new Set(rows.map((row) => row.lead_id).filter(Boolean))) as string[];
        const names = new Map<string, string>();
        if (leadIds.length) {
            const { data: leads } = await supabase.from('leads').select('id,contact_name,company')
                .eq('organization_id', organizationId).in('id', leadIds);
            for (const lead of (leads || []) as { id: string; contact_name: string | null; company: string | null }[]) {
                names.set(lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Contato');
            }
        }
        return PaymentService.decorate(organizationId, rows.map((row) => ({ ...view(row), leadId: row.lead_id, leadName: row.lead_id ? names.get(row.lead_id) ?? null : null })));
    }

    /**
     * The agenda shown on screen. When the Clínica Total is the official
     * agenda and its key is saved, its appointments (and, when asked, its free
     * slots) are read from there, read-only; otherwise the CRM records, with
     * free time computed from the opening hours (free: null).
     */
    static async agendaBetween(organizationId: string, settings: SchedulingSettings, from: string, to: string,
        options: { professionalIds?: string[]; free?: boolean; now?: number } = {}):
        Promise<{ appointments: Array<AppointmentView & { leadId: string | null; leadName: string | null }>; free: FreeWindow[] | null; source: 'crm' | 'clinica_total'; truncated?: boolean; blocks: AgendaBlockView[] }> {
        // Periods closed by the professionals live in the CRM, whatever the official agenda.
        // Like the search, a read that fails is not hidden: closed time must not show as free.
        const blocks = options.free
            ? await AgendaBlockService.between(organizationId, from, to, { professionalIds: options.professionalIds })
            : [];
        if (settings.provider === 'clinica_total' && await ClinicaTotalService.connected(organizationId)) {
            const read = await ClinicaTotalService.agenda(organizationId, settings, from, to, options);
            return { appointments: read.appointments, free: options.free ? withoutBlocked(read.free, blocks) : null, source: 'clinica_total', truncated: read.truncated, blocks };
        }
        return { appointments: await SchedulingService.between(organizationId, from, to, options.professionalIds), free: null, source: 'crm', blocks };
    }

    /**
     * Cancels one appointment with its reason (one of the known reasons),
     * who cancelled and, from the assistant, what the person said (seen only
     * by administrators).
     */
    static async cancel(organizationId: string, appointmentId: string, reason: string,
        options: { by: CancelActor; leadId: string | null; decision?: ChangeConfirmation; note?: string | null }): Promise<{ ok: true; charged?: boolean; charges?: RebuildResult } | { ok: false; message: string }> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointments').select(COLUMNS)
            .eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        const row = data as AppointmentRow | null;
        if (!row) return { ok: false, message: 'Agendamento não encontrado.' };
        if (row.status === 'cancelled' || row.lead_id !== options.leadId) return { ok: false, message: 'Este horário mudou. Atualize a agenda.' };
        const local = row.provider === 'simulated' ? simulatedProvider : row.provider === 'crm' ? crmProvider : null;
        if (!local) return { ok: false, message: 'Cancele este horário na agenda oficial.' };
        try { await local.cancel(organizationId, row.external_id); } catch {
            return { ok: false, message: 'A agenda não confirmou o cancelamento.' };
        }
        const note = typeof options.note === 'string' ? options.note.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        const result = await PaymentService.recordCancellation(organizationId, appointmentId, row.lead_id, options.by,
            cleanCancelReason(reason), options.decision, note);
        if (!result.ok) return result;
        const { charged } = result;
        // The patient cancelled by themselves (through the assistant): the Recepção hears about it. The team's own cancellations do not alert the team.
        if (options.by.type === 'agent' && row.lead_id) await AlertService.tryRaise(organizationId, 'appointment_cancelled', { ref: appointmentId, leadId: row.lead_id });
        // The clinic's own rules about cancellations look at this patient now.
        queueAlertRuleCheck(organizationId, row.lead_id);
        if (row.conversation_id) {
            const settings = await SchedulingService.settings(organizationId).catch(() => null);
            if (!settings) return { ok: true, charged, charges: result.charges };
            await supabase.from('omnichannel_messages').insert([{
                organization_id: organizationId, conversation_id: row.conversation_id, direction: 'outbound', sender_type: 'system',
                content: appointmentLine('cancelled', view(row), settings.timeZone, row.provider === 'simulated'),
            }]);
        }
        // The professional's phone hears about it now, not on the next scheduled check.
        queueAgendaAlertCheck(organizationId, { soon: true });
        return { ok: true, charged, charges: result.charges };
    }

    /**
     * The team marks whether the person came (or clears the mark). Only
     * confirmed appointments that already started. When the person came to
     * the scheduled evaluation, the lead moves on to the funnel's final step
     * ("Em acompanhamento" at clinics); a no-show stays put, recorded.
     */
    static async markAttendance(organizationId: string, appointmentId: string, attendance: AppointmentAttendance | null, userId: string, now = Date.now()):
        Promise<{ ok: true; leadMoved: boolean; charges?: RebuildResult } | { ok: false; message: string }> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointments').select(COLUMNS)
            .eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        const row = data as AppointmentRow | null;
        if (!row) return { ok: false, message: 'Agendamento não encontrado.' };
        if (!canMarkAttendance({ status: row.status, start: row.starts_at }, now)) return { ok: false, message: 'Só dá para marcar presença depois do início de um horário confirmado.' };
        const at = new Date(now).toISOString();
        const since = Date.now();
        const { data: saved, error } = await retryOnCreditLock(() => supabase.from('appointments').update({
            attendance, attendance_at: attendance ? at : null, attendance_by: attendance ? userId : null, updated_at: at,
        }).eq('id', appointmentId).eq('organization_id', organizationId).eq('status', 'confirmed').select('id').maybeSingle());
        if (error || !saved) return { ok: false, message: 'Não foi possível registrar a presença.' };

        let leadMoved = false;
        if (attendance === 'attended' && row.lead_id) {
            const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
            const won = funnel.stages.find((stage) => stage.kind === 'won');
            const { data: lead } = await supabase.from('leads').select('status')
                .eq('id', row.lead_id).eq('organization_id', organizationId).maybeSingle();
            const status = (lead as { status: string | null } | null)?.status ?? null;
            if (won && status && leadStageKeyFor(funnel, status) === LEAD_STATUS_EVALUATION_SCHEDULED) {
                const moved = await supabase.from('leads').update({ status: won.key })
                    .eq('id', row.lead_id).eq('organization_id', organizationId).eq('status', status).select('id');
                if (!moved.error && moved.data?.length) {
                    leadMoved = true;
                    await LeadService.recordEvent(organizationId, row.lead_id, { kind: 'stage', fromStatus: status, toStatus: won.key, actorId: userId });
                }
            }
        }
        // Undoing "Veio" puts the person back in the evaluation step, only when that marking was the last move of the journey.
        if (row.attendance === 'attended' && attendance !== 'attended' && row.lead_id) {
            leadMoved = await SchedulingService.undoAttendedMove(organizationId, row.lead_id, userId).catch(() => false);
        }
        // The Recepção hears about a miss; undoing the mark closes that alert.
        if (row.lead_id && attendance !== row.attendance) {
            if (attendance === 'no_show') await AlertService.tryRaise(organizationId, 'appointment_missed', { ref: appointmentId, leadId: row.lead_id });
            else if (row.attendance === 'no_show') await AlertService.tryResolve(organizationId, 'appointment_missed', [appointmentId]);
        }
        // ...and the clinic's own rules about missed sessions look at this patient now.
        if (row.lead_id && attendance !== row.attendance) queueAlertRuleCheck(organizationId, row.lead_id);
        // A miss leaves a call task for the person's owner (or whoever marked it); undoing the miss removes it while still open.
        if (row.lead_id && attendance !== row.attendance && (attendance === 'no_show' || row.attendance === 'no_show')) {
            await SchedulingService.syncNoShowTask(organizationId, row, attendance === 'no_show', userId, now).catch(() => undefined);
        }
        if (row.conversation_id) {
            const settings = await SchedulingService.settings(organizationId);
            await supabase.from('omnichannel_messages').insert([{
                organization_id: organizationId, conversation_id: row.conversation_id, direction: 'outbound', sender_type: 'system',
                content: attendanceLine(attendance, view(row), settings.timeZone),
            }]);
        }
        // A charge that included this consultation was replaced by the database; issue the rest again.
        const charges = await MonthlyBillingPreviewService.rebuildReplaced(organizationId, since);
        return { ok: true, leadMoved, ...(charges.rebuilt || charges.pending || charges.unavailable ? { charges } : {}) };
    }

    /**
     * Online or in person, and the unit, of an appointment (or cleared).
     * Callers check who may change it; a unit must be one of the names the
     * organization lists, checked by the caller.
     */
    static async setDetails(organizationId: string, appointmentId: string, details: { modality?: AppointmentModality | null; unit?: string | null; place?: AppointmentPlace | null }, professionalIds?: string[]):
        Promise<{ ok: true } | { ok: false; message: string }> {
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (details.modality !== undefined) {
            if (details.modality !== null && !isAppointmentModality(details.modality)) return { ok: false, message: 'Opção inválida.' };
            patch.modality = details.modality;
        }
        if (details.place !== undefined) {
            if (details.place !== null && !isAppointmentPlace(details.place)) return { ok: false, message: 'Opção inválida.' };
            patch.place = details.place;
        }
        if (details.unit !== undefined) {
            const unit = typeof details.unit === 'string' ? details.unit.replace(/\s+/g, ' ').trim().slice(0, SCHEDULING_LIMITS.name) : '';
            patch.unit = unit || null;
        }
        const supabase = createAdminClient();
        let query = supabase.from('appointments').update(patch).eq('id', appointmentId).eq('organization_id', organizationId);
        if (professionalIds) query = query.in('professional_id', professionalIds);
        const { data, error } = await query.select('id');
        if (error) return { ok: false, message: 'Não foi possível salvar.' };
        if (!data?.length) return { ok: false, message: 'Agendamento não encontrado.' };
        return { ok: true };
    }

    /**
     * The room of a session being booked: the one asked for (when free and allowed) or the first free one.
     * No room is needed online, at the professional's office, or where the units have no rooms registered.
     */
    private static async assignRoom(organizationId: string, settings: SchedulingSettings, professional: SchedulingProfessional | null, slot: Slot, unitHint: string | null,
        input: { modality?: AppointmentModality | null; place?: AppointmentPlace | null; roomId?: string | null }):
        Promise<{ ok: true; room: ClinicRoom | null } | { ok: false; message: string }> {
        if (!professional || !needsRoom(input.modality, input.place)) return { ok: true, room: null };
        const plan = roomPlan(settings, professional, slot.serviceId, unitHint);
        if (!plan.constrained) return { ok: true, room: null };
        let busy: RoomBusy[];
        try { busy = await localRoomBusy(organizationId, slot.start, slot.end); } catch { return { ok: false, message: 'A agenda não respondeu agora. Tente de novo.' }; }
        const start = Date.parse(slot.start);
        const end = Date.parse(slot.end);
        const wanted = input.roomId ? plan.rooms.find((room) => room.id === input.roomId) : null;
        if (input.roomId && !wanted) return { ok: false, message: 'Esta sala não atende este serviço ou unidade.' };
        const room = wanted ? pickRoom([wanted], busy, start, end) : pickRoom(plan.rooms, busy, start, end);
        if (!room) return { ok: false, message: wanted ? 'Esta sala já está ocupada neste horário.' : 'Sem sala livre neste horário. Escolha outro horário, ou marque online ou no consultório do profissional.' };
        return { ok: true, room };
    }

    /** Moves a confirmed session to another room (free, active, allowed for the service). */
    static async changeRoom(organizationId: string, appointmentId: string, roomId: string | null): Promise<{ ok: true } | { ok: false; message: string }> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointments').select('id,service_id,professional_id,starts_at,ends_at,status')
            .eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        const row = data as { id: string; service_id: string | null; professional_id: string | null; starts_at: string; ends_at: string; status: string } | null;
        if (!row || row.status !== 'confirmed') return { ok: false, message: 'Agendamento não encontrado.' };
        if (roomId === null) {
            const { error } = await supabase.from('appointments').update({ room_id: null, updated_at: new Date().toISOString() }).eq('id', appointmentId).eq('organization_id', organizationId);
            return error ? { ok: false, message: 'Não foi possível salvar.' } : { ok: true };
        }
        const settings = await SchedulingService.settings(organizationId);
        const room = settings.rooms.find((item) => item.id === roomId);
        if (!room || !room.active || (room.serviceIds.length && (!row.service_id || !room.serviceIds.includes(row.service_id)))) return { ok: false, message: 'Esta sala não atende este serviço.' };
        let busy: RoomBusy[];
        try { busy = (await localRoomBusy(organizationId, row.starts_at, row.ends_at)).filter((item) => item.roomId === roomId); } catch { return { ok: false, message: 'A agenda não respondeu agora. Tente de novo.' }; }
        // The session's own booking does not count against itself.
        const { data: own } = await supabase.from('appointments').select('room_id').eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        const ownRoom = (own as { room_id: string | null } | null)?.room_id;
        if (ownRoom !== roomId && pickRoom([room], busy, Date.parse(row.starts_at), Date.parse(row.ends_at)) === null) return { ok: false, message: 'Esta sala já está ocupada neste horário.' };
        const { error } = await supabase.from('appointments').update({ room_id: roomId, unit: room.unit, updated_at: new Date().toISOString() }).eq('id', appointmentId).eq('organization_id', organizationId);
        if (error) return { ok: false, message: error.code === '23505' ? 'Esta sala acabou de ser ocupada.' : 'Não foi possível salvar.' };
        return { ok: true };
    }

    /** One appointment's professional, to check who may act on it. */
    static async professionalOf(organizationId: string, appointmentId: string): Promise<string | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointments').select('professional_id')
            .eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        return (data as { professional_id: string } | null)?.professional_id ?? null;
    }

    private static async undoAttendedMove(organizationId: string, leadId: string, userId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const won = funnel.stages.find((stage) => stage.kind === 'won');
        if (!won) return false;
        const [{ data: lead }, { data: events }] = await Promise.all([
            supabase.from('leads').select('status').eq('id', leadId).eq('organization_id', organizationId).maybeSingle(),
            supabase.from('lead_events').select('from_status,to_status').eq('organization_id', organizationId).eq('lead_id', leadId)
                .eq('kind', 'stage').order('created_at', { ascending: false }).limit(1),
        ]);
        const status = (lead as { status: string | null } | null)?.status ?? null;
        const last = ((events || []) as { from_status: string | null; to_status: string | null }[])[0];
        if (!status || status !== won.key || !last || last.to_status !== status || !last.from_status) return false;
        if (leadStageKeyFor(funnel, last.from_status) !== LEAD_STATUS_EVALUATION_SCHEDULED) return false;
        const moved = await supabase.from('leads').update({ status: last.from_status })
            .eq('id', leadId).eq('organization_id', organizationId).eq('status', status).select('id');
        if (moved.error || !moved.data?.length) return false;
        await LeadService.recordEvent(organizationId, leadId, { kind: 'stage', fromStatus: status, toStatus: last.from_status, actorId: userId });
        return true;
    }

    private static async syncNoShowTask(organizationId: string, row: AppointmentRow, missed: boolean, userId: string, now: number) {
        if (!row.lead_id) return;
        const supabase = createAdminClient();
        const settings = await SchedulingService.settings(organizationId);
        const title = noShowTaskTitle(row.starts_at, settings.timeZone);
        if (!missed) {
            await supabase.from('activities').delete()
                .eq('organization_id', organizationId).eq('lead_id', row.lead_id).eq('title', title).eq('status', 'pending').eq('source', 'automation');
            return;
        }
        const { data: existing } = await supabase.from('activities').select('id')
            .eq('organization_id', organizationId).eq('lead_id', row.lead_id).eq('title', title).eq('status', 'pending').limit(1);
        if (existing?.length) return;
        const { data: lead } = await supabase.from('leads').select('owner_id').eq('id', row.lead_id).eq('organization_id', organizationId).maybeSingle();
        const at = new Date(now).toISOString();
        await supabase.from('activities').insert([{
            title, type: 'task', status: 'pending', priority: 'high', "dueDate": nextLocalDate(now, settings.timeZone),
            "assignedTo": (lead as { owner_id: string | null } | null)?.owner_id || userId, lead_id: row.lead_id,
            organization_id: organizationId, source: 'automation', created_at: at, updated_at: at,
        }]);
    }

    /**
     * Rows for the indicators: appointments that started since `from` (all
     * when null) up to now, cancellations made since `from` whatever their
     * date, and the new times that replaced them in a reschedule. Paged.
     */
    static async reportRows(organizationId: string, from: string | null, now = Date.now()): Promise<AgendaReportAppointment[]> {
        const supabase = createAdminClient();
        const fields = 'id,professional_id,professional_name,starts_at,status,attendance,cancel_reason,cancelled_at,rescheduled_from';
        const rows = new Map<string, AgendaReportAppointment>();
        const page = 1000;
        for (const kind of ['visits', 'cancellations'] as const) {
            for (let offset = 0; offset < 5000; offset += page) {
                let query = supabase.from('appointments').select(fields).eq('organization_id', organizationId);
                if (kind === 'visits') {
                    query = query.lte('starts_at', new Date(now).toISOString());
                    if (from) query = query.gte('starts_at', from);
                } else {
                    query = query.eq('status', 'cancelled');
                    if (from) query = query.gte('cancelled_at', from);
                }
                const { data, error } = await query.order('starts_at', { ascending: false }).range(offset, offset + page - 1);
                if (error) throw new Error('Não foi possível carregar os agendamentos.');
                for (const row of (data || []) as AgendaReportAppointment[]) rows.set(row.id, row);
                if (!data || data.length < page) break;
            }
        }
        const cancelled = Array.from(rows.values()).filter((row) => row.status === 'cancelled').map((row) => row.id);
        for (let index = 0; index < cancelled.length; index += 200) {
            const { data, error } = await supabase.from('appointments').select(fields)
                .eq('organization_id', organizationId).in('rescheduled_from', cancelled.slice(index, index + 200));
            if (error) throw new Error('Não foi possível carregar os agendamentos.');
            for (const row of (data || []) as AgendaReportAppointment[]) if (!rows.has(row.id)) rows.set(row.id, row);
        }
        return Array.from(rows.values());
    }

    /**
     * Moves a confirmed appointment to another free slot: the new one is
     * booked first (so the person never ends up without a time), linked to
     * the old one, and the old one is cancelled.
     */
    static async reschedule(organizationId: string, appointmentId: string, input: { serviceId: string; slotRef: string; actor: BookingActor; leadId: string; reason?: string | null; confirmation?: ChangeConfirmation }):
        Promise<BookingResult> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointments').select(COLUMNS)
            .eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        const old = data as AppointmentRow | null;
        if (!old || !old.lead_id || old.lead_id !== input.leadId) return { ok: false, message: 'Agendamento não encontrado.' };
        if (old.status !== 'confirmed') return { ok: false, message: 'Este horário já foi cancelado.' };
        return SchedulingService.book(organizationId, {
            serviceId: input.serviceId, slotRef: input.slotRef, leadId: old.lead_id, conversationId: old.conversation_id, actor: input.actor,
        }, { originalId: old.id, reason: input.reason ?? null, confirmation: input.confirmation });
    }

    /**
     * Scheduling tools for the assistant in one conversation, or null when it
     * may not book there: agenda off or incomplete, booking by the assistant
     * not allowed, no lead, or a simulated agenda on a real conversation.
     */
    static agentTools(organizationId: string, settings: SchedulingSettings, conversation: { id: string; leadId: string | null; isSimulated: boolean }): AgentTools | null {
        const provider = providerFor(settings);
        if (!providerReady(provider) || !settings.agentCanBook || !conversation.leadId || schedulingIssues(settings).length) return null;
        if (provider.simulated && !conversation.isSimulated) return null;
        const leadId = conversation.leadId;
        const serviceIds = settings.services.map((service) => service.id);
        const professionalIds = settings.professionals.map((professional) => professional.id);
        return {
            definitions: [
                {
                    name: AGENT_SCHEDULING_TOOLS.search,
                    description: 'Lista os próximos horários livres de um serviço, opcionalmente de um profissional. Cada horário tem uma ref para agendar.',
                    input_schema: {
                        type: 'object',
                        properties: {
                            servico_id: { type: 'string', enum: serviceIds, description: 'Serviço desejado.' },
                            profissional_id: { type: 'string', enum: professionalIds, description: 'Profissional preferido, se o contato tiver um.' },
                            modalidade: { type: 'string', enum: [...AGENT_MODALITIES], description: 'presencial (padrão) ou online, conforme o contato preferir.' },
                        },
                        required: ['servico_id'],
                    },
                },
                {
                    name: AGENT_SCHEDULING_TOOLS.book,
                    description: 'Agenda o horário que o contato confirmou, pela ref devolvida por buscar_horarios.',
                    input_schema: {
                        type: 'object',
                        properties: {
                            servico_id: { type: 'string', enum: serviceIds },
                            ref: { type: 'string', description: 'A ref exata do horário escolhido.' },
                            modalidade: { type: 'string', enum: [...AGENT_MODALITIES], description: 'A mesma modalidade usada em buscar_horarios.' },
                        },
                        required: ['servico_id', 'ref'],
                    },
                },
            ],
            async run(name, input) {
                const args = input && typeof input === 'object' ? input as Record<string, unknown> : {};
                const serviceId = typeof args.servico_id === 'string' ? args.servico_id : '';
                if (name === AGENT_SCHEDULING_TOOLS.search) {
                    const professionalId = typeof args.profissional_id === 'string' && professionalIds.includes(args.profissional_id) ? args.profissional_id : null;
                    const online = agentWantsOnline(args.modalidade);
                    const newPatient = await SchedulingService.isNewPatient(organizationId, leadId);
                    const found = await SchedulingService.search(organizationId, { serviceId, professionalId, limit: online || newPatient ? 200 : SCHEDULING_LIMITS.agentSlots, place: online ? 'online' : 'clinic', newPatient }, settings);
                    if (!found.ok) return { text: found.message, isError: true };
                    // Online only with who sets an online minimum age (the assistant confirms the patient's age).
                    const open = online ? found.slots.filter((slot) => settings.professionals.find((item) => item.id === slot.professionalId)?.onlineMinAge != null) : found.slots;
                    // A new patient sees the times of several professionals in turns; asking for one professional shows all of theirs.
                    const slots = newPatient && !professionalId ? await SchedulingService.offerForNewPatient(organizationId, settings, open) : open.slice(0, SCHEDULING_LIMITS.agentSlots);
                    return { text: slotsForAgent(slots, settings.timeZone, online) };
                }
                if (name === AGENT_SCHEDULING_TOOLS.book) {
                    const result = await SchedulingService.book(organizationId, {
                        serviceId, slotRef: typeof args.ref === 'string' ? args.ref : '', leadId, conversationId: conversation.id, actor: { type: 'agent' },
                        ...(agentWantsOnline(args.modalidade) ? { modality: 'online' as const } : { modality: 'in_person' as const, place: 'clinic' as const }),
                    });
                    return result.ok
                        ? { text: `Agendado: ${result.slot.serviceName} com ${result.slot.professionalName}, ${formatSlotTime(result.slot.start, result.timeZone)}.${result.paymentNote ? ` ${result.paymentNote} Envie essas instruções à pessoa.` : videoLinkFor(settings.professionals, result.appointment) ? ` Link da consulta online para enviar à pessoa: ${videoLinkFor(settings.professionals, result.appointment)}` : ''}` }
                        : { text: result.message, isError: true };
                }
                return { text: 'Ferramenta desconhecida.', isError: true };
            },
        };
    }

    /** The conversation facts that decide where booking is allowed. */
    static async conversation(organizationId: string, conversationId: string):
        Promise<{ id: string; leadId: string | null; isSimulated: boolean; channel: string; lastInboundAt: string | null } | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_conversations').select('id,lead_id,is_simulated,channel,last_inbound_at')
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        const row = data as { id: string; lead_id: string | null; is_simulated: boolean; channel: string; last_inbound_at: string | null } | null;
        return row ? { id: row.id, leadId: row.lead_id, isSimulated: Boolean(row.is_simulated), channel: row.channel, lastInboundAt: row.last_inbound_at } : null;
    }

    /**
     * Booking from the lead sheet: the lead of the organization and its latest
     * conversation, if any. A lead without conversation is a real person, so
     * the simulated agenda does not book it.
     */
    static async leadContext(organizationId: string, leadId: string):
        Promise<{ id: string | null; leadId: string; isSimulated: boolean; channel: string | null; lastInboundAt: string | null } | null> {
        const supabase = createAdminClient();
        const { data: lead } = await supabase.from('leads').select('id')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (!lead) return null;
        const { data } = await supabase.from('omnichannel_conversations').select('id,lead_id,is_simulated,channel,last_inbound_at')
            .eq('organization_id', organizationId).eq('lead_id', leadId)
            .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
        const row = data as { id: string; is_simulated: boolean; channel: string; last_inbound_at: string | null } | null;
        return { id: row?.id ?? null, leadId, isSimulated: Boolean(row?.is_simulated), channel: row?.channel ?? null, lastInboundAt: row?.last_inbound_at ?? null };
    }

    /** Why booking is not possible in a conversation, or null when it is. */
    static blockedReason(settings: SchedulingSettings, conversation: { leadId: string | null; isSimulated: boolean }): string | null {
        if (settings.provider === 'none') return 'A agenda não está ligada. Um administrador liga em Configurações, Agenda.';
        const issues = schedulingIssues(settings);
        if (issues.length) return `A agenda ainda não está pronta: ${issues.join(' ')}`;
        if (!conversation.leadId) return 'Esta conversa não tem lead ligado.';
        if (settings.provider === 'clinica_total') return CLINICA_TOTAL_NOT_CONNECTED;
        if (providerFor(settings)?.simulated && !conversation.isSimulated) return 'A agenda simulada só agenda contatos do simulador. Pessoas reais dependem da agenda oficial, conectada em Configurações, Agenda.';
        return null;
    }


    // ── Fixed weekly times ──────────────────────────────────────────────────

    /** Series still running today (no end, or ending today or later). Never throws: no series means every slot is "every week". */
    static async activeSeries(organizationId: string, timeZone: string, now = Date.now()): Promise<WeeklySeries[]> {
        const supabase = createAdminClient();
        const today = localDate(now, timeZone);
        const { data, error } = await supabase.from('appointment_series')
            .select('id,professional_id,weekday,start_time,duration_minutes,starts_on,ends_on')
            .eq('organization_id', organizationId).or(`ends_on.is.null,ends_on.gte.${today}`).limit(2000);
        if (error) return [];
        return ((data || []) as SeriesRow[]).map(seriesView);
    }

    /**
     * Books a slot as a fixed weekly time: the first date like any booking,
     * then the same weekday and hour for the following weeks. Weeks already
     * taken are skipped and returned, so the team can sort them out. Only the
     * agendas kept in the CRM hold series.
     */
    static async bookWeekly(organizationId: string, input: { serviceId: string; slotRef: string; leadId: string; conversationId?: string | null; actor: BookingActor; modality?: AppointmentModality | null; place?: AppointmentPlace | null; roomId?: string | null }, now = Date.now()):
        Promise<(Extract<BookingResult, { ok: true }> & { seriesId: string; skipped: string[] }) | { ok: false; message: string }> {
        const settings = await SchedulingService.settings(organizationId);
        if (!agendaIsLocal(settings.provider)) return { ok: false, message: 'Horário fixo só funciona com a agenda do CRM.' };
        const booked = await SchedulingService.book(organizationId, input);
        if (!booked.ok) return booked;
        const startLocal = zonedParts(Date.parse(booked.slot.start), settings.timeZone);
        const pad = (value: number) => String(value).padStart(2, '0');
        const startsOn = `${startLocal.year}-${pad(startLocal.month)}-${pad(startLocal.day)}`;
        const supabase = createAdminClient();
        const { data: series, error } = await supabase.from('appointment_series').insert([{
            organization_id: organizationId, lead_id: input.leadId, provider: settings.provider,
            service_id: booked.slot.serviceId, service_name: booked.slot.serviceName,
            professional_id: booked.slot.professionalId, professional_name: booked.slot.professionalName,
            weekday: new Date(Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day)).getUTCDay(),
            start_time: `${pad(startLocal.hour)}:${pad(startLocal.minute)}`,
            duration_minutes: Math.round((Date.parse(booked.slot.end) - Date.parse(booked.slot.start)) / 60_000),
            modality: booked.appointment.modality ?? null, unit: booked.appointment.unit ?? null, place: booked.appointment.place ?? null, room_id: booked.appointment.roomId ?? null,
            starts_on: startsOn, booked_until: startsOn,
            created_by: input.actor.type === 'user' ? input.actor.userId : null,
        }]).select('*').single();
        // The first date stays booked; without the series the team sees it as a single appointment.
        if (error || !series) return { ...booked, seriesId: '', skipped: [] };
        await supabase.from('appointments').update({ series_id: (series as SeriesRow).id })
            .eq('id', booked.appointment.id).eq('organization_id', organizationId);
        booked.appointment.seriesId = (series as SeriesRow).id;
        const extended = await SchedulingService.extendSeries(organizationId, series as SeriesRow, settings, now);
        return { ...booked, seriesId: (series as SeriesRow).id, skipped: extended.skipped };
    }

    /**
     * Books the dates of a series up to some weeks ahead of today. A week
     * whose time is already taken is skipped (it stays a conflict for the
     * team, never a double booking). Idempotent: runs daily.
     */
    static async extendSeries(organizationId: string, series: SeriesRow, settings: SchedulingSettings, now = Date.now()): Promise<{ booked: number; skipped: string[] }> {
        const supabase = createAdminClient();
        const timeZone = settings.timeZone;
        const today = localDate(now, timeZone);
        const horizon = weeklyDates(today, WEEKLY_SERIES_WEEKS_AHEAD + 1)[WEEKLY_SERIES_WEEKS_AHEAD];
        const last = series.booked_until ?? series.starts_on;
        const dates = weeklyDates(series.starts_on, 520)
            .filter((date) => date > last && date >= today && date <= horizon && (!series.ends_on || date <= series.ends_on));
        const skipped: string[] = [];
        let booked = 0;
        const [hour, minute] = series.start_time.split(':').map(Number);
        for (const date of dates) {
            const [year, month, day] = date.split('-').map(Number);
            const start = zonedTimeToUtc(year, month, day, hour, minute, timeZone);
            const end = start + series.duration_minutes * 60_000;
            const busy = await localBusy(organizationId, new Date(start).toISOString(), new Date(end).toISOString()).catch(() => null);
            if (!busy || busy.some((item) => item.professionalId === series.professional_id)) { skipped.push(date); continue; }
            // The professional closed this time: not booked, and the reception is told in the period's warning.
            const closed = await AgendaBlockService.between(organizationId, new Date(start).toISOString(), new Date(end).toISOString(), { professionalIds: [series.professional_id] }).catch(() => null);
            if (!closed) { skipped.push(date); continue; }
            if (closed.length) {
                skipped.push(date);
                const name = series.lead_id ? await SchedulingService.leadName(organizationId, series.lead_id) : null;
                await AgendaBlockService.addConflict(organizationId, closed[0].id, {
                    appointmentId: null, start: new Date(start).toISOString(), name: name ? `${name} (horário fixo, não marcado)` : 'Horário fixo, não marcado', leadId: series.lead_id,
                }).catch(() => undefined);
                continue;
            }
            // A fixed weekly time keeps its room when free, else another free one; with none free the date is left for the team.
            let roomId: string | null = null;
            let roomUnit: string | null = series.unit;
            if (needsRoom(series.modality, series.place)) {
                const professional = settings.professionals.find((item) => item.id === series.professional_id) ?? null;
                const plan = professional ? roomPlan(settings, professional, series.service_id, series.unit) : { constrained: false, rooms: [] };
                if (plan.constrained) {
                    const taken = await localRoomBusy(organizationId, new Date(start).toISOString(), new Date(end).toISOString()).catch(() => null);
                    const preferred = series.room_id ? plan.rooms.filter((room) => room.id === series.room_id) : [];
                    const room = taken ? pickRoom([...preferred, ...plan.rooms.filter((item) => !preferred.includes(item))], taken, start, end) : null;
                    if (!room) { skipped.push(date); continue; }
                    roomId = room.id; roomUnit = room.unit;
                }
            }
            const { error } = await supabase.from('appointments').insert([{
                organization_id: organizationId, lead_id: series.lead_id, provider: series.provider,
                external_id: `${series.provider === 'simulated' ? 'sim' : 'crm'}-${randomUUID()}`,
                service_id: series.service_id, service_name: series.service_name,
                professional_id: series.professional_id, professional_name: series.professional_name,
                starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
                booked_by_type: 'user', booked_by: series.created_by, modality: series.modality, unit: roomUnit, place: series.place, room_id: roomId, series_id: series.id,
            }]);
            if (error) skipped.push(date); else booked++;
        }
        if (dates.length) {
            await supabase.from('appointment_series').update({ booked_until: dates[dates.length - 1], updated_at: new Date().toISOString() })
                .eq('id', series.id).eq('organization_id', organizationId);
        }
        return { booked, skipped };
    }

    private static async leadName(organizationId: string, leadId: string): Promise<string | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('leads').select('contact_name,company').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        const row = data as { contact_name: string | null; company: string | null } | null;
        return row?.contact_name?.trim() || row?.company?.trim() || null;
    }

    /** Daily: every running series of every organization keeps its weeks booked ahead. */
    static async extendAllSeries(now = Date.now()): Promise<number> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointment_series').select('*').is('ends_on', null).limit(5000);
        if (error) return 0;
        const blocked = await OrganizationService.blockedIds(now);
        const zones = new Map<string, SchedulingSettings>();
        let booked = 0;
        for (const row of (data || []) as SeriesRow[]) {
            if (blocked.has(row.organization_id)) continue;
            if (!zones.has(row.organization_id)) zones.set(row.organization_id, await SchedulingService.settings(row.organization_id));
            booked += (await SchedulingService.extendSeries(row.organization_id, row, zones.get(row.organization_id)!, now).catch(() => ({ booked: 0 }))).booked;
        }
        return booked;
    }

    /** The series of an appointment, for the screens ("Toda terça às 16:00"). */
    static async seriesOf(organizationId: string, seriesIds: string[]): Promise<Map<string, WeeklySeries>> {
        const ids = [...new Set(seriesIds.filter(Boolean))];
        if (!ids.length) return new Map();
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointment_series')
            .select('id,professional_id,weekday,start_time,duration_minutes,starts_on,ends_on')
            .eq('organization_id', organizationId).in('id', ids);
        return new Map(((data || []) as SeriesRow[]).map((row) => [row.id, seriesView(row)]));
    }

    /**
     * Ends a fixed weekly time from today and frees it every week again. Each
     * future date follows the same rule as a single cancellation, decided in
     * one database transaction by the person who ended it: a date outside the
     * free period leaves without a charge, a date inside it is charged, and
     * paid dates stay for individual handling (credit or refund). Without
     * `expected` nothing changes and the decisions are returned for a
     * preview; with it, any difference from what was previewed aborts.
     */
    static async endSeries(organizationId: string, seriesId: string, userId: string, expected: Record<string, boolean> | null = null):
        Promise<{ ok: true; decisions: Record<string, boolean> } | { ok: false; message: string }> {
        const since = Date.now();
        // The dates that are about to become free (only when the end really happens, not on the preview).
        // A failed read only means no offer is raised: the series still ends.
        const freed = expected ? await SchedulingService.futureSeriesTimes(organizationId, seriesId, since).catch(() => []) : [];
        const { data, error } = await retryOnCreditLock(() => createAdminClient().rpc('end_appointment_series', {
            p_org: organizationId, p_series: seriesId, p_user: userId, p_expected: expected,
        }));
        if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
            const message = error?.message === 'SERIES_UNAVAILABLE' ? 'Horário fixo não encontrado ou já encerrado.'
                : error?.message === 'CHANGE_PREVIEW_EXPIRED' ? 'As datas ou a cobrança mudaram. Confira de novo antes de encerrar.'
                : error?.message === 'CHANGE_PIX_OPEN' ? 'Há um Pix aberto para uma das datas. Procure o Financeiro antes de encerrar.'
                : 'Não foi possível encerrar o horário fixo. Nada foi alterado.';
            return { ok: false, message };
        }
        if (expected) await MonthlyBillingPreviewService.rebuildReplaced(organizationId, since);
        queueAgendaAlertCheck(organizationId, { soon: true });
        if (freed.length) {
            const settings = await SchedulingService.settings(organizationId).catch(() => null);
            if (settings) {
                for (const item of freed) {
                    await WaitlistOfferService.offerFreedTime(organizationId, settings, {
                        professionalId: item.professional_id, start: item.starts_at, end: item.ends_at, serviceId: item.service_id, serviceName: item.service_name ?? '',
                        professionalName: item.professional_name ?? '', modality: item.modality, place: item.place,
                    }, item.lead_id).catch(() => 0);
                }
            }
        }
        return { ok: true, decisions: data as Record<string, boolean> };
    }

    /** The confirmed future dates of a fixed weekly time, with what a freed time needs to be offered. */
    private static async futureSeriesTimes(organizationId: string, seriesId: string, now: number) {
        const { data, error } = await createAdminClient().from('appointments')
            .select('professional_id,professional_name,service_id,service_name,starts_at,ends_at,modality,place,lead_id')
            .eq('organization_id', organizationId).eq('series_id', seriesId).eq('status', 'confirmed').gt('starts_at', new Date(now).toISOString())
            .order('starts_at', { ascending: true }).limit(60);
        if (error) throw new Error('read failed');
        return (data || []) as Array<{
            professional_id: string | null; professional_name: string | null; service_id: string | null; service_name: string | null;
            starts_at: string; ends_at: string | null; modality: string | null; place: string | null; lead_id: string | null;
        }>;
    }

    /** Series of a professional's own appointment, to check who may end it. */
    static async seriesProfessional(organizationId: string, seriesId: string): Promise<string | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointment_series').select('professional_id').eq('id', seriesId).eq('organization_id', organizationId).maybeSingle();
        return (data as { professional_id: string } | null)?.professional_id ?? null;
    }

    /**
     * Appointments for the attendance analysis: every start since `from`
     * (and after, so a reschedule finds its new time), optionally of some
     * patients only. The patient's own words from the assistant come only
     * when asked (administrators). Paged; at most 20,000 rows.
     */
    static async attendanceRows(organizationId: string, from: string, options: { leadIds?: string[]; withNotes?: boolean } = {}): Promise<AttendanceRow[]> {
        const supabase = createAdminClient();
        if (options.leadIds && !options.leadIds.length) return [];
        const fields = 'id,lead_id,professional_id,professional_name,starts_at,status,attendance,cancel_reason,cancelled_by_type,rescheduled_from,no_show_reason,unit,cancelled_at'
            + (options.withNotes ? ',cancel_note' : '');
        const rows: AttendanceRow[] = [];
        const page = 1000;
        for (let offset = 0; offset < 20_000; offset += page) {
            let query = supabase.from('appointments').select(fields).eq('organization_id', organizationId).gte('starts_at', from);
            if (options.leadIds) query = query.in('lead_id', options.leadIds.slice(0, 200));
            const { data, error } = await query.order('starts_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + page - 1);
            if (error) throw new Error('Não foi possível carregar os agendamentos.');
            rows.push(...((data || []) as unknown as AttendanceRow[]));
            if (!data || data.length < page) break;
        }
        return rows;
    }

    /** Appointments with their modality, for "Mudou para online"; loaded apart so the other alerts never depend on it. */
    static async modalityRows(organizationId: string, from: string, until: string, options: { leadIds?: string[] } = {}): Promise<ModalityRow[]> {
        const supabase = createAdminClient();
        if (options.leadIds && !options.leadIds.length) return [];
        const fields = 'id,lead_id,professional_id,professional_name,starts_at,status,attendance,cancel_reason,rescheduled_from,modality,modality_change_reason,modality_change_note,modality_change_at';
        const rows: ModalityRow[] = [];
        const page = 1000;
        let complete = false;
        for (let offset = 0; offset < 20_000; offset += page) {
            let query = supabase.from('appointments').select(fields).eq('organization_id', organizationId).gte('starts_at', from).lte('starts_at', until).not('lead_id', 'is', null);
            if (options.leadIds) query = query.in('lead_id', options.leadIds.slice(0, 200));
            const { data, error } = await query.order('starts_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + page - 1);
            if (error) throw new Error('Não foi possível carregar os agendamentos.');
            rows.push(...((data || []) as unknown as ModalityRow[]));
            if (!data || data.length < page) { complete = true; break; }
        }
        // Rows come oldest first: cutting at the limit would drop the newest sessions and misjudge the streak.
        if (!complete) throw new Error('Não foi possível carregar os agendamentos.');
        return rows;
    }

    /**
     * Why a patient who comes in person switched to online, kept on the first online session of the streak (or cleared).
     * The free-text note may carry health information: it is only written when `noteAccess` reaches the clinical notes of
     * the professional of that session (all, or the own professionals); for anyone else a saved note stays as it is.
     */
    static async setModalityChangeReason(organizationId: string, appointmentId: string, input: { reason: string | null; note?: string | null }, userId: string | null,
        options: { noteAccess?: SessionNoteAccess } = {}):
        Promise<{ ok: true } | { ok: false; message: string }> {
        const settings = await SchedulingService.settings(organizationId);
        const reason = input.reason === null ? null : settings.onlineSwitch.reasons.find((item) => item === input.reason) ?? null;
        if (input.reason !== null && !reason) return { ok: false, message: 'Motivo inválido.' };
        let note = reason && typeof input.note === 'string' ? input.note.replace(/\r\n?/g, '\n').trim().slice(0, 300) || null : null;
        let mayWriteNote = false;
        const supabase = createAdminClient();
        if (reason) {
            // A reason belongs to the first session of the patient's current online streak, not to any online session.
            const { data: target } = await supabase.from('appointments').select('lead_id')
                .eq('id', appointmentId).eq('organization_id', organizationId).eq('modality', 'online').maybeSingle();
            const leadId = (target as { lead_id: string | null } | null)?.lead_id;
            if (!leadId) return { ok: false, message: 'Sessão não encontrada.' };
            const now = Date.now();
            const rows = await SchedulingService.modalityRows(
                organizationId, new Date(now - ONLINE_SWITCH_RULES.lookbackDays * 86_400_000).toISOString(), new Date(now + ONLINE_SWITCH_RULES.aheadDays * 86_400_000).toISOString(), { leadIds: [leadId] },
            ).catch(() => null);
            if (!rows) return { ok: false, message: 'Não foi possível salvar o motivo.' };
            const streak = currentOnlineStreak(rows, now);
            if (streak?.appointmentId !== appointmentId) return { ok: false, message: 'A sequência de sessões online mudou. Atualize a tela e tente de novo.' };
            mayWriteNote = sessionNoteAccessCovers(options.noteAccess ?? { kind: 'none' }, streak.professionalId);
            if (!mayWriteNote) note = null;
        }
        const patch: Record<string, unknown> = {
            modality_change_reason: reason,
            modality_change_at: reason ? new Date().toISOString() : null, modality_change_by: reason ? userId : null,
            updated_at: new Date().toISOString(),
        };
        if (mayWriteNote || !reason) patch.modality_change_note = note;
        const { data, error } = await supabase.from('appointments').update(patch).eq('id', appointmentId).eq('organization_id', organizationId).eq('modality', 'online').select('id');
        if (error) return { ok: false, message: 'Não foi possível salvar o motivo.' };
        if (!data?.length) return { ok: false, message: 'Sessão não encontrada.' };
        return { ok: true };
    }

    /** Reason of a miss, chosen by the team after talking to the person (or cleared). */
    static async setNoShowReason(organizationId: string, appointmentId: string, reason: string | null): Promise<{ ok: true } | { ok: false; message: string }> {
        const clean = reason === null ? null : cleanNoShowReason(reason);
        if (reason !== null && !clean) return { ok: false, message: 'Motivo inválido.' };
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointments').update({ no_show_reason: clean, updated_at: new Date().toISOString() })
            .eq('id', appointmentId).eq('organization_id', organizationId).eq('attendance', 'no_show').select('id');
        if (error) return { ok: false, message: 'Não foi possível salvar o motivo.' };
        if (!data?.length) return { ok: false, message: 'Falta não encontrada.' };
        return { ok: true };
    }

    // ── Teleconsultation link ───────────────────────────────────────────────

    /**
     * Sends the professional's video room to the patient of an online appointment. When the CRM may not send it
     * (24-hour window, channel off), returns a wa.me draft for the team to send.
     */
    static async sendVideoLink(organizationId: string, userId: string, appointmentId: string):
        Promise<{ ok: true; mode: 'crm' } | { ok: true; mode: 'manual'; url: string; notice: string } | { ok: false; message: string }> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointments').select(COLUMNS).eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        const row = data as AppointmentRow | null;
        if (error || !row || row.status !== 'confirmed' || row.provider === 'simulated') return { ok: false, message: 'Agendamento não encontrado.' };
        const settings = await SchedulingService.settings(organizationId);
        const item = view(row);
        const videoUrl = videoLinkFor(settings.professionals, item);
        if (!videoUrl) return { ok: false, message: item.modality === 'online' ? 'Cadastre o link da sala no profissional, em Configurações da agenda.' : 'Esta consulta não é online.' };
        const text = videoLinkMessage(item, settings.timeZone, videoUrl);
        const conversationId = row.conversation_id ?? (row.lead_id ? await LeadService.latestConversationId(organizationId, row.lead_id).catch(() => null) : null);
        let notice = 'Este paciente não tem conversa no WhatsApp do CRM.';
        if (conversationId) {
            const sent = await WhatsAppService.sendTeamReply(organizationId, conversationId, userId, text);
            if (sent.ok) return { ok: true, mode: 'crm' };
            notice = sent.message;
        }
        const { data: lead } = row.lead_id
            ? await supabase.from('leads').select('phone').eq('id', row.lead_id).eq('organization_id', organizationId).maybeSingle()
            : { data: null };
        const digits = whatsappDigits((lead as { phone: string | null } | null)?.phone ?? '');
        return digits
            ? { ok: true, mode: 'manual', url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`, notice }
            : { ok: false, message: `${notice} A ficha também não tem telefone.` };
    }

    // ── Reminders ───────────────────────────────────────────────────────────

    /**
     * Sends the reminder of every confirmed appointment that starts within the
     * reminder period and has none yet. Each one is claimed before it is sent,
     * so two runs never send the same reminder; a failure is kept with its
     * reason and shown in the conversation.
     */
    static async sendReminders(organizationId: string, settings: SchedulingSettings, now = Date.now(), range?: { from: string; to: string }): Promise<{ sent: number; failed: number }> {
        const counts = { sent: 0, failed: 0 };
        // The scheduler sends only when reminders are on; a range comes from the team's button and sends anyway.
        if ((!range && !settings.reminder.enabled) || !providerFor(settings)) return counts;
        const supabase = createAdminClient();
        const nowIso = new Date(now).toISOString();
        const from = range && Date.parse(range.from) > now ? range.from : nowIso;
        // The scheduler runs once a day, so its window ends at midnight of the due day (see reminderCutoff).
        const to = range ? range.to : new Date(reminderCutoff(settings, now)).toISOString();
        const { data, error } = await supabase.from('appointments').select(COLUMNS)
            .eq('organization_id', organizationId).eq('status', 'confirmed').is('reminder_sent_at', null).is('contact_confirmed_at', null)
            .gt('starts_at', from).lt('starts_at', to)
            .order('starts_at', { ascending: true }).limit(200);
        if (error) throw new Error('Não foi possível carregar os agendamentos.');
        for (const row of (data || []) as AppointmentRow[]) {
            const claimed = await supabase.from('appointments').update({ reminder_sent_at: nowIso, reminder_status: 'sending', updated_at: nowIso })
                .eq('id', row.id).eq('organization_id', organizationId).is('reminder_sent_at', null).select('id');
            if (claimed.error || !claimed.data?.length) continue;
            const item = view(row);
            let outcome: { ok: true } | { ok: false; message: string };
            // Booked from the lead card without a conversation: use the person's latest WhatsApp conversation, if any.
            if (!row.conversation_id && row.lead_id) row.conversation_id = await LeadService.latestConversationId(organizationId, row.lead_id).catch(() => null);
            if (!row.conversation_id) outcome = { ok: false, message: 'Sem conversa de WhatsApp ligada ao agendamento.' };
            else {
                const videoUrl = videoLinkFor(settings.professionals, item);
                const { templateName, onlineTemplateName, templateLanguage } = settings.reminder;
                const onlineTemplate = videoUrl && onlineTemplateName
                    ? { name: onlineTemplateName, language: templateLanguage, values: [...reminderTemplateValues(item, settings.timeZone), videoUrl] }
                    : null;
                const text = reminderMessage(item, settings.timeZone, videoUrl);
                const sent: Awaited<ReturnType<typeof WhatsAppService.sendAutomated>> = await WhatsAppService.sendAutomated(organizationId, row.conversation_id, {
                    text,
                    template: onlineTemplate ?? (templateName ? { name: templateName, language: templateLanguage, values: reminderTemplateValues(item, settings.timeZone) } : null),
                    // What the conversation keeps must be what the template said.
                    templateText: onlineTemplate ? text : reminderMessage(item, settings.timeZone),
                    kind: 'reminder',
                }).catch(() => ({ ok: false as const, message: 'Falha inesperada ao enviar.' }));
                if (sent.ok && sent.viaTemplate && videoUrl && !onlineTemplate) {
                    await supabase.from('omnichannel_messages').insert([{
                        organization_id: organizationId, conversation_id: row.conversation_id, direction: 'outbound', sender_type: 'system',
                        content: 'O lembrete saiu sem o link da consulta online: falta o modelo com link. Envie o link pelo agendamento.',
                    }]);
                }
                outcome = sent;
            }
            await supabase.from('appointments').update({
                reminder_status: outcome.ok ? 'sent' : 'failed', reminder_note: outcome.ok ? null : outcome.message.slice(0, 300), updated_at: new Date().toISOString(),
            }).eq('id', row.id).eq('organization_id', organizationId);
            if (outcome.ok) counts.sent++;
            else {
                counts.failed++;
                await AlertService.tryRaise(organizationId, 'reminder_failed', { ref: row.id, leadId: row.lead_id });
                if (row.conversation_id) {
                    await supabase.from('omnichannel_messages').insert([{
                        organization_id: organizationId, conversation_id: row.conversation_id, direction: 'outbound', sender_type: 'system',
                        content: `O lembrete do horário não foi enviado: ${outcome.message}`,
                    }]);
                }
            }
        }
        return counts;
    }

    /** Scheduler entry: reminders of every organization that turned them on. */
    static async sendAllReminders(now = Date.now()): Promise<{ organizations: number; sent: number; failed: number }> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('organization_id,value').eq('key', SCHEDULING_SETTINGS_KEY).limit(5000);
        if (error) throw new Error('Não foi possível carregar as agendas.');
        const total = { organizations: 0, sent: 0, failed: 0 };
        const blocked = await OrganizationService.blockedIds(now);
        for (const row of (data || []) as { organization_id: string; value: unknown }[]) {
            if (blocked.has(row.organization_id)) continue;
            const settings = sanitizeSchedulingSettings(row.value);
            // Called once a day by Vercel and, when set up, every hour by an external scheduler: each organization starts at its own hour.
            if (!settings.reminder.enabled || !providerFor(settings) || !reminderDue(settings, now)) continue;
            total.organizations++;
            try {
                const result = await SchedulingService.sendReminders(row.organization_id, settings, now);
                total.sent += result.sent;
                total.failed += result.failed;
            } catch {
                console.error('[SchedulingService] reminders failed for one organization');
            }
        }
        return total;
    }

    /**
     * First appointments still unpaid after their deadline are released:
     * cancelled with the reason "Pagamento não confirmado" and a task for the
     * team to call. Runs with the reminders job.
     */
    static async releaseUnpaid(now = Date.now()): Promise<number> {
        let released = 0;
        const blocked = await OrganizationService.blockedIds(now);
        const overdue = (await PaymentService.overdue(now)).filter((row) => !blocked.has(row.organization_id));
        // A patient who sent a proof keeps the time until the statement answers it. If the proofs
        // cannot be read, nothing of that organization is released in this run.
        const holding = new Map<string, Set<string> | null>();
        for (const organizationId of new Set(overdue.map((row) => row.organization_id))) {
            const patientIds = [...new Set(overdue.flatMap((row) => row.organization_id === organizationId && row.lead_id ? [row.lead_id] : []))];
            holding.set(organizationId, await PixProofService.awaiting(organizationId, { patientIds }, now)
                .then((proofs) => new Set(proofs.map((proof) => proof.patientId)), () => null));
        }
        for (const row of overdue) {
            const organizationId = row.organization_id;
            const waiting = holding.get(organizationId);
            if (!waiting || (row.lead_id && waiting.has(row.lead_id))) continue;
            const result = await SchedulingService.cancel(organizationId, row.id, 'Pagamento não confirmado', { by: { type: 'system' }, leadId: row.lead_id }).catch(() => null);
            if (!result?.ok) continue;
            released++;
            // The freed time may suit someone on the waiting list.
            await SchedulingService.settings(organizationId).then((settings) => WaitlistOfferService.offerFreedTime(organizationId, settings, {
                professionalId: row.professional_id, start: row.starts_at, end: row.ends_at, serviceId: row.service_id, serviceName: row.service_name ?? '',
                professionalName: row.professional_name ?? '', modality: row.modality, place: row.place,
            }, row.lead_id)).catch(() => 0);
            if (!row.lead_id) continue;
            const supabase = createAdminClient();
            const { data: lead } = await supabase.from('leads').select('owner_id').eq('id', row.lead_id).eq('organization_id', organizationId).maybeSingle();
            const at = new Date(now).toISOString();
            await supabase.from('activities').insert([{
                title: 'Pagamento não confirmado: horário liberado, retomar contato', type: 'task', status: 'pending', priority: 'high', "dueDate": at.slice(0, 10),
                "assignedTo": (lead as { owner_id: string | null } | null)?.owner_id ?? null, lead_id: row.lead_id,
                organization_id: organizationId, source: 'automation', created_at: at, updated_at: at,
            }]);
        }
        return released;
    }

    /** A short "Confirmo" after a reminder marks the next appointment as confirmed by the contact. */
    static async noteContactReply(organizationId: string, conversationId: string, text: string): Promise<boolean> {
        if (!isAttendanceConfirmation(text)) return false;
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointments').select(COLUMNS)
            .eq('organization_id', organizationId).eq('conversation_id', conversationId).eq('status', 'confirmed')
            .eq('reminder_status', 'sent').is('contact_confirmed_at', null).gt('starts_at', new Date().toISOString())
            .order('starts_at', { ascending: true }).limit(1);
        const row = ((data || []) as AppointmentRow[])[0];
        if (!row) return false;
        const now = new Date().toISOString();
        const { error } = await supabase.from('appointments').update({ contact_confirmed_at: now, updated_at: now })
            .eq('id', row.id).eq('organization_id', organizationId).is('contact_confirmed_at', null);
        if (error) return false;
        const settings = await SchedulingService.settings(organizationId);
        await supabase.from('omnichannel_messages').insert([{
            organization_id: organizationId, conversation_id: conversationId, direction: 'outbound', sender_type: 'system',
            content: `O contato confirmou presença: ${row.service_name} com ${row.professional_name}, ${formatSlotTime(row.starts_at, settings.timeZone)}.`,
        }]);
        return true;
    }
}
