import { createAdminClient } from '@/lib/supabase/admin';
import { formatSlotTime, parseSlotRef, sessionPlaceOf, slotsForAgent, SCHEDULING_LIMITS, type SchedulingSettings } from '@/config/scheduling';
import { CHANGE_NOTICE_REASON_MAX, cancellationCharged, cancellationRuleText, type PaymentSettings } from '@/config/payment';
import {
    APPOINTMENT_CHANGE_KINDS, APPOINTMENT_CHANGE_LIMITS, APPOINTMENT_CHANGE_TOOLS, appointmentChangeAgentNote, appointmentsForAgent, autoCancelTaskTitle, changeRequestLine,
    changeRequestTaskTitle, cleanPreference, insideNoticePeriod, type AppointmentChangeKind, type AppointmentChangeMode, type UpcomingAppointment,
} from '@/config/reception-automation';
import { CANCEL_REASON_GROUPS } from '@/config/agenda-insights';
import type { AgentTools } from './ServiceAgentLlmService';
import { LeadService } from './LeadService';
import { SchedulingService } from './SchedulingService';
import { ServiceFlowService } from './ServiceFlowService';
import { WaitlistOfferService } from './WaitlistOfferService';

type Row = { id: string; lead_id: string; service_id: string | null; service_name: string; professional_name: string; professional_id: string | null; starts_at: string; modality: string | null; place: string | null };
type Item = UpcomingAppointment & { id: string; leadId: string; serviceId: string | null; professionalId: string | null; modality: string | null; place: string | null };

/** Reasons the assistant can record: the patient's side only (the clinic's are for the team). */
export const PATIENT_CANCEL_REASONS: readonly string[] = CANCEL_REASON_GROUPS.filter((group) => group.key !== 'clinic').flatMap((group) => group.reasons);
const NO_REASON = 'Paciente não disse';
const patientCancelReason = (value: unknown): string =>
    typeof value === 'string' && PATIENT_CANCEL_REASONS.includes(value) ? value : NO_REASON;
/** What the team reads on a cancel request: the reason chosen and the person's words. */
const cancelRequestWish = (args: Record<string, unknown>): string =>
    [typeof args.motivo_categoria === 'string' && PATIENT_CANCEL_REASONS.includes(args.motivo_categoria) ? args.motivo_categoria : '', cleanPreference(args.motivo)]
        .filter(Boolean).join(': ');

export interface AppointmentChangeTools {
    tools: AgentTools;
    note: string;
    /** What the team must see when the assistant passed a request on, or null. */
    handoffNote(): string | null;
}

/** Joins tool sets; the first set that owns a name runs it. */
export function mergeAgentTools(...sets: Array<AgentTools | null | undefined>): AgentTools | null {
    const present = sets.filter((set): set is AgentTools => Boolean(set && set.definitions.length));
    if (!present.length) return null;
    if (present.length === 1) return present[0];
    const seen = new Set<string>();
    const definitions = present.flatMap((set) => set.definitions).filter((definition) => !seen.has(definition.name) && Boolean(seen.add(definition.name)));
    return {
        definitions,
        run(name, input) {
            const owner = present.find((set) => set.definitions.some((definition) => definition.name === name));
            return owner ? owner.run(name, input) : Promise.resolve({ text: 'Ferramenta desconhecida.', isError: true });
        },
    };
}

/**
 * Remarcar e cancelar pelo assistente (A5/A6). Returns null when the feature
 * is off or the conversation has no lead.
 */
export class AppointmentChangeService {
    /** Upcoming confirmed appointments of every patient with this lead's phone. */
    static async upcoming(organizationId: string, leadId: string, now = Date.now()): Promise<Item[]> {
        const supabase = createAdminClient();
        const { data: lead } = await supabase.from('leads').select('id,phone,contact_name')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (!lead) return [];
        const self = lead as { id: string; phone: string | null; contact_name: string | null };
        const names = new Map<string, string>([[self.id, self.contact_name?.trim() || 'Paciente']]);
        const sharing = await LeadService.findByPhone(organizationId, self.phone, self.id).catch(() => []);
        for (const match of sharing) names.set(match.id, match.contact_name?.trim() || match.company?.trim() || 'Paciente');
        const { data, error } = await supabase.from('appointments')
            .select('id,lead_id,service_id,service_name,professional_name,professional_id,starts_at,modality,place')
            .eq('organization_id', organizationId).eq('status', 'confirmed').in('lead_id', Array.from(names.keys()))
            .gt('starts_at', new Date(now).toISOString()).order('starts_at', { ascending: true }).limit(APPOINTMENT_CHANGE_LIMITS.appointments);
        if (error) throw new Error('Não foi possível carregar os agendamentos.');
        return ((data || []) as Row[]).map((row, index) => ({
            ref: `A${index + 1}`, id: row.id, leadId: row.lead_id, serviceId: row.service_id, professionalId: row.professional_id, modality: row.modality, place: row.place,
            patientName: names.get(row.lead_id) || 'Paciente', serviceName: row.service_name, professionalName: row.professional_name, start: row.starts_at,
        }));
    }

    /**
     * Records (or, with `withdrawAt`, withdraws) the notice of a change. The
     * database timestamps it and keeps who did it and why; the assistant is
     * never given a way to withdraw one.
     */
    static async registerRequest(organizationId: string, item: Pick<Item, 'id' | 'leadId'>, kind: AppointmentChangeKind,
        actor: { type: 'user'; userId: string } | { type: 'agent' }, reason: string, withdrawAt: string | null = null) {
        const why = reason.replace(/\s+/g, ' ').trim().slice(0, CHANGE_NOTICE_REASON_MAX);
        if (!why) throw new Error('CHANGE_REQUEST_FAILED');
        const { data, error } = await createAdminClient().rpc('request_appointment_change', {
            p_org: organizationId, p_id: item.id, p_lead: item.leadId, p_kind: kind,
            p_actor: actor.type, p_user: actor.type === 'user' ? actor.userId : null, p_reason: why, p_withdraw_at: withdrawAt,
        });
        if (error || !data) throw new Error('CHANGE_REQUEST_FAILED');
    }

    static agentTools(organizationId: string, conversation: { id: string; leadId: string | null; isSimulated: boolean },
        context: { mode: AppointmentChangeMode; scheduling: SchedulingSettings; payment: PaymentSettings | null }): AppointmentChangeTools | null {
        const { mode, scheduling } = context;
        if (mode === 'off' || !conversation.leadId) return null;
        const leadId = conversation.leadId;
        const freeHours = context.payment?.cancellation.freeHours ?? 48;
        // The agenda changes only where booking is allowed in this conversation.
        const canChange = mode === 'auto' && SchedulingService.blockedReason(scheduling, conversation) === null;
        const format = (iso: string) => formatSlotTime(iso, scheduling.timeZone);
        const T = APPOINTMENT_CHANGE_TOOLS;
        const requests: string[] = [];
        let items: Item[] | null = null;
        const load = async () => (items ??= await AppointmentChangeService.upcoming(organizationId, leadId));
        const find = async (ref: unknown) => typeof ref === 'string' ? (await load()).find((item) => item.ref === ref.trim().toUpperCase()) ?? null : null;

        // A cancellation inside the free period is decided only where the clinic's rule is known and the date is valid.
        const lateDecision = (start: string) => context.payment && Number.isFinite(Date.parse(start))
            ? { expectedCharged: cancellationCharged(context.payment, start) } : undefined;
        const request = async (item: Item, kind: AppointmentChangeKind, preference: string, reason: 'approve' | 'notice' | 'failed') => {
            await AppointmentChangeService.registerRequest(organizationId, item, kind, { type: 'agent' },
                `Pedido do paciente ao assistente${preference ? `: ${preference}` : ''}`);
            await ServiceFlowService.task(organizationId, item.leadId, changeRequestTaskTitle(kind, item, format)).catch(() => undefined);
            requests.push(changeRequestLine(kind, item, format, preference, reason));
            return { text: 'Pedido registrado e passado para a recepção. Diga à pessoa que a recepção vai confirmar em seguida. Não diga que já mudou.' };
        };

        const appointment = { type: 'string', description: 'A ref do agendamento (A1, A2...) devolvida por ver_agendamentos.' };
        const confirmed = { type: 'boolean', description: 'true só depois que a pessoa respondeu sim à pergunta de confirmação.' };
        const definitions: AgentTools['definitions'] = [
            { name: T.list, description: 'Lista as próximas consultas marcadas dos pacientes deste telefone.', input_schema: { type: 'object', properties: {} } },
            {
                name: T.request,
                description: 'Registra um pedido de remarcar ou cancelar para a recepção decidir, cria uma tarefa e passa a conversa para a equipe.',
                input_schema: {
                    type: 'object',
                    properties: { agendamento: appointment, tipo: { type: 'string', enum: [...APPOINTMENT_CHANGE_KINDS] }, preferencia: { type: 'string', description: 'Dias e horários que a pessoa prefere, ou o motivo, em poucas palavras.' } },
                    required: ['agendamento', 'tipo'],
                },
            },
        ];
        if (canChange) {
            definitions.push(
                { name: T.slots, description: 'Horários livres para remarcar o agendamento, com o mesmo profissional e serviço.', input_schema: { type: 'object', properties: { agendamento: appointment }, required: ['agendamento'] } },
                {
                    name: T.reschedule,
                    description: 'Remarca o agendamento para o horário escolhido (ref de horarios_para_remarcar). Só depois do sim da pessoa.',
                    input_schema: { type: 'object', properties: { agendamento: appointment, ref: { type: 'string' }, confirmado: confirmed }, required: ['agendamento', 'ref', 'confirmado'] },
                },
                {
                    name: T.cancel,
                    description: 'Cancela o agendamento. Só depois do sim da pessoa e do motivo dela. Dentro do prazo, só depois de a pessoa ouvir a regra de cobrança e confirmar.',
                    input_schema: {
                        type: 'object',
                        properties: {
                            agendamento: appointment,
                            motivo_categoria: { type: 'string', enum: PATIENT_CANCEL_REASONS.filter((reason) => reason !== NO_REASON), description: 'A opção que melhor resume o motivo que a pessoa deu. Obrigatório.' },
                            motivo: { type: 'string', description: 'O motivo nas palavras da pessoa, em poucas palavras. Nada de saúde ou diagnóstico.' },
                            confirmado: confirmed,
                        },
                        required: ['agendamento', 'confirmado'],
                    },
                },
            );
        }

        return {
            note: appointmentChangeAgentNote(mode, canChange, freeHours, context.payment ? cancellationRuleText(context.payment) : null) || '',
            handoffNote: () => requests.length ? requests.join(' ') : null,
            tools: {
                definitions,
                async run(name, input) {
                    const args = input && typeof input === 'object' ? input as Record<string, unknown> : {};
                    try {
                        if (name === T.list) return { text: appointmentsForAgent(await load(), format, freeHours) };
                        const item = await find(args.agendamento);
                        if (!item) return { text: `Agendamento não encontrado. Use ${T.list} e a ref exata.`, isError: true };
                        const late = insideNoticePeriod(item.start, freeHours);
                        if (name === T.request) {
                            const kind = (APPOINTMENT_CHANGE_KINDS as readonly unknown[]).includes(args.tipo) ? args.tipo as AppointmentChangeKind : 'reschedule';
                            return await request(item, kind, cleanPreference(args.preferencia), late ? 'notice' : 'approve');
                        }
                        if (!canChange) return { text: 'Mudança direta desligada.', isError: true };
                        if (name === T.slots) {
                            if (late) return await request(item, 'reschedule', '', 'notice');
                            if (!item.serviceId) return await request(item, 'reschedule', '', 'failed');
                            const found = await SchedulingService.search(organizationId, { serviceId: item.serviceId, professionalId: item.professionalId, limit: SCHEDULING_LIMITS.agentSlots, place: sessionPlaceOf(item.modality, item.place) }, scheduling);
                            return found.ok ? { text: slotsForAgent(found.slots, scheduling.timeZone) } : { text: found.message, isError: true };
                        }
                        if (args.confirmado !== true) return { text: 'Pergunte à pessoa e espere o sim antes de mudar.', isError: true };
                        if (name === T.reschedule) {
                            if (late) return await request(item, 'reschedule', '', 'notice');
                            if (!item.serviceId) return await request(item, 'reschedule', '', 'failed');
                            const slotRef = typeof args.ref === 'string' ? args.ref.trim() : '';
                            // Same professional only: another one is a new booking for the team to decide.
                            if (item.professionalId && parseSlotRef(slotRef)?.professionalId !== item.professionalId) return { text: `Use um horário de ${T.slots} para este agendamento.`, isError: true };
                            const result = await SchedulingService.reschedule(organizationId, item.id, { serviceId: item.serviceId, slotRef, leadId: item.leadId, actor: { type: 'agent' } });
                            items = null;
                            if (result.ok) await WaitlistOfferService.offerFreedTime(organizationId, scheduling, item, item.leadId).catch(() => 0);
                            return result.ok
                                ? { text: `Remarcado: ${item.patientName}, ${result.slot.serviceName} com ${result.slot.professionalName}, ${formatSlotTime(result.slot.start, result.timeZone)}.` }
                                : await request(item, 'reschedule', '', 'failed');
                        }
                        if (name === T.cancel) {
                            // The reason is required: without it the request goes to the team.
                            const reason = patientCancelReason(args.motivo_categoria);
                            if (reason === NO_REASON) return { text: `Pergunte o motivo à pessoa e informe motivo_categoria. Se ela não quiser dizer, use ${T.request}.`, isError: true };
                            // Inside the free period the clinic's charge rule decides; the database aborts if it records another outcome.
                            const decision = late ? lateDecision(item.start) : undefined;
                            if (late && !decision) return await request(item, 'cancel', cancelRequestWish(args), 'notice');
                            const result = await SchedulingService.cancel(organizationId, item.id, reason, {
                                leadId: item.leadId, by: { type: 'agent' }, note: cleanPreference(args.motivo) || null, decision,
                            });
                            items = null;
                            if (!result.ok) return await request(item, 'cancel', cancelRequestWish(args), 'failed');
                            const charged = result.charged === true;
                            await ServiceFlowService.task(organizationId, item.leadId, autoCancelTaskTitle(item, format, cancelRequestWish(args), charged)).catch(() => undefined);
                            await WaitlistOfferService.offerFreedTime(organizationId, scheduling, item, item.leadId).catch(() => 0);
                            return { text: `Cancelado: consulta de ${item.patientName}, ${format(item.start)}.${charged ? ' A cobrança do horário foi registrada pela regra da clínica. Não informe valores: a recepção explica se a pessoa perguntar.' : ''}` };
                        }
                    } catch {
                        return { text: 'A agenda não respondeu agora. Passe para a equipe.', isError: true };
                    }
                    return { text: 'Ferramenta desconhecida.', isError: true };
                },
            },
        };
    }
}
