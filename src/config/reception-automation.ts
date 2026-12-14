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
 *   clinic's free-cancellation period and only after the person says yes.
 *   Inside that period the request always goes to the team: the clinic's
 *   charge rule is never applied or waived by the AI.
 * - When one phone has several patients, the assistant names each one and
 *   asks which appointment it is.
 */

export const APPOINTMENT_CHANGE_MODES = ['off', 'approve', 'auto'] as const;
export type AppointmentChangeMode = typeof APPOINTMENT_CHANGE_MODES[number];

export const APPOINTMENT_CHANGE_MODE_LABELS: Record<AppointmentChangeMode, { name: string; description: string }> = {
    off: { name: 'Desligado', description: 'O assistente só anota o pedido e passa a conversa para a recepção.' },
    approve: { name: 'A recepção aprova', description: 'O assistente mostra os horários marcados, entende o que a pessoa quer e cria uma tarefa para a recepção confirmar.' },
    auto: { name: 'A IA faz sozinha', description: 'Depois do "sim" da pessoa, o assistente remarca com o mesmo profissional ou cancela. Dentro do prazo de cancelamento grátis, sempre passa para a recepção.' },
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
export function insideNoticePeriod(startsAt: string, freeHours: number, now = Date.now()): boolean {
    const start = Date.parse(startsAt);
    return !Number.isFinite(start) || start - now < freeHours * 3_600_000;
}

export function appointmentsForAgent(items: readonly UpcomingAppointment[], format: (iso: string) => string, freeHours: number, now = Date.now()): string {
    if (!items.length) return 'Nenhum agendamento futuro encontrado para este telefone.';
    const patients = new Set(items.map((item) => item.patientName));
    const lines = items.map((item) => {
        const inside = insideNoticePeriod(item.start, freeHours, now);
        return `ref ${item.ref}: ${item.patientName}, ${item.serviceName} com ${item.professionalName}, ${format(item.start)}`
            + (inside ? ` (faltam menos de ${freeHours} horas: só a recepção pode mudar)` : '');
    });
    if (patients.size > 1) lines.push('Este telefone tem mais de um paciente: pergunte de quem é o agendamento antes de qualquer mudança.');
    return lines.join('\n');
}

/** What the assistant is told when the feature is on. */
export function appointmentChangeAgentNote(mode: AppointmentChangeMode, canChange: boolean, freeHours: number): string | null {
    if (mode === 'off') return null;
    const T = APPOINTMENT_CHANGE_TOOLS;
    const lines = [
        `Remarcar ou cancelar uma consulta já marcada: esta regra substitui a de só coletar o pedido. Primeiro use ${T.list} para ver os agendamentos deste telefone.`,
        'Se houver mais de um paciente ou mais de um horário, pergunte qual é. Nunca escolha sozinho.',
        `Com menos de ${freeHours} horas para a consulta, não remarque nem cancele: use ${T.request} e diga que a recepção vai responder. Nunca fale em cobrança ou isenção: quem decide é a recepção.`,
    ];
    if (mode === 'auto' && canChange) {
        lines.push(
            `Para remarcar: use ${T.slots}, ofereça até três horários e, depois que a pessoa escolher, pergunte "Posso remarcar para ...?". Só use ${T.reschedule} com confirmado=true depois do "sim".`,
            `Para cancelar: antes, ofereça remarcar. Se a pessoa quiser mesmo cancelar, pergunte com gentileza o motivo, uma vez só (ex.: "Se puder contar, qual o motivo? Isso ajuda a gente a achar um horário melhor para você."). Se ela não quiser dizer, tudo bem: não insista. Não peça detalhes de saúde. Depois pergunte "Posso cancelar a consulta de ...?" e só use ${T.cancel} com confirmado=true depois do "sim", com motivo_categoria e motivo.`,
            'Só diga que remarcou ou cancelou depois que a ferramenta confirmar.',
        );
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
