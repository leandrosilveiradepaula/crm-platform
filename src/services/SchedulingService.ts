import { randomUUID } from 'node:crypto';
import type { AgentTools } from '@/services/ServiceAgentLlmService';
import { createAdminClient } from '@/lib/supabase/admin';
import { SettingsService } from '@/services/SettingsService';
import { LeadService } from '@/services/LeadService';
import {
    AGENT_SCHEDULING_TOOLS, SCHEDULING_LIMITS, SCHEDULING_SETTINGS_KEY, appointmentLine, formatSlotTime, schedulingIssues, slotsForAgent, availableSlots, parseSlotRef, sanitizeSchedulingSettings,
    type AppointmentView, type BusyPeriod, type SchedulingSettings, type Slot,
} from '@/config/scheduling';
import { LEAD_STATUS_EVALUATION_SCHEDULED, isLeadStageKey, leadStageKind, resolveLeadFunnel } from '@/config/lead-funnel';

/**
 * Where bookings really happen. A provider answers which periods are taken
 * and books or cancels in the official agenda. Only the simulated provider
 * exists today: it reads and writes the CRM's own appointment records. A
 * real agenda joins as another provider once its API and documentation are
 * available; nothing here guesses its endpoints.
 */
interface SchedulingProvider {
    id: 'simulated';
    simulated: boolean;
    busy(organizationId: string, from: string, to: string): Promise<BusyPeriod[]>;
    book(organizationId: string, slot: Slot): Promise<{ externalId: string }>;
    cancel(organizationId: string, externalId: string): Promise<void>;
}

const simulatedProvider: SchedulingProvider = {
    id: 'simulated',
    simulated: true,
    async busy(organizationId, from, to) {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointments').select('professional_id,starts_at,ends_at')
            .eq('organization_id', organizationId).eq('status', 'confirmed').lt('starts_at', to).gt('ends_at', from).limit(2000);
        if (error) throw new Error('AGENDA_UNAVAILABLE');
        return ((data || []) as { professional_id: string; starts_at: string; ends_at: string }[])
            .map((row) => ({ professionalId: row.professional_id, start: row.starts_at, end: row.ends_at }));
    },
    // The record written by SchedulingService is the simulated agenda itself.
    async book() { return { externalId: `sim-${randomUUID()}` }; },
    async cancel() { /* the record's status is the simulated agenda */ },
};

function providerFor(settings: SchedulingSettings): SchedulingProvider | null {
    return settings.provider === 'simulated' ? simulatedProvider : null;
}

type AppointmentRow = {
    id: string; lead_id: string | null; conversation_id: string | null; provider: string; external_id: string;
    service_name: string; professional_name: string; starts_at: string; ends_at: string; status: 'confirmed' | 'cancelled'; booked_by_type: 'user' | 'agent';
};
const COLUMNS = 'id,lead_id,conversation_id,provider,external_id,service_name,professional_name,starts_at,ends_at,status,booked_by_type';

const view = (row: AppointmentRow): AppointmentView => ({
    id: row.id, start: row.starts_at, end: row.ends_at, serviceName: row.service_name, professionalName: row.professional_name,
    status: row.status, isSimulated: row.provider === 'simulated', bookedBy: row.booked_by_type,
});

export type BookingActor = { type: 'user'; userId: string } | { type: 'agent' };
export type BookingResult = { ok: true; appointment: AppointmentView; slot: Slot; timeZone: string; leadMoved: boolean } | { ok: false; message: string };

/**
 * Agenda of an organization. The admin client bypasses RLS, so every
 * statement is keyed by organization; callers check permissions first.
 */
export class SchedulingService {
    static async settings(organizationId: string): Promise<SchedulingSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('value')
            .eq('key', SCHEDULING_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        return sanitizeSchedulingSettings(error || !data ? null : data.value);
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
    static async search(organizationId: string, query: { serviceId: string; professionalId?: string | null; limit?: number }, known?: SchedulingSettings):
        Promise<{ ok: true; slots: Slot[]; settings: SchedulingSettings } | { ok: false; message: string }> {
        const settings = known ?? await SchedulingService.settings(organizationId);
        const provider = providerFor(settings);
        if (!provider) return { ok: false, message: 'A agenda não está ligada. Veja em Configurações, Agenda.' };
        if (!settings.services.some((service) => service.id === query.serviceId)) return { ok: false, message: 'Serviço não encontrado.' };
        const now = Date.now();
        try {
            const busy = await provider.busy(organizationId, new Date(now).toISOString(), new Date(now + (settings.horizonDays + 1) * 86_400_000).toISOString());
            return { ok: true, settings, slots: availableSlots(settings, { ...query, busy, now, limit: query.limit ?? SCHEDULING_LIMITS.slots }) };
        } catch {
            return { ok: false, message: 'A agenda não respondeu agora. Tente de novo.' };
        }
    }

    /**
     * Books a slot that is still free right now. The slot is looked up again
     * from the agenda, so a reference can never invent a time. On success the
     * lead moves to the scheduled stage when the funnel has it and the lead
     * is still in an open stage.
     */
    static async book(organizationId: string, input: { serviceId: string; slotRef: string; leadId: string; conversationId?: string | null; actor: BookingActor }): Promise<BookingResult> {
        const parsed = parseSlotRef(input.slotRef);
        if (!parsed) return { ok: false, message: 'Horário inválido.' };
        const supabase = createAdminClient();
        const { data: lead } = await supabase.from('leads').select('id,status')
            .eq('id', input.leadId).eq('organization_id', organizationId).maybeSingle();
        if (!lead) return { ok: false, message: 'Lead não encontrado.' };
        let simulatedConversation = false;
        if (input.conversationId) {
            const { data: conversation } = await supabase.from('omnichannel_conversations').select('id,is_simulated')
                .eq('id', input.conversationId).eq('organization_id', organizationId).eq('lead_id', input.leadId).maybeSingle();
            if (!conversation) return { ok: false, message: 'Conversa não encontrada.' };
            simulatedConversation = Boolean((conversation as { is_simulated: boolean }).is_simulated);
        }
        const found = await SchedulingService.search(organizationId, { serviceId: input.serviceId, professionalId: parsed.professionalId, limit: 200 });
        if (!found.ok) return found;
        const slot = found.slots.find((item) => item.ref === input.slotRef);
        if (!slot) return { ok: false, message: 'Este horário não está mais livre. Escolha outro.' };
        const provider = providerFor(found.settings)!;
        // A simulated booking must never reach a real contact or a real lead's journey.
        if (provider.simulated && !simulatedConversation) {
            return { ok: false, message: 'A agenda simulada só agenda em conversas simuladas. Contatos reais dependem da agenda oficial.' };
        }

        let externalId: string;
        try { ({ externalId } = await provider.book(organizationId, slot)); } catch {
            return { ok: false, message: 'A agenda não confirmou o horário. Nada foi marcado.' };
        }
        const { data: row, error } = await supabase.from('appointments').insert([{
            organization_id: organizationId, lead_id: input.leadId, conversation_id: input.conversationId || null,
            provider: provider.id, external_id: externalId, service_id: slot.serviceId, service_name: slot.serviceName,
            professional_id: slot.professionalId, professional_name: slot.professionalName, starts_at: slot.start, ends_at: slot.end,
            booked_by_type: input.actor.type, booked_by: input.actor.type === 'user' ? input.actor.userId : null,
        }]).select(COLUMNS).single();
        if (error || !row) {
            if (!provider.simulated) await provider.cancel(organizationId, externalId).catch(() => undefined);
            return { ok: false, message: error?.code === '23505' ? 'Este horário acabou de ser ocupado. Escolha outro.' : 'Não foi possível registrar o agendamento.' };
        }
        const appointment = view(row as AppointmentRow);
        const leadMoved = await SchedulingService.moveLead(organizationId, lead as { id: string; status: string }, input.actor);
        if (input.conversationId) {
            await supabase.from('omnichannel_messages').insert([{
                organization_id: organizationId, conversation_id: input.conversationId, direction: 'outbound', sender_type: 'system',
                content: appointmentLine('booked', appointment, found.settings.timeZone, provider.simulated, input.actor.type === 'agent'),
            }]);
        }
        return { ok: true, appointment, slot, timeZone: found.settings.timeZone, leadMoved };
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
        return ((data || []) as AppointmentRow[]).map(view);
    }

    static async cancel(organizationId: string, appointmentId: string): Promise<{ ok: true } | { ok: false; message: string }> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('appointments').select(COLUMNS)
            .eq('id', appointmentId).eq('organization_id', organizationId).maybeSingle();
        const row = data as AppointmentRow | null;
        if (!row) return { ok: false, message: 'Agendamento não encontrado.' };
        if (row.status === 'cancelled') return { ok: true };
        if (row.provider !== 'simulated') return { ok: false, message: 'Cancele este horário na agenda oficial.' };
        try { await simulatedProvider.cancel(organizationId, row.external_id); } catch {
            return { ok: false, message: 'A agenda não confirmou o cancelamento.' };
        }
        const now = new Date().toISOString();
        const { error } = await supabase.from('appointments').update({ status: 'cancelled', cancelled_at: now, updated_at: now })
            .eq('id', appointmentId).eq('organization_id', organizationId);
        if (error) return { ok: false, message: 'Não foi possível cancelar.' };
        if (row.conversation_id) {
            const settings = await SchedulingService.settings(organizationId);
            await supabase.from('omnichannel_messages').insert([{
                organization_id: organizationId, conversation_id: row.conversation_id, direction: 'outbound', sender_type: 'system',
                content: appointmentLine('cancelled', view(row), settings.timeZone, true),
            }]);
        }
        return { ok: true };
    }

    /**
     * Scheduling tools for the assistant in one conversation, or null when it
     * may not book there: agenda off or incomplete, booking by the assistant
     * not allowed, no lead, or a simulated agenda on a real conversation.
     */
    static agentTools(organizationId: string, settings: SchedulingSettings, conversation: { id: string; leadId: string | null; isSimulated: boolean }): AgentTools | null {
        const provider = providerFor(settings);
        if (!provider || !settings.agentCanBook || !conversation.leadId || schedulingIssues(settings).length) return null;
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
                    const found = await SchedulingService.search(organizationId, { serviceId, professionalId, limit: SCHEDULING_LIMITS.agentSlots }, settings);
                    return found.ok ? { text: slotsForAgent(found.slots, settings.timeZone) } : { text: found.message, isError: true };
                }
                if (name === AGENT_SCHEDULING_TOOLS.book) {
                    const result = await SchedulingService.book(organizationId, {
                        serviceId, slotRef: typeof args.ref === 'string' ? args.ref : '', leadId, conversationId: conversation.id, actor: { type: 'agent' },
                    });
                    return result.ok
                        ? { text: `Agendado: ${result.slot.serviceName} com ${result.slot.professionalName}, ${formatSlotTime(result.slot.start, result.timeZone)}.` }
                        : { text: result.message, isError: true };
                }
                return { text: 'Ferramenta desconhecida.', isError: true };
            },
        };
    }

    /** The conversation facts that decide where booking is allowed. */
    static async conversation(organizationId: string, conversationId: string): Promise<{ id: string; leadId: string | null; isSimulated: boolean; channel: string } | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_conversations').select('id,lead_id,is_simulated,channel')
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        const row = data as { id: string; lead_id: string | null; is_simulated: boolean; channel: string } | null;
        return row ? { id: row.id, leadId: row.lead_id, isSimulated: Boolean(row.is_simulated), channel: row.channel } : null;
    }

    /** Why booking is not possible in a conversation, or null when it is. */
    static blockedReason(settings: SchedulingSettings, conversation: { leadId: string | null; isSimulated: boolean }): string | null {
        if (settings.provider === 'none') return 'A agenda não está ligada. Um administrador liga em Configurações, Agenda.';
        const issues = schedulingIssues(settings);
        if (issues.length) return `A agenda ainda não está pronta: ${issues.join(' ')}`;
        if (!conversation.leadId) return 'Esta conversa não tem lead ligado.';
        if (providerFor(settings)?.simulated && !conversation.isSimulated) return 'A agenda simulada só agenda em conversas simuladas. Contatos reais dependem da agenda oficial.';
        return null;
    }
}
