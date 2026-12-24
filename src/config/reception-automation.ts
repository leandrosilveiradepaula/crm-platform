/**
 * The assistant helps people change an appointment they already have
 * (A5/A6 of the reception study). Pure helpers only; the service runs the
 * tools.
 *
 * Safety rules:
 * - Off by default. "A recepção aprova" records the request, creates a task
 *   and passes the conversation to the team; nothing changes in the agenda.
 * - "A IA faz sozinha" changes the agenda only when booking is allowed in
 *   that conversation (real agenda, or the simulator), only outside the
 *   only after the person says yes. Rescheduling inside the clinic's
 *   free-cancellation period always goes to the team. A cancellation inside
 *   it is made only after the assistant states the clinic's charge rule in
 *   the clinic's own words and the person confirms; the database applies the
 *   rule (the AI never waives or invents a charge). Every cancellation needs
 *   the reason the person gave and leaves a task for the reception.
 * - When one phone has several patients, the assistant names each one and
 *   asks which appointment it is.
 */

import { insideNoticePeriod } from './payment';

export const APPOINTMENT_CHANGE_MODES = ['off', 'approve', 'auto'] as const;
export type AppointmentChangeMode = typeof APPOINTMENT_CHANGE_MODES[number];

export const APPOINTMENT_CHANGE_MODE_LABELS: Record<AppointmentChangeMode, { name: string; description: string }> = {
    off: { name: 'Desligado', description: 'O assistente só anota o pedido e passa a conversa para a recepção.' },
    approve: { name: 'A recepção aprova', description: 'O assistente mostra os horários marcados, entende o que a pessoa quer e cria uma tarefa para a recepção confirmar.' },
    auto: { name: 'A IA faz sozinha', description: 'Depois do "sim" da pessoa, o assistente remarca com o mesmo profissional ou cancela, e a recepção recebe uma tarefa de cada cancelamento. Dentro do prazo de cancelamento grátis, remarcar sempre passa para a recepção; cancelar só depois de a pessoa ouvir a regra de cobrança e confirmar.' },
};

export const APPOINTMENT_CHANGE_TOOLS = {
    list: 'ver_agendamentos',
    request: 'pedir_mudanca',
    slots: 'horarios_para_remarcar',
    reschedule: 'remarcar_horario',
    cancel: 'cancelar_horario',
} as const;

export const APPOINTMENT_CHANGE_LIMITS = { appointments: 6, preference: 200 } as const;

export const APPOINTMENT_CHANGE_KINDS = ['reschedule', 'cancel'] as const;
export type AppointmentChangeKind = typeof APPOINTMENT_CHANGE_KINDS[number];

export function sanitizeAppointmentChangeMode(value: unknown): AppointmentChangeMode {
    return (APPOINTMENT_CHANGE_MODES as readonly unknown[]).includes(value) ? value as AppointmentChangeMode : 'off';
}

/** An upcoming appointment as the assistant sees it. */
export interface UpcomingAppointment {
    ref: string;
    patientName: string;
    serviceName: string;
    professionalName: string;
    start: string;
}

/** The change is inside the free-cancellation period: only the team decides. */
export { insideNoticePeriod };

export function appointmentsForAgent(items: readonly UpcomingAppointment[], format: (iso: string) => string, freeHours: number, now = Date.now()): string {
    if (!items.length) return 'Nenhum agendamento futuro encontrado para este telefone.';
    const patients = new Set(items.map((item) => item.patientName));
    const lines = items.map((item) => {
        const inside = insideNoticePeriod(item.start, freeHours, now);
        return `ref ${item.ref}: ${item.patientName}, ${item.serviceName} com ${item.professionalName}, ${format(item.start)}`
            + (inside ? ` (faltam menos de ${freeHours} horas: dentro do prazo de cancelamento; remarcar só pela recepção)` : '');
    });
    if (patients.size > 1) lines.push('Este telefone tem mais de um paciente: pergunte de quem é o agendamento antes de qualquer mudança.');
    return lines.join('\n');
}

/** What the assistant is told when the feature is on. */
export function appointmentChangeAgentNote(mode: AppointmentChangeMode, canChange: boolean, freeHours: number, chargeRule: string | null = null): string | null {
    if (mode === 'off') return null;
    const T = APPOINTMENT_CHANGE_TOOLS;
    const direct = mode === 'auto' && canChange;
    const lines = [
        `Remarcar ou cancelar uma consulta já marcada: esta regra substitui a de só coletar o pedido. Primeiro use ${T.list} para ver os agendamentos deste telefone.`,
        'Se houver mais de um paciente ou mais de um horário, pergunte qual é. Nunca escolha sozinho.',
        direct
            ? `Com menos de ${freeHours} horas para a consulta, não remarque: use ${T.request} e diga que a recepção vai responder. Cancelar dentro desse prazo é permitido, com a regra de cobrança abaixo quando a clínica tiver uma.`
            : `Com menos de ${freeHours} horas para a consulta, não remarque nem cancele: use ${T.request} e diga que a recepção vai responder. Nunca fale em cobrança ou isenção. A regra é automática.`,
    ];
    if (direct) {
        lines.push(
            `Para remarcar: use ${T.slots}, ofereça até três horários e, depois que a pessoa escolher, pergunte "Posso remarcar para ...?". Só use ${T.reschedule} com confirmado=true depois do "sim".`,
            `Para cancelar: antes, ofereça remarcar. Se a pessoa quiser mesmo cancelar, o motivo é obrigatório: pergunte com gentileza qual é (ex.: "Pode me contar o motivo? Isso ajuda a gente a achar um horário melhor para você."). Não peça detalhes de saúde. Se a pessoa não quiser dizer o motivo, não cancele: use ${T.request} para a recepção.`,
            `Depois do motivo, pergunte "Posso cancelar a consulta de ...?" e só use ${T.cancel} com confirmado=true depois do "sim", com motivo_categoria e motivo.`,
        );
        if (chargeRule) {
            lines.push(
                `Cobrança de falta: se faltam menos de ${freeHours} horas para a consulta, antes de perguntar "Posso cancelar...?" avise a pessoa, com estas palavras e sem inventar valores: "${chargeRule}" Pergunte "Quer cancelar mesmo assim?". Só use ${T.cancel} depois do "sim" a essa pergunta. Isto substitui a orientação de não falar de cobrança, só neste caso. Quem decide o valor e a cobrança é a regra da clínica, nunca você: não prometa isenção nem desconto.`,
            );
        }
        lines.push('Só diga que remarcou ou cancelou depois que a ferramenta confirmar.');
    } else {
        lines.push(`Entenda o que a pessoa quer (remarcar ou cancelar, e a preferência de dia e horário) e use ${T.request}. Se for cancelar, pergunte com gentileza o motivo, uma vez só, sem insistir e sem pedir detalhes de saúde, e coloque-o em preferencia. Diga que a recepção vai confirmar. Não diga que já mudou.`);
    }
    return lines.join('\n');
}

const KIND_WORDS: Record<AppointmentChangeKind, string> = { reschedule: 'Remarcar', cancel: 'Cancelar' };

/** The team's task for one request. */
export function changeRequestTaskTitle(kind: AppointmentChangeKind, item: Pick<UpcomingAppointment, 'patientName' | 'serviceName' | 'start'>, format: (iso: string) => string): string {
    return `${KIND_WORDS[kind]} consulta de ${item.patientName} (${item.serviceName}, ${format(item.start)}): pedido no WhatsApp`.slice(0, 200);
}

/** The reception's task for a cancellation the assistant made itself. */
export function autoCancelTaskTitle(item: Pick<UpcomingAppointment, 'patientName' | 'serviceName' | 'start'>, format: (iso: string) => string, reason: string, charged: boolean): string {
    const why = reason ? `, motivo: ${reason}` : '';
    return `Cancelada pelo assistente: consulta de ${item.patientName} (${item.serviceName}, ${format(item.start)})${why}${charged ? '. Cobrança de falta aplicada' : ''}`.slice(0, 200);
}

/** The line the team sees in the conversation. */
export function changeRequestLine(kind: AppointmentChangeKind, item: Pick<UpcomingAppointment, 'patientName' | 'serviceName' | 'start'>, format: (iso: string) => string, preference: string, reason: 'approve' | 'notice' | 'failed'): string {
    const why = reason === 'notice' ? ' Está dentro do prazo de cancelamento: a recepção decide.' : reason === 'failed' ? ' A agenda não confirmou a mudança.' : '';
    const wish = preference ? (kind === 'cancel' ? ` Motivo: ${preference}.` : ` Preferência: ${preference}.`) : '';
    return `Pedido para ${KIND_WORDS[kind].toLowerCase()} a consulta de ${item.patientName} (${item.serviceName}, ${format(item.start)}).${wish}${why} Uma tarefa foi criada.`;
}

/** Text from the model, short and on one line. */
export function cleanPreference(value: unknown): string {
    return typeof value === 'string' ? value.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, APPOINTMENT_CHANGE_LIMITS.preference) : '';
}

// ── Phase 3: freed times, missed appointments and people who can come back ──

/**
 * Task for the first person of the waiting list who fits a time that just
 * opened. One person at a time: the next one gets the offer only when the
 * team removes or books the first, or another time opens.
 */
export function waitlistOfferTaskTitle(time: { start: string; serviceName: string; professionalName: string }, format: (iso: string) => string): string {
    return `Oferecer a vaga de ${format(time.start)} (${time.serviceName} com ${time.professionalName}): 1º da lista de espera`.slice(0, 200);
}

/** Ready messages the reception reads, edits and sends; no dates or values, so nothing can be wrong. */
export const RECEPTION_DRAFTS = ['faltou', 'voltar', 'risco', 'sumiu', 'online'] as const;
export type ReceptionDraft = typeof RECEPTION_DRAFTS[number];

export function receptionDraft(kind: unknown, contactName: string | null): string | null {
    if (!(RECEPTION_DRAFTS as readonly unknown[]).includes(kind)) return null;
    const first = (contactName || '').replace(/\s*\(.*\)\s*$/, '').trim().split(/\s+/)[0] || '';
    const hello = first ? `Oi, ${first}! Tudo bem?` : 'Oi! Tudo bem?';
    if (kind === 'faltou') return `${hello} Sentimos sua falta na última consulta. Quer marcar um novo horário? Posso ver os horários livres para você.`;
    if (kind === 'risco') return `${hello} Percebemos que alguns horários não têm dado certo para você. Quer que a gente procure um dia ou horário que fique melhor? É só me dizer o que funciona.`;
    if (kind === 'online') return `${hello} Vimos que suas últimas sessões ficaram online. Está tudo bem por aí? Se puder, conta pra gente o motivo, assim conseguimos te ajudar no que for preciso.`;
    if (kind === 'sumiu') return `${hello} Sentimos sua falta por aqui. Quer marcar um horário para continuar o acompanhamento? Posso ver os horários livres para você.`;
    return `${hello} Aqui é da recepção da clínica. Lembramos de você e temos horários disponíveis. Se quiser retomar o acompanhamento, é só responder esta mensagem.`;
}
