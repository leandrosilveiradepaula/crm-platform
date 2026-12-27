import { createAdminClient } from '@/lib/supabase/admin';
import { samePhone } from '@/lib/phone-match';
import { isLeadStageKey, leadStageKeyFor, lossReasonFor, resolveLeadFunnel } from '@/config/lead-funnel';
import { AGENT_SCHEDULING_TOOLS, SCHEDULING_LIMITS, agentWantsOnline, attendsPlan, parseSlotRef, slotsForAgent, type SchedulingSettings, type Slot } from '@/config/scheduling';
import type { ServiceAgentSettings } from '@/config/service-agent';
import { serviceFlowAudienceFor, type ServiceFlowAction, type ServiceFlowRoute } from '@/config/service-flows';
import {
    SERVICE_FLOW_TOOL, advanceServiceFlow, currentServiceFlowStep, flowHasUnresolvedPlan, flowPlanId, resolveServiceFlowAnswer, sanitizeServiceFlowState, serviceFlowInstructions,
    serviceFlowTool, startServiceFlowState, type ServiceFlowRunContext, type ServiceFlowState,
} from '@/config/service-flow-runtime';
import type { AgentTools } from './ServiceAgentLlmService';
import { LeadService } from './LeadService';
import { SchedulingService } from './SchedulingService';
import { SettingsService } from './SettingsService';

/** Conversations of someone of the team sit in this queue, apart from customers. */
export { INBOX_TEAM_QUEUE as TEAM_QUEUE } from '@/config/service-inbox';

export interface ServiceFlowRun {
    /** Added to the assistant's instructions. */
    note: string;
    tools: AgentTools;
    /** After the reply: the team takes over when an action asked for it. */
    handoffNote(): string | null;
}

/**
 * Fluxos de atendimento in a live conversation: who wrote (team, patient,
 * new contact), the current step, and the actions of each answer. The admin
 * client bypasses RLS, so every statement is keyed by organization. Before
 * the flow_state migration the reads return nothing and the assistant answers
 * as it always did.
 */
export class ServiceFlowService {
    static async readState(organizationId: string, conversationId: string): Promise<ServiceFlowState | null> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('omnichannel_conversations').select('flow_state')
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        if (error) return null;
        return sanitizeServiceFlowState((data as { flow_state: unknown } | null)?.flow_state ?? null);
    }

    static async writeState(organizationId: string, conversationId: string, state: ServiceFlowState): Promise<boolean> {
        const supabase = createAdminClient();
        const { error } = await supabase.from('omnichannel_conversations').update({ flow_state: state })
            .eq('id', conversationId).eq('organization_id', organizationId);
        return !error;
    }

    /**
     * Name of the team member who owns this phone: a professional of the
     * agenda or an active user of the CRM with the phone on the profile.
     */
    static async teamMemberFor(organizationId: string, phone: string | null | undefined, scheduling?: SchedulingSettings): Promise<string | null> {
        if (!phone) return null;
        const settings = scheduling ?? await SchedulingService.settings(organizationId).catch(() => null);
        const professional = settings?.professionals.find((item) => item.phone && samePhone(item.phone, phone));
        if (professional) return professional.name;
        const supabase = createAdminClient();
        const { data } = await supabase.from('profiles').select('full_name,phone')
            .eq('organization_id', organizationId).eq('status', 'active').not('phone', 'is', null).limit(500);
        const member = ((data || []) as { full_name: string | null; phone: string | null }[]).find((row) => samePhone(row.phone, phone));
        return member ? member.full_name || 'Membro da equipe' : null;
    }

    /** Patient or new contact, by the journey stage of the lead and its appointments. */
    static async audienceOf(organizationId: string, leadId: string | null): Promise<Exclude<ServiceFlowRoute, 'team'>> {
        if (!leadId) return 'new_contact';
        const supabase = createAdminClient();
        const [{ data: lead }, { data: appointments }] = await Promise.all([
            supabase.from('leads').select('status').eq('id', leadId).eq('organization_id', organizationId).maybeSingle(),
            supabase.from('appointments').select('id').eq('organization_id', organizationId).eq('lead_id', leadId).limit(1),
        ]);
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const status = (lead as { status: string | null } | null)?.status ?? null;
        const stage = status ? funnel.stages.find((item) => item.key === leadStageKeyFor(funnel, status)) : null;
        return serviceFlowAudienceFor({ phase: stage?.phase ?? null, kind: stage?.kind ?? null, hasAppointment: Boolean(appointments?.length) });
    }

    /**
     * The flow of this conversation for the assistant's next reply, or null
     * (no flow on, flow finished, team conversation, or no state column yet).
     * Wraps the agenda tools: booking offers only the professionals the flow
     * chose, and a confirmed booking concludes the booking step.
     */
    static async prepare(organizationId: string, conversation: { id: string; leadId: string | null }, input: {
        agent: ServiceAgentSettings; scheduling: SchedulingSettings; schedulingTools: AgentTools | null;
    }): Promise<ServiceFlowRun | null> {
        const settings = await SettingsService.getServiceFlowsSettings(organizationId);
        if (!settings.flows.some((flow) => flow.enabled)) return null;
        const supabase = createAdminClient();
        const probe = await supabase.from('omnichannel_conversations').select('flow_state')
            .eq('id', conversation.id).eq('organization_id', organizationId).maybeSingle();
        if (probe.error) return null;
        let state = sanitizeServiceFlowState((probe.data as { flow_state: unknown } | null)?.flow_state ?? null);
        if (!state) {
            state = startServiceFlowState(await ServiceFlowService.audienceOf(organizationId, conversation.leadId), settings);
            await ServiceFlowService.writeState(organizationId, conversation.id, state);
        }
        if (!currentServiceFlowStep(settings, state)) return null;

        const context: ServiceFlowRunContext = {
            insurance: input.agent.insurance,
            services: input.agent.services.map((service) => service.name),
            units: input.agent.units.map((unit) => unit.name),
            scheduling: input.scheduling,
            canBook: Boolean(input.schedulingTools),
            planId: flowPlanId(state, input.scheduling.healthPlans ?? [], currentServiceFlowStep(settings, state)!.flow),
        };
        let handoff: string | null = null;
        const current = () => currentServiceFlowStep(settings, state);

        const apply = async (actions: ServiceFlowAction[], fieldValues?: Record<string, string>) => {
            for (const action of actions) {
                if (action.type === 'handoff') handoff = action.note || `Fluxo "${state!.flowName}": passou para a equipe.`;
                if (action.type === 'move_stage' && conversation.leadId) await ServiceFlowService.moveLead(organizationId, conversation.leadId, action.stage).catch(() => undefined);
                if (action.type === 'task' && conversation.leadId) await ServiceFlowService.task(organizationId, conversation.leadId, action.title).catch(() => undefined);
            }
            if (fieldValues && conversation.leadId && Object.keys(fieldValues).length) {
                await supabase.from('leads').update(fieldValues).eq('id', conversation.leadId).eq('organization_id', organizationId);
            }
        };
        const record = async (resolution: Parameters<typeof advanceServiceFlow>[3]) => {
            const now = current();
            if (!now) return 'O fluxo já terminou. Siga atendendo normalmente.';
            const result = advanceServiceFlow(now.flow, now.step, state!, resolution, context);
            state = result.state;
            await ServiceFlowService.writeState(organizationId, conversation.id, state);
            const lead = Object.fromEntries(Object.entries(resolution.lead ?? {}).filter(([, value]) => Boolean(value))) as Record<string, string>;
            await apply(result.actions, lead);
            return result.reply;
        };

        const now = current()!;
        const scheduling = input.schedulingTools;
        const definitions = [...(scheduling?.definitions ?? []), serviceFlowTool(now.step, context)];
        return {
            note: serviceFlowInstructions(now.flow, now.step, state, context),
            handoffNote: () => handoff,
            tools: {
                definitions: definitions as AgentTools['definitions'],
                async run(name, args) {
                    if (name === SERVICE_FLOW_TOOL) {
                        const step = current();
                        if (!step) return { text: 'O fluxo já terminou. Siga atendendo normalmente.' };
                        if (step.step.kind === 'professional' && flowHasUnresolvedPlan(state, input.scheduling.healthPlans ?? [], step.flow)) {
                            handoff = 'Convênio sem correspondência na Agenda: a equipe precisa confirmar o atendimento.';
                            return { text: 'Não foi possível confirmar o convênio na Agenda. A equipe continuará o atendimento.', isError: true };
                        }
                        // The plan may have been told earlier in this same turn.
                        const resolution = resolveServiceFlowAnswer(step.step, args, { ...context, planId: flowPlanId(state, input.scheduling.healthPlans ?? [], step.flow) });
                        if (!resolution.ok) return { text: resolution.message, isError: true };
                        return { text: await record(resolution) };
                    }
                    if (!scheduling) return { text: 'Ferramenta desconhecida.', isError: true };
                    const activeFlow = current()?.flow ?? now.flow;
                    const plans = input.scheduling.healthPlans ?? [];
                    if ((name === AGENT_SCHEDULING_TOOLS.search || name === AGENT_SCHEDULING_TOOLS.book) && flowHasUnresolvedPlan(state, plans, activeFlow)) {
                        handoff = 'Convênio sem correspondência na Agenda: a equipe precisa confirmar o atendimento.';
                        return { text: 'Não foi possível confirmar o convênio na Agenda. A equipe continuará o atendimento.', isError: true };
                    }
                    const planId = flowPlanId(state, plans, activeFlow);
                    const initialAllowed = state!.professionalIds;
                    const allowed = planId
                        ? input.scheduling.professionals.filter((professional) => (!initialAllowed || initialAllowed.includes(professional.id)) && attendsPlan(professional, planId)).map((professional) => professional.id)
                        : initialAllowed;
                    if (name === AGENT_SCHEDULING_TOOLS.search && Array.isArray(allowed)) {
                        if (!allowed.length) return { text: 'Nenhum profissional compatível foi encontrado. Encaminhe para a equipe.', isError: true };
                        const raw = args && typeof args === 'object' ? args as Record<string, unknown> : {};
                        const serviceId = typeof raw.servico_id === 'string' ? raw.servico_id : state!.serviceId || '';
                        const wanted = typeof raw.profissional_id === 'string' ? raw.profissional_id : null;
                        if (wanted && !allowed.includes(wanted)) return { text: 'Este profissional não atende o perfil registrado. Ofereça só os profissionais do fluxo.', isError: true };
                        const ids = wanted ? [wanted] : allowed;
                        const online = agentWantsOnline(raw.modalidade);
                        const slots: Slot[] = [];
                        const newPatient = await SchedulingService.isNewPatient(organizationId, conversation.leadId);
                        for (const professionalId of ids) {
                            // Online only with who sets an online minimum age (the assistant confirms the patient's age).
                            if (online && input.scheduling.professionals.find((item) => item.id === professionalId)?.onlineMinAge == null) continue;
                            const found = await SchedulingService.search(organizationId, { serviceId, professionalId, limit: newPatient ? 200 : SCHEDULING_LIMITS.agentSlots, place: online ? 'online' : 'clinic', newPatient }, input.scheduling);
                            if (found.ok) slots.push(...found.slots);
                        }
                        slots.sort((a, b) => a.start.localeCompare(b.start));
                        // A new patient sees the times of the qualified professionals in turns, unless one was asked for.
                        const offered = newPatient && !wanted ? await SchedulingService.offerForNewPatient(organizationId, input.scheduling, slots) : slots.slice(0, SCHEDULING_LIMITS.agentSlots);
                        return { text: slotsForAgent(offered, input.scheduling.timeZone, online) };
                    }
                    if (name === AGENT_SCHEDULING_TOOLS.book && Array.isArray(allowed)) {
                        const raw = args && typeof args === 'object' ? args as Record<string, unknown> : {};
                        const slot = parseSlotRef(raw.ref);
                        if (!slot || !allowed.includes(slot.professionalId)) return { text: 'Este horário não pertence a um profissional compatível com o atendimento. Consulte novos horários ou encaminhe para a equipe.', isError: true };
                    }
                    const output = await scheduling.run(name, args);
                    const step = current();
                    if (name === AGENT_SCHEDULING_TOOLS.book && !output.isError && step?.step.kind === 'booking') {
                        return { text: `${output.text} ${await record({ ok: true, outcome: 'booked', value: output.text.replace(/^Agendado:\s*/, '') })}` };
                    }
                    return output;
                },
            },
        };
    }

    /** A flow action moves the lead; lost stages get a reason, as the board requires. */
    private static async moveLead(organizationId: string, leadId: string, stage: string) {
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        if (!isLeadStageKey(funnel, stage)) return;
        const supabase = createAdminClient();
        const { data } = await supabase.from('leads').select('status').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        const from = (data as { status: string | null } | null)?.status ?? null;
        if (!from || leadStageKeyFor(funnel, from) === stage) return;
        const reason = lossReasonFor(funnel, stage, funnel.lossReasons.includes('Desistência') ? 'Desistência' : funnel.lossReasons[funnel.lossReasons.length - 1]);
        const moved = await supabase.from('leads').update({ status: stage, ...(reason ? { lost_reason: reason } : {}) })
            .eq('id', leadId).eq('organization_id', organizationId).eq('status', from).select('id');
        if (moved.error || !moved.data?.length) return;
        await LeadService.recordEvent(organizationId, leadId, { kind: 'stage', fromStatus: from, toStatus: stage, actorType: 'agent' });
    }

    /** A pending high-priority task for the lead's owner, once per title. */
    static async task(organizationId: string, leadId: string, title: string) {
        const supabase = createAdminClient();
        const { data: existing } = await supabase.from('activities').select('id')
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('title', title).eq('status', 'pending').limit(1);
        if (existing?.length) return;
        const { data: lead } = await supabase.from('leads').select('owner_id').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        const at = new Date().toISOString();
        await supabase.from('activities').insert([{
            title, type: 'task', status: 'pending', priority: 'high', "dueDate": at.slice(0, 10),
            "assignedTo": (lead as { owner_id: string | null } | null)?.owner_id ?? null, lead_id: leadId,
            organization_id: organizationId, source: 'automation', created_at: at, updated_at: at,
        }]);
    }

    /** Answers recorded in the latest conversation of a lead, for the record. */
    static async answersForLead(organizationId: string, leadId: string): Promise<ServiceFlowState | null> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('omnichannel_conversations').select('flow_state')
            .eq('organization_id', organizationId).eq('lead_id', leadId).not('flow_state', 'is', null)
            .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
        if (error) return null;
        return sanitizeServiceFlowState((data as { flow_state: unknown } | null)?.flow_state ?? null);
    }
}
