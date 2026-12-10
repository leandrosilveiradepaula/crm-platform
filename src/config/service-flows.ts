/**
 * Fluxos de atendimento: steps that guide the virtual assistant through a
 * conversation. They do not script the replies. Each step tells the
 * assistant what it must find out; the assistant talks freely, records the
 * answer, and the system picks the next step from the outcomes the
 * organization drew. Stored per organization in app_settings under
 * `service_flows`. Nothing here names a customer.
 *
 * Before any step, the system identifies who wrote: a new contact or someone
 * who is already a patient/customer (see `serviceFlowAudienceFor`). Each
 * audience has its own flow.
 */

export const SERVICE_FLOWS_SETTINGS_KEY = 'service_flows';

export const SERVICE_FLOW_AUDIENCES = ['new_contact', 'patient'] as const;
export type ServiceFlowAudience = typeof SERVICE_FLOW_AUDIENCES[number];

/**
 * What a step asks for, and how its outcome is decided:
 * - choice: the organization lists the options (e.g. Particular / Plano de saúde);
 * - insurance: asks which plan; the system checks it against the accepted plans (Configurações → Agenda → Planos de saúde);
 * - service: asks what the person is looking for; the system checks it against the services offered;
 * - form: asks for the person's data the organization lists and fills the record;
 * - triage: asks the organization's questions, one at a time, and records the answers
 *   (administrative triage: the assistant never evaluates nor gives guidance);
 * - professional: the system keeps only the professionals whose service, unit and age range
 *   (Configurações → Agenda → Profissionais) match what the person needs;
 * - booking: offers times and books with the agenda tools;
 * - info: records a free answer (e.g. the reason for the contact).
 */
export const SERVICE_FLOW_STEP_KINDS = ['choice', 'insurance', 'service', 'form', 'triage', 'professional', 'booking', 'info'] as const;
export type ServiceFlowStepKind = typeof SERVICE_FLOW_STEP_KINDS[number];

/** Outcomes of the kinds the system decides; choice steps have their own. */
export const SERVICE_FLOW_FIXED_OUTCOMES: Record<Exclude<ServiceFlowStepKind, 'choice'>, { key: string; label: string }[]> = {
    insurance: [{ key: 'accepted', label: 'Plano aceito' }, { key: 'not_accepted', label: 'Plano não aceito' }],
    service: [{ key: 'offered', label: 'A clínica oferece' }, { key: 'not_offered', label: 'A clínica não oferece' }],
    form: [{ key: 'completed', label: 'Dados preenchidos' }],
    triage: [{ key: 'completed', label: 'Triagem respondida' }],
    professional: [{ key: 'chosen', label: 'Encontrou profissional' }, { key: 'none', label: 'Nenhum profissional compatível' }],
    booking: [{ key: 'booked', label: 'Agendou' }, { key: 'declined', label: 'Não quis agendar agora' }],
    info: [{ key: 'answered', label: 'Respondeu' }],
};

export const SERVICE_FLOW_ACTION_TYPES = ['move_stage', 'handoff', 'task', 'end'] as const;
export type ServiceFlowActionType = typeof SERVICE_FLOW_ACTION_TYPES[number];

export type ServiceFlowAction =
    | { type: 'move_stage'; stage: string }
    | { type: 'handoff'; note: string }
    | { type: 'task'; title: string }
    | { type: 'end' };

export interface ServiceFlowOutcome {
    key: string;
    label: string;
    /** What the assistant should say or do on this outcome, in its own words. */
    guidance: string;
    actions: ServiceFlowAction[];
    /** Next step id; null ends the flow (the assistant goes on answering questions). */
    next: string | null;
}

export interface ServiceFlowStep {
    id: string;
    kind: ServiceFlowStepKind;
    title: string;
    /** What the assistant must find out or do in this step. */
    goal: string;
    /** Label of the answer on the conversation and the record (e.g. "Plano"). */
    fieldLabel: string;
    /** form: the data to ask for (e.g. "Nome completo", "Data de nascimento"). */
    fields: string[];
    /** triage: the questions, asked in this order. */
    questions: string[];
    outcomes: ServiceFlowOutcome[];
}

export interface ServiceFlow {
    id: string;
    audience: ServiceFlowAudience;
    name: string;
    enabled: boolean;
    /** Overall instruction, valid in every step. */
    guidance: string;
    steps: ServiceFlowStep[];
}

export interface ServiceFlowsSettings {
    flows: ServiceFlow[];
}

export const SERVICE_FLOW_LIMITS = {
    flows: SERVICE_FLOW_AUDIENCES.length, steps: 12, outcomes: 6, actions: 4,
    fields: 12, questions: 20, question: 200,
    name: 80, title: 80, goal: 600, guidance: 400, flowGuidance: 800, field: 40, label: 60, note: 200, task: 120, id: 40,
} as const;

export const SERVICE_FLOW_AUDIENCE_LABELS: Record<ServiceFlowAudience, { name: string; hint: string }> = {
    new_contact: { name: 'Contato novo', hint: 'O telefone ainda não tem ficha de paciente.' },
    patient: { name: 'Já é paciente', hint: 'Tem ficha em acompanhamento, com horário marcado ou com alta.' },
};

export const SERVICE_FLOW_STEP_KIND_LABELS: Record<ServiceFlowStepKind, { name: string; hint: string }> = {
    choice: { name: 'Pergunta com opções', hint: 'Você define as respostas possíveis e o caminho de cada uma.' },
    insurance: { name: 'Plano de saúde', hint: 'Pergunta o plano e confere na lista de convênios aceitos.' },
    service: { name: 'Serviço procurado', hint: 'Entende o que a pessoa procura e confere nos serviços da clínica.' },
    form: { name: 'Cadastro', hint: 'Pede os dados que você escolher e preenche a ficha.' },
    triage: { name: 'Triagem', hint: 'Faz as perguntas da clínica, uma por vez, e guarda as respostas na ficha.' },
    professional: { name: 'Definir profissional', hint: 'Fica só com quem atende o serviço, a unidade e a idade da pessoa (cadastro em Configurações → Agenda).' },
    booking: { name: 'Agendamento', hint: 'Oferece horários livres e agenda pela agenda da clínica.' },
    info: { name: 'Informação', hint: 'Registra uma resposta livre, como o motivo do contato.' },
};

export const SERVICE_FLOW_ACTION_LABELS: Record<ServiceFlowActionType, string> = {
    move_stage: 'Mover na jornada',
    handoff: 'Passar para a equipe',
    task: 'Criar tarefa para a equipe',
    end: 'Encerrar o fluxo',
};

// ── Sanitizing ─────────────────────────────────────────────────────────────

const text = (value: unknown, max: number) =>
    typeof value === 'string' ? value.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max) : '';

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

const oneOf = <T extends string>(value: unknown, options: readonly T[]): T | null =>
    typeof value === 'string' && (options as readonly string[]).includes(value) ? value as T : null;

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const cleanId = (value: unknown): string | null => {
    const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return ID_PATTERN.test(id) ? id : null;
};

/** A short id for a new step or option (client side). */
export function newServiceFlowId(prefix = 'e'): string {
    return `${prefix}${Math.random().toString(36).slice(2, 9)}`;
}

/** Outcome key from a label ("Plano de saúde" → "plano-de-saude"). */
export function serviceFlowOutcomeKey(label: string): string {
    const key = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return key || 'opcao';
}

function sanitizeAction(value: unknown): ServiceFlowAction | null {
    const raw = record(value);
    const L = SERVICE_FLOW_LIMITS;
    switch (oneOf(raw.type, SERVICE_FLOW_ACTION_TYPES)) {
        case 'move_stage': { const stage = text(raw.stage, L.label); return stage ? { type: 'move_stage', stage } : null; }
        case 'handoff': return { type: 'handoff', note: text(raw.note, L.note) };
        case 'task': { const title = text(raw.title, L.task); return title ? { type: 'task', title } : null; }
        case 'end': return { type: 'end' };
        default: return null;
    }
}

function sanitizeOutcome(value: unknown, fallbackKey: string, fallbackLabel: string): ServiceFlowOutcome {
    const raw = record(value);
    const L = SERVICE_FLOW_LIMITS;
    const seen = new Set<ServiceFlowActionType>();
    const actions = (Array.isArray(raw.actions) ? raw.actions : []).map(sanitizeAction)
        .filter((action): action is ServiceFlowAction => {
            // One action of each type is enough; tasks may repeat.
            if (!action || (action.type !== 'task' && seen.has(action.type))) return false;
            seen.add(action.type);
            return true;
        }).slice(0, L.actions);
    return {
        key: fallbackKey,
        label: text(raw.label, L.label) || fallbackLabel,
        guidance: text(raw.guidance, L.guidance),
        actions,
        next: cleanId(raw.next),
    };
}

function sanitizeStep(value: unknown): ServiceFlowStep | null {
    const raw = record(value);
    const L = SERVICE_FLOW_LIMITS;
    const id = cleanId(raw.id);
    const kind = oneOf(raw.kind, SERVICE_FLOW_STEP_KINDS);
    const title = text(raw.title, L.title);
    if (!id || !kind || !title) return null;
    const stored = Array.isArray(raw.outcomes) ? raw.outcomes : [];
    let outcomes: ServiceFlowOutcome[];
    if (kind === 'choice') {
        const keys = new Set<string>();
        outcomes = stored.map((item) => {
            const row = record(item);
            const label = text(row.label, L.label);
            if (!label) return null;
            let key = cleanId(row.key) || serviceFlowOutcomeKey(label);
            while (keys.has(key)) key = `${key.slice(0, 36)}-${keys.size}`;
            keys.add(key);
            return sanitizeOutcome(row, key, label);
        }).filter((item): item is ServiceFlowOutcome => item !== null).slice(0, L.outcomes);
    } else {
        // The system decides these outcomes; keep their keys fixed, whatever was sent.
        outcomes = SERVICE_FLOW_FIXED_OUTCOMES[kind].map((fixed) =>
            sanitizeOutcome(stored.find((item) => record(item).key === fixed.key), fixed.key, fixed.label));
    }
    const strings = (input: unknown, max: number, length: number) => {
        const seen = new Set<string>();
        return (Array.isArray(input) ? input : []).map((item) => text(item, length)).filter((item) => {
            const key = item.toLowerCase();
            if (!item || seen.has(key)) return false;
            seen.add(key);
            return true;
        }).slice(0, max);
    };
    return {
        id, kind, title, goal: text(raw.goal, L.goal), fieldLabel: text(raw.fieldLabel, L.field) || title.slice(0, L.field),
        fields: kind === 'form' ? strings(raw.fields, L.fields, L.label) : [],
        questions: kind === 'triage' ? strings(raw.questions, L.questions, L.question) : [],
        outcomes,
    };
}

function sanitizeFlow(value: unknown): ServiceFlow | null {
    const raw = record(value);
    const L = SERVICE_FLOW_LIMITS;
    const audience = oneOf(raw.audience, SERVICE_FLOW_AUDIENCES);
    if (!audience) return null;
    const ids = new Set<string>();
    const steps = (Array.isArray(raw.steps) ? raw.steps : []).map(sanitizeStep)
        .filter((step): step is ServiceFlowStep => {
            if (!step || ids.has(step.id)) return false;
            ids.add(step.id);
            return true;
        }).slice(0, L.steps);
    const known = new Set(steps.map((step) => step.id));
    // A path never points to a missing step or back to its own step.
    for (const step of steps) {
        for (const outcome of step.outcomes) {
            if (outcome.next && (!known.has(outcome.next) || outcome.next === step.id)) outcome.next = null;
        }
    }
    return {
        id: cleanId(raw.id) || audience.replace('_', '-'),
        audience,
        name: text(raw.name, L.name) || SERVICE_FLOW_AUDIENCE_LABELS[audience].name,
        enabled: raw.enabled === true && steps.length > 0,
        guidance: text(raw.guidance, L.flowGuidance),
        steps,
    };
}

/**
 * Accepts anything (stored JSON or client input) and returns a safe,
 * bounded configuration with one flow per audience. Nothing stored yet
 * returns the ready-made templates, turned off.
 */
export function sanitizeServiceFlowsSettings(value: unknown, defaults = defaultServiceFlows()): ServiceFlowsSettings {
    const raw = record(value);
    if (!Array.isArray(raw.flows)) return defaults;
    const flows: ServiceFlow[] = [];
    for (const audience of SERVICE_FLOW_AUDIENCES) {
        const flow = raw.flows.map(sanitizeFlow).find((item) => item?.audience === audience);
        flows.push(flow ?? defaults.flows.find((item) => item.audience === audience)!);
    }
    return { flows };
}

// ── Checks shown in the editor ─────────────────────────────────────────────

export interface ServiceFlowIssue { stepId: string | null; message: string }

/** What would make a flow misbehave, in plain words; the editor shows them before saving. */
export interface ServiceFlowCheckContext {
    stageKeys: string[];
    insurance: string[];
    services: string[];
    units: string[];
    professionals: { name: string; units: string[]; ageMin: number | null; ageMax: number | null }[];
    agentCanBook: boolean;
}

export function serviceFlowIssues(flow: ServiceFlow, context: ServiceFlowCheckContext): ServiceFlowIssue[] {
    const issues: ServiceFlowIssue[] = [];
    if (!flow.steps.length) issues.push({ stepId: null, message: 'O fluxo não tem etapas.' });
    const reachable = new Set<string>();
    const visit = (id: string | undefined) => {
        if (!id || reachable.has(id)) return;
        reachable.add(id);
        flow.steps.find((step) => step.id === id)?.outcomes.forEach((outcome) => visit(outcome.next ?? undefined));
    };
    visit(flow.steps[0]?.id);
    for (const step of flow.steps) {
        if (!step.goal) issues.push({ stepId: step.id, message: `"${step.title}": diga ao assistente o que ele precisa descobrir.` });
        if (step.kind === 'choice' && step.outcomes.length < 2) issues.push({ stepId: step.id, message: `"${step.title}": uma pergunta com opções precisa de pelo menos duas respostas.` });
        if (step.kind === 'insurance' && !context.insurance.length) issues.push({ stepId: step.id, message: `"${step.title}": cadastre os planos aceitos em Configurações → Agenda → Planos de saúde.` });
        if (step.kind === 'service' && !context.services.length) issues.push({ stepId: step.id, message: `"${step.title}": cadastre os serviços em Configurações → Agenda → Serviços.` });
        if (step.kind === 'form' && !step.fields.length) issues.push({ stepId: step.id, message: `"${step.title}": escolha os dados que o assistente vai pedir.` });
        if (step.kind === 'triage' && !step.questions.length) issues.push({ stepId: step.id, message: `"${step.title}": cadastre as perguntas da triagem.` });
        if (step.kind === 'professional') {
            if (!context.professionals.length) issues.push({ stepId: step.id, message: `"${step.title}": cadastre os profissionais em Configurações → Agenda.` });
            const open = context.professionals.filter((professional) => professional.ageMin === null && professional.ageMax === null).map((professional) => professional.name);
            if (open.length) issues.push({ stepId: step.id, message: `"${step.title}": ${open.join(', ')} sem faixa de idade (atende qualquer idade).` });
            const stray = context.professionals.flatMap((professional) => professional.units.filter((unit) => !context.units.includes(unit)).map((unit) => `${professional.name} (${unit})`));
            if (stray.length) issues.push({ stepId: step.id, message: `"${step.title}": unidade que não existe mais em ${stray.join(', ')}.` });
        }
        if (step.kind === 'booking' && !context.agentCanBook) issues.push({ stepId: step.id, message: `"${step.title}": ligue "Marcar consultas sozinho" em Agente de IA → Diretrizes; até lá ele passa o agendamento para a equipe.` });
        if (!reachable.has(step.id)) issues.push({ stepId: step.id, message: `"${step.title}": nenhuma resposta leva a esta etapa.` });
        for (const outcome of step.outcomes) {
            for (const action of outcome.actions) {
                if (action.type === 'move_stage' && !context.stageKeys.includes(action.stage)) {
                    issues.push({ stepId: step.id, message: `"${step.title}" → "${outcome.label}": a etapa da jornada não existe mais.` });
                }
            }
        }
    }
    return issues;
}

/** Steps in the order a conversation meets them (depth-first from the first), then the unreachable ones. */
export function serviceFlowStepOrder(flow: ServiceFlow): ServiceFlowStep[] {
    const byId = new Map(flow.steps.map((step) => [step.id, step]));
    const order: ServiceFlowStep[] = [];
    const seen = new Set<string>();
    const visit = (id: string | null | undefined) => {
        if (!id || seen.has(id)) return;
        const step = byId.get(id);
        if (!step) return;
        seen.add(id);
        order.push(step);
        step.outcomes.forEach((outcome) => visit(outcome.next));
    };
    visit(flow.steps[0]?.id);
    return [...order, ...flow.steps.filter((step) => !seen.has(step.id))];
}

// ── Who wrote ──────────────────────────────────────────────────────────────

/** Who wrote: someone of the team skips the assistant and goes straight to a person. */
export type ServiceFlowRoute = ServiceFlowAudience | 'team';

export const SERVICE_FLOW_TEAM_ROUTE = {
    name: 'Equipe',
    hint: 'Telefone de um profissional (Configurações → Agenda) ou de quem usa o CRM. O assistente não responde: vai direto para a atendente, fora da fila de clientes.',
} as const;

/** The team first; then patient or new contact by `serviceFlowAudienceFor`. */
export function serviceFlowRouteFor(input: { isTeam: boolean; phase: 'arrival' | 'care' | 'after' | null; kind: string | null; hasAppointment: boolean }): ServiceFlowRoute {
    return input.isTeam ? 'team' : serviceFlowAudienceFor(input);
}

/**
 * New contact or patient. A patient has a record past the arrival phase of
 * the journey (booked, in care, discharged or reactivated), or any
 * appointment on the agenda. Everyone else is a new contact.
 */
export function serviceFlowAudienceFor(input: { phase: 'arrival' | 'care' | 'after' | null; kind: string | null; hasAppointment: boolean }): ServiceFlowAudience {
    if (input.hasAppointment) return 'patient';
    if (input.phase === 'care' || input.phase === 'after') return 'patient';
    if (input.kind === 'won' || input.kind === 'closed') return 'patient';
    return 'new_contact';
}

// ── Ready-made flows ───────────────────────────────────────────────────────

type StepDraft = Pick<ServiceFlowStep, 'id' | 'kind' | 'title' | 'fieldLabel' | 'goal' | 'outcomes'> & Partial<ServiceFlowStep>;
const step = (draft: StepDraft): ServiceFlowStep => ({ fields: [], questions: [], ...draft });
const outcome = (key: string, label: string, next: string | null, actions: ServiceFlowAction[] = [], guidance = ''): ServiceFlowOutcome =>
    ({ key, label, guidance, actions, next });

/**
 * The first contact of a clinic (service, payment, data, triage,
 * professional, booking) and the path of patients. Turned off until the
 * clinic reviews them; every step can be changed, moved or removed.
 */
export function defaultServiceFlows(): ServiceFlowsSettings {
    return {
        flows: [
            {
                id: 'primeiro-atendimento',
                audience: 'new_contact',
                name: 'Primeiro atendimento',
                enabled: false,
                guidance: 'Acolha a pessoa e conduza uma etapa de cada vez, com uma pergunta por mensagem. Se ela trouxer uma dúvida no meio, responda e volte para a etapa.',
                steps: [
                    step({
                        id: 'servico', kind: 'service', title: 'Serviço procurado', fieldLabel: 'Interesse',
                        goal: 'Entenda que atendimento a pessoa procura e para quem é (ela mesma, um filho, o casal) e confira se a clínica oferece.',
                        outcomes: [
                            outcome('offered', 'A clínica oferece', 'pagamento'),
                            outcome('not_offered', 'A clínica não oferece', null, [{ type: 'handoff', note: 'Procura um serviço que a clínica não oferece.' }],
                                'Diga com cuidado que a clínica não oferece esse atendimento e que a equipe pode orientar.'),
                        ],
                    }),
                    step({
                        id: 'pagamento', kind: 'choice', title: 'Particular ou plano', fieldLabel: 'Atendimento',
                        goal: 'Descubra se a pessoa quer atendimento particular ou pelo plano de saúde.',
                        outcomes: [
                            outcome('particular', 'Particular', 'cadastro'),
                            outcome('plano', 'Plano de saúde', 'plano'),
                        ],
                    }),
                    step({
                        id: 'plano', kind: 'insurance', title: 'Qual plano', fieldLabel: 'Plano',
                        goal: 'Pergunte qual é o plano de saúde da pessoa.',
                        outcomes: [
                            outcome('accepted', 'Plano aceito', 'cadastro'),
                            outcome('not_accepted', 'Plano não aceito', 'seguir-particular', [],
                                'Explique com cuidado que a clínica não atende por esse plano e pergunte se ela gostaria de seguir no particular.'),
                        ],
                    }),
                    step({
                        id: 'seguir-particular', kind: 'choice', title: 'Seguir no particular?', fieldLabel: 'Seguir no particular',
                        goal: 'Descubra se a pessoa quer seguir com o atendimento particular.',
                        outcomes: [
                            outcome('sim', 'Sim', 'cadastro'),
                            outcome('nao', 'Não', null, [{ type: 'move_stage', stage: 'Perdido' }, { type: 'end' }], 'Agradeça o contato e diga que a clínica fica à disposição.'),
                        ],
                    }),
                    step({
                        id: 'cadastro', kind: 'form', title: 'Cadastro', fieldLabel: 'Cadastro',
                        goal: 'Peça os dados para o cadastro, poucos de cada vez.',
                        fields: ['Nome completo', 'Data de nascimento', 'E-mail'],
                        outcomes: [outcome('completed', 'Dados preenchidos', 'triagem', [{ type: 'move_stage', stage: 'Triagem' }])],
                    }),
                    step({
                        id: 'triagem', kind: 'triage', title: 'Triagem', fieldLabel: 'Triagem',
                        goal: 'Faça as perguntas da triagem, uma por vez, e registre as respostas sem avaliar nem orientar.',
                        questions: [
                            'O atendimento é para você ou para outra pessoa? Qual a idade de quem será atendido?',
                            'Em qual unidade prefere ser atendido?',
                            'Quais dias e períodos são melhores para você?',
                            'Em poucas palavras, o que motivou a procura?',
                        ],
                        outcomes: [outcome('completed', 'Triagem respondida', 'profissional')],
                    }),
                    step({
                        id: 'profissional', kind: 'professional', title: 'Definir profissional', fieldLabel: 'Profissional',
                        goal: 'Pelas respostas, informe a idade de quem será atendido, a unidade e o serviço. O sistema fica só com os profissionais compatíveis.',
                        outcomes: [
                            outcome('chosen', 'Encontrou profissional', 'agendar'),
                            outcome('none', 'Nenhum profissional compatível', null, [{ type: 'handoff', note: 'Triagem feita: nenhum profissional compatível com idade, unidade e serviço.' }],
                                'Diga que a equipe vai indicar o profissional e voltar com os horários.'),
                        ],
                    }),
                    step({
                        id: 'agendar', kind: 'booking', title: 'Agendamento', fieldLabel: 'Horário',
                        goal: 'Ofereça os próximos horários livres do profissional definido e agende o que a pessoa escolher.',
                        outcomes: [
                            outcome('booked', 'Agendou', null, [{ type: 'move_stage', stage: 'Avaliação agendada' }, { type: 'end' }], 'Confirme dia, horário e local.'),
                            outcome('declined', 'Não quis agendar agora', null, [{ type: 'task', title: 'Retomar o agendamento' }], 'Diga que pode chamar quando quiser agendar.'),
                        ],
                    }),
                ],
            },
            {
                id: 'paciente',
                audience: 'patient',
                name: 'Atendimento ao paciente',
                enabled: false,
                guidance: 'A pessoa já é paciente: não repita perguntas de primeiro atendimento. Seja breve e acolhedor.',
                steps: [
                    step({
                        id: 'assunto', kind: 'choice', title: 'Assunto', fieldLabel: 'Assunto',
                        goal: 'Entenda o que a pessoa precisa.',
                        outcomes: [
                            outcome('remarcar', 'Remarcar horário', 'remarcar', [], 'Ofereça novos horários com o mesmo profissional.'),
                            outcome('cancelar', 'Cancelar horário', null, [{ type: 'handoff', note: 'Pediu para cancelar um horário.' }], 'Confirme qual horário e diga que a equipe vai registrar.'),
                            outcome('duvida', 'Dúvida', null, [{ type: 'end' }], 'Responda com a base de conhecimento.'),
                            outcome('equipe', 'Falar com a equipe', null, [{ type: 'handoff', note: 'Paciente pediu para falar com a equipe.' }], 'Diga que a equipe vai responder.'),
                        ],
                    }),
                    step({
                        id: 'remarcar', kind: 'booking', title: 'Novo horário', fieldLabel: 'Novo horário',
                        goal: 'Ofereça horários livres e agende o que a pessoa escolher.',
                        outcomes: [
                            outcome('booked', 'Agendou', null, [{ type: 'task', title: 'Liberar o horário antigo na agenda' }, { type: 'end' }], 'Confirme o novo dia e horário.'),
                            outcome('declined', 'Não quis agendar agora', null, [{ type: 'handoff', note: 'Paciente quer remarcar, mas não escolheu horário.' }]),
                        ],
                    }),
                ],
            },
        ],
    };
}
