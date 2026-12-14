/**
 * Running a Fluxo de atendimento inside a conversation. Pure: the service
 * reads and writes the state; this module says what the assistant is told in
 * the current step, which tool it gets to record the answer, which outcome
 * that answer is (the system decides plans, services and professionals, not
 * the model) and where the flow goes next.
 *
 * The state lives in omnichannel_conversations.flow_state.
 */

import {
    SERVICE_FLOW_AUDIENCES, SERVICE_FLOW_STEP_KIND_LABELS, type ServiceFlow, type ServiceFlowAction, type ServiceFlowRoute, type ServiceFlowStep,
    type ServiceFlowsSettings,
} from './service-flows';
import { matchingProfessionals, restrictedUnitOf, type SchedulingSettings } from './scheduling';

export const SERVICE_FLOW_TOOL = 'registrar_etapa';

export interface ServiceFlowAnswer {
    title: string;
    fieldLabel: string;
    outcome: string;
    outcomeLabel: string;
    value: string;
    at: string;
    /** Stable identity for an accepted plan, when known at the time. */
    planId?: string | null;
}

export interface ServiceFlowState {
    route: ServiceFlowRoute;
    flowId: string | null;
    flowName: string | null;
    /** Current step; null when the flow ended (or never ran). */
    stepId: string | null;
    status: 'active' | 'done';
    answers: Record<string, ServiceFlowAnswer>;
    /** Professionals allowed by the "Definir profissional" step; booking offers only them. */
    professionalIds: string[] | null;
    /** Agenda service chosen there, so booking does not ask again. */
    serviceId: string | null;
    updatedAt: string;
}

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : '';
const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Stored state, read defensively; null when absent or broken. */
export function sanitizeServiceFlowState(value: unknown): ServiceFlowState | null {
    const raw = record(value);
    const route = raw.route === 'team' || (SERVICE_FLOW_AUDIENCES as readonly unknown[]).includes(raw.route) ? raw.route as ServiceFlowRoute : null;
    if (!route) return null;
    const answers: Record<string, ServiceFlowAnswer> = {};
    for (const [key, item] of Object.entries(record(raw.answers)).slice(0, 30)) {
        const row = record(item);
        answers[key.slice(0, 40)] = {
            title: text(row.title, 80), fieldLabel: text(row.fieldLabel, 40), outcome: text(row.outcome, 40),
            outcomeLabel: text(row.outcomeLabel, 60), value: text(row.value, 2000), at: text(row.at, 40),
            ...(typeof row.planId === 'string' ? { planId: text(row.planId, 40) } : {}),
        };
    }
    const ids = Array.isArray(raw.professionalIds) ? raw.professionalIds.filter((id): id is string => typeof id === 'string').slice(0, 30) : null;
    return {
        route,
        flowId: text(raw.flowId, 40) || null,
        flowName: text(raw.flowName, 80) || null,
        stepId: text(raw.stepId, 40) || null,
        status: raw.status === 'active' ? 'active' : 'done',
        answers,
        professionalIds: ids,
        serviceId: text(raw.serviceId, 80) || null,
        updatedAt: text(raw.updatedAt, 40),
    };
}

/** The state a conversation starts with, given who wrote and the organization's flows. */
export function startServiceFlowState(route: ServiceFlowRoute, settings: ServiceFlowsSettings, now = new Date().toISOString()): ServiceFlowState {
    const flow = route === 'team' ? null : settings.flows.find((item) => item.audience === route && item.enabled && item.steps.length) ?? null;
    return {
        route, flowId: flow?.id ?? null, flowName: flow?.name ?? null, stepId: flow?.steps[0]?.id ?? null,
        status: flow ? 'active' : 'done', answers: {}, professionalIds: null, serviceId: null, updatedAt: now,
    };
}

/** The flow and step a state points to, when the flow is still on and the step still exists. */
export function currentServiceFlowStep(settings: ServiceFlowsSettings, state: ServiceFlowState | null): { flow: ServiceFlow; step: ServiceFlowStep } | null {
    if (!state || state.status !== 'active' || !state.flowId || !state.stepId) return null;
    const flow = settings.flows.find((item) => item.id === state.flowId && item.enabled);
    const step = flow?.steps.find((item) => item.id === state.stepId);
    return flow && step ? { flow, step } : null;
}

export interface ServiceFlowRunContext {
    insurance: string[];
    /** Services of the knowledge base (Agente de IA). */
    services: string[];
    units: string[];
    scheduling: Pick<SchedulingSettings, 'services' | 'professionals'> & Partial<Pick<SchedulingSettings, 'restrictedUnits' | 'healthPlans'>>;
    /** The agenda tools are available in this conversation. */
    canBook: boolean;
    /** Accepted plan the person told (Plano de saúde step): only professionals who attend it. */
    planId?: string | null;
}

function latestInsuranceAnswer(state: Pick<ServiceFlowState, 'answers'> | null, flow: Pick<ServiceFlow, 'steps'>): ServiceFlowAnswer | undefined {
    const insuranceSteps = new Set(flow.steps.filter((step) => step.kind === 'insurance').map((step) => step.id));
    return Object.entries(state?.answers ?? {}).filter(([id]) => insuranceSteps.has(id))
        .map(([, value]) => value).sort((a, b) => a.at.localeCompare(b.at)).pop();
}

/** The accepted plan told in the flow, as an id of the agenda's plans; null when particular or unknown. */
export function flowPlanId(state: Pick<ServiceFlowState, 'answers'> | null, plans: readonly { id: string; name: string }[], flow: Pick<ServiceFlow, 'steps'>): string | null {
    const answer = latestInsuranceAnswer(state, flow);
    if (!answer || answer.outcome !== 'accepted') return null;
    if (answer.planId) return plans.some((plan) => plan.id === answer.planId) ? answer.planId : null;
    return plans.find((plan) => fold(plan.name) === fold(answer.value))?.id ?? null;
}

/** An accepted name that cannot be mapped must not bypass professional restrictions. */
export function flowHasUnresolvedPlan(state: Pick<ServiceFlowState, 'answers'> | null, plans: readonly { id: string; name: string }[], flow: Pick<ServiceFlow, 'steps'>): boolean {
    return latestInsuranceAnswer(state, flow)?.outcome === 'accepted' && !flowPlanId(state, plans, flow);
}

// ── What the assistant reads ───────────────────────────────────────────────

const ANSWER_HINT: Record<ServiceFlowStep['kind'], string> = {
    choice: 'Quando souber a resposta, chame registrar_etapa com a opção.',
    insurance: 'Quando souber o nome do plano, chame registrar_etapa com ele; o sistema confere se é aceito. Não diga se é aceito antes do retorno.',
    service: 'Quando entender o que a pessoa procura, chame registrar_etapa com o serviço mais próximo da lista (ou "Outro") e um resumo; o sistema confere.',
    form: 'Peça os dados poucos de cada vez. Quando tiver todos, chame registrar_etapa com eles.',
    triage: 'Faça as perguntas na ordem, uma por mensagem, só para registrar: não avalie, não interprete e não oriente. Quando tiver todas as respostas, chame registrar_etapa.',
    professional: 'Pelas respostas já registradas, chame registrar_etapa com a idade de quem será atendido, a unidade, o serviço e se é online ou presencial. O sistema escolhe os profissionais compatíveis; não prometa um profissional antes do retorno.',
    booking: 'Use buscar_horarios e agendar. O agendamento confirmado conclui esta etapa sozinho. Se a pessoa não quiser agendar agora, chame registrar_etapa.',
    info: 'Quando tiver a resposta, chame registrar_etapa com ela.',
};

/** The flow section added to the assistant's instructions. */
export function serviceFlowInstructions(flow: ServiceFlow, step: ServiceFlowStep, state: ServiceFlowState, context: ServiceFlowRunContext): string {
    const lines: string[] = ['', `## Fluxo de atendimento: ${flow.name}`];
    lines.push('Siga as etapas deste fluxo: elas dizem o que descobrir, não o texto exato. Fale com suas palavras, uma pergunta por vez. As regras obrigatórias continuam valendo acima de tudo.');
    if (flow.guidance) lines.push(`Orientação da clínica: ${flow.guidance}`);
    const done = Object.values(state.answers);
    if (done.length) {
        lines.push('', 'Já registrado nesta conversa (não pergunte de novo):');
        for (const answer of done) lines.push(`- ${answer.fieldLabel}: ${answer.value || answer.outcomeLabel}`);
    }
    const position = flow.steps.findIndex((item) => item.id === step.id) + 1;
    lines.push('', `Etapa atual (${position} de ${flow.steps.length}): ${step.title} [${SERVICE_FLOW_STEP_KIND_LABELS[step.kind].name}]`);
    if (step.goal) lines.push(`Objetivo: ${step.goal}`);
    if (step.kind === 'choice') lines.push(`Respostas possíveis: ${step.outcomes.map((outcome) => outcome.label).join('; ')}.`);
    if (step.kind === 'insurance' && context.insurance.length) lines.push(`Convênios aceitos: ${context.insurance.join(', ')}.`);
    if (step.kind === 'service' && context.services.length) lines.push(`Serviços da clínica: ${context.services.join(', ')}.`);
    if (step.kind === 'form') lines.push(`Dados a pedir: ${step.fields.join('; ')}.`);
    if (step.kind === 'triage') {
        lines.push('Perguntas da triagem, nesta ordem:');
        step.questions.forEach((question, index) => lines.push(`${index + 1}. ${question}`));
        lines.push('Ao sinal de sofrimento intenso ou risco, pare o fluxo e siga o protocolo das regras obrigatórias.');
    }
    if (step.kind === 'professional' && context.units.length) lines.push(`Unidades: ${context.units.join(', ')}.`);
    if (step.kind === 'professional') {
        for (const unit of context.scheduling.restrictedUnits ?? []) {
            lines.push(`${unit.name}: ${unit.rule || 'unidade restrita'}. Não ofereça ao público geral.`);
        }
    }
    if (step.kind === 'booking' && state.professionalIds?.length) {
        const names = context.scheduling.professionals.filter((item) => state.professionalIds!.includes(item.id)).map((item) => item.name);
        lines.push(`Ofereça horários só destes profissionais: ${names.join(', ')}.`);
    }
    lines.push(ANSWER_HINT[step.kind]);
    return lines.join('\n');
}

/** The recording tool of the current step (Anthropic tool shape; the OpenAI path converts it). */
export function serviceFlowTool(step: ServiceFlowStep, context: ServiceFlowRunContext) {
    const description = `Registra a resposta da etapa "${step.title}" e devolve o próximo passo.`;
    const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object' as const, properties, required });
    switch (step.kind) {
        case 'choice':
            return { name: SERVICE_FLOW_TOOL, description, input_schema: schema({
                resposta: { type: 'string', enum: step.outcomes.map((outcome) => outcome.key), description: step.outcomes.map((outcome) => `${outcome.key} = ${outcome.label}`).join('; ') },
                detalhe: { type: 'string', description: 'O que a pessoa disse, em poucas palavras.' },
            }, ['resposta']) };
        case 'insurance':
            return { name: SERVICE_FLOW_TOOL, description, input_schema: schema({ plano: { type: 'string', description: 'Nome do plano de saúde, como a pessoa disse.' } }, ['plano']) };
        case 'service':
            return { name: SERVICE_FLOW_TOOL, description, input_schema: schema({
                servico: { type: 'string', enum: [...context.services, 'Outro'], description: 'Serviço da clínica mais próximo do que a pessoa procura, ou Outro.' },
                detalhe: { type: 'string', description: 'O que a pessoa procura e para quem, em poucas palavras.' },
            }, ['servico']) };
        case 'form':
            return { name: SERVICE_FLOW_TOOL, description, input_schema: schema({
                // Property names stay plain ASCII (providers restrict them); the label goes in the description.
                dados: { type: 'object', properties: Object.fromEntries(step.fields.map((field, index) => [`campo_${index + 1}`, { type: 'string', description: field }])), description: 'Cada dado pedido, com o que a pessoa informou.' },
            }, ['dados']) };
        case 'triage':
            return { name: SERVICE_FLOW_TOOL, description, input_schema: schema({
                respostas: {
                    type: 'array', description: 'Uma resposta por pergunta, na ordem.',
                    items: { type: 'object', properties: { pergunta: { type: 'string' }, resposta: { type: 'string' } }, required: ['pergunta', 'resposta'] },
                },
            }, ['respostas']) };
        case 'professional':
            return { name: SERVICE_FLOW_TOOL, description, input_schema: schema({
                idade: { type: 'integer', description: 'Idade, em anos, de quem será atendido.' },
                ...(context.units.length ? { unidade: { type: 'string', enum: context.units, description: 'Unidade escolhida.' } } : {}),
                ...(context.scheduling.services.length ? { servico_id: { type: 'string', enum: context.scheduling.services.map((service) => service.id), description: context.scheduling.services.map((service) => `${service.id} = ${service.name}`).join('; ') } } : {}),
                formato: { type: 'string', enum: ['presencial', 'online'], description: 'Online ou presencial, quando a pessoa disser.' },
            }, ['idade', ...(context.units.length ? ['unidade'] : []), ...(context.scheduling.services.length ? ['servico_id'] : [])]) };
        case 'booking':
            return { name: SERVICE_FLOW_TOOL, description: 'Registra que a pessoa não quis agendar agora.', input_schema: schema({ resposta: { type: 'string', enum: ['declined'] } }, ['resposta']) };
        case 'info':
            return { name: SERVICE_FLOW_TOOL, description, input_schema: schema({ resposta: { type: 'string', description: 'A resposta da pessoa.' } }, ['resposta']) };
    }
}

// ── Deciding the outcome ───────────────────────────────────────────────────

export type ServiceFlowResolution =
    | { ok: true; outcome: string; value: string; planId?: string | null; professionalIds?: string[]; serviceId?: string | null; lead?: { contact_name?: string; email?: string; interest?: string; unit?: string } }
    | { ok: false; message: string };

/** Turns what the assistant recorded into one outcome of the step. */
export function resolveServiceFlowAnswer(step: ServiceFlowStep, input: unknown, context: ServiceFlowRunContext): ServiceFlowResolution {
    const args = record(input);
    switch (step.kind) {
        case 'choice': {
            const outcome = step.outcomes.find((item) => item.key === args.resposta);
            if (!outcome) return { ok: false, message: `Resposta inválida. Use uma destas: ${step.outcomes.map((item) => item.key).join(', ')}.` };
            const detail = text(args.detalhe, 300);
            return { ok: true, outcome: outcome.key, value: detail ? `${outcome.label} (${detail})` : outcome.label };
        }
        case 'insurance': {
            const plan = text(args.plano, 120);
            if (!plan) return { ok: false, message: 'Informe o nome do plano.' };
            const wanted = fold(plan);
            const accepted = context.insurance.find((item) => { const name = fold(item); return name === wanted || (name.length >= 3 && wanted.includes(name)) || (wanted.length >= 3 && name.includes(wanted)); });
            const planId = accepted ? context.scheduling.healthPlans?.find((item) => fold(item.name) === fold(accepted))?.id ?? null : null;
            return { ok: true, outcome: accepted ? 'accepted' : 'not_accepted', value: accepted ?? plan, planId };
        }
        case 'service': {
            const chosen = text(args.servico, 120);
            const detail = text(args.detalhe, 300);
            const match = context.services.find((item) => fold(item) === fold(chosen));
            const value = [match ?? (chosen && chosen !== 'Outro' ? chosen : ''), detail].filter(Boolean).join(': ') || 'Não informado';
            return { ok: true, outcome: match ? 'offered' : 'not_offered', value, ...(match ? { lead: { interest: match } } : {}) };
        }
        case 'form': {
            const data = record(args.dados);
            const values = step.fields.map((field, index) => [field, text(data[`campo_${index + 1}`] ?? data[field], 200)] as const);
            const missing = values.filter(([, value]) => !value).map(([field]) => field);
            if (missing.length) return { ok: false, message: `Ainda faltam: ${missing.join(', ')}. Peça antes de registrar.` };
            const lead: { contact_name?: string; email?: string } = {};
            for (const [field, value] of values) {
                const key = fold(field);
                if (key.startsWith('nome')) lead.contact_name = value;
                else if (key.includes('mail') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) lead.email = value.toLowerCase();
            }
            return { ok: true, outcome: 'completed', value: values.map(([field, value]) => `${field}: ${value}`).join('; '), lead };
        }
        case 'triage': {
            const rows = (Array.isArray(args.respostas) ? args.respostas : []).map((item) => ({ q: text(record(item).pergunta, 200), a: text(record(item).resposta, 500) })).filter((row) => row.a);
            if (rows.length < step.questions.length) return { ok: false, message: `Faltam respostas: são ${step.questions.length} perguntas e vieram ${rows.length}. Faça as que faltam antes de registrar.` };
            return { ok: true, outcome: 'completed', value: step.questions.map((question, index) => `${question} ${rows[index]?.a ?? ''}`.trim()).join('\n') };
        }
        case 'professional': {
            const age = typeof args.idade === 'number' ? Math.trunc(args.idade) : Number.parseInt(String(args.idade ?? ''), 10);
            if (!Number.isFinite(age) || age < 0 || age > 120) return { ok: false, message: 'Informe a idade, em anos, de quem será atendido.' };
            const unit = context.units.find((item) => item === args.unidade) ?? null;
            if (context.units.length && !unit) return { ok: false, message: `Informe a unidade: ${context.units.join(', ')}.` };
            const asked = context.scheduling.services.find((item) => item.id === args.servico_id) ?? null;
            if (context.scheduling.services.length && !asked) return { ok: false, message: 'Informe o serviço da agenda.' };
            // A service that needs another first (e.g. an evaluation only some professionals do) starts with that one.
            const service = (asked?.requiresServiceId && context.scheduling.services.find((item) => item.id === asked.requiresServiceId)) || asked;
            const restricted = restrictedUnitOf(context.scheduling, unit);
            if (restricted) {
                return { ok: false, message: `${restricted.name}: ${restricted.rule || 'unidade restrita'}. Não ofereça ao público geral; registre outra unidade.` };
            }
            const modality = args.formato === 'online' ? 'online' as const : args.formato === 'presencial' ? 'in_person' as const : null;
            const found = matchingProfessionals(context.scheduling, { serviceId: service?.id, unit, age, modality, planId: context.planId ?? null });
            const value = [`${age} anos`, unit, asked && service !== asked ? `${service?.name} (antes de ${asked.name})` : service?.name, modality === 'online' ? 'online' : modality ? 'presencial' : null].filter(Boolean).join(', ');
            return found.length
                ? { ok: true, outcome: 'chosen', value: `${value} → ${found.map((item) => item.name).join(', ')}`, professionalIds: found.map((item) => item.id), serviceId: service?.id ?? null, lead: unit ? { unit } : undefined }
                : { ok: true, outcome: 'none', value: `${value} → nenhum profissional compatível`, professionalIds: [], serviceId: service?.id ?? null, lead: unit ? { unit } : undefined };
        }
        case 'booking':
            return args.resposta === 'declined' ? { ok: true, outcome: 'declined', value: 'Não quis agendar agora' } : { ok: false, message: 'O agendamento se conclui com a ferramenta agendar.' };
        case 'info': {
            const answer = text(args.resposta, 500);
            return answer ? { ok: true, outcome: 'answered', value: answer } : { ok: false, message: 'Informe a resposta.' };
        }
    }
}

/**
 * Records an outcome and moves on. Returns the new state, the actions to
 * run, and what to tell the assistant (the next step, or that the flow ended).
 * A booking step reached without the agenda tools hands over to the team.
 */
export function advanceServiceFlow(flow: ServiceFlow, step: ServiceFlowStep, state: ServiceFlowState, resolution: Extract<ServiceFlowResolution, { ok: true }>, context: ServiceFlowRunContext, now = new Date().toISOString()):
    { state: ServiceFlowState; actions: ServiceFlowAction[]; reply: string } {
    const outcome = step.outcomes.find((item) => item.key === resolution.outcome) ?? step.outcomes[0];
    const actions = [...outcome.actions];
    const ended = actions.some((action) => action.type === 'end') || !outcome.next;
    const next = ended ? null : flow.steps.find((item) => item.id === outcome.next) ?? null;
    const answers = {
        ...state.answers,
        [step.id]: { title: step.title, fieldLabel: step.fieldLabel, outcome: outcome.key, outcomeLabel: outcome.label, value: resolution.value, at: now,
            ...(resolution.planId ? { planId: resolution.planId } : {}) },
    };
    const nextState: ServiceFlowState = {
        ...state, answers, stepId: next?.id ?? null, status: next ? 'active' : 'done', updatedAt: now,
        ...(resolution.professionalIds ? { professionalIds: resolution.professionalIds } : {}),
        ...(resolution.serviceId !== undefined ? { serviceId: resolution.serviceId } : {}),
    };
    const lines = [`Registrado: ${step.fieldLabel} = ${resolution.value} (${outcome.label}).`];
    if (outcome.guidance) lines.push(`Agora: ${outcome.guidance}`);
    if (next?.kind === 'booking' && !context.canBook && !actions.some((action) => action.type === 'handoff')) {
        actions.push({ type: 'handoff', note: `Agendar: ${step.fieldLabel} registrado; a agenda não está liberada para o assistente.` });
        nextState.stepId = null;
        nextState.status = 'done';
        lines.push('A agenda não está liberada para você: diga que a equipe vai confirmar o horário em seguida.');
    } else if (next) {
        lines.push(`Próxima etapa: ${next.title}.${next.goal ? ` Objetivo: ${next.goal}` : ''}`);
    } else {
        lines.push('O fluxo terminou. Siga atendendo normalmente.');
    }
    if (actions.some((action) => action.type === 'handoff')) lines.push('A conversa vai para a equipe depois desta resposta: despeça-se dizendo que a equipe continua.');
    return { state: nextState, actions, reply: lines.join(' ') };
}

/** What the team sees beside the conversation and on the record. */
export interface ServiceFlowSummary {
    route: ServiceFlowRoute;
    flowName: string | null;
    status: 'active' | 'done';
    stepTitle: string | null;
    position: number | null;
    total: number | null;
    answers: { label: string; value: string }[];
}

export function serviceFlowSummary(settings: ServiceFlowsSettings, state: ServiceFlowState | null): ServiceFlowSummary | null {
    if (!state) return null;
    const flow = state.flowId ? settings.flows.find((item) => item.id === state.flowId) ?? null : null;
    const step = state.status === 'active' && flow ? flow.steps.find((item) => item.id === state.stepId) ?? null : null;
    return {
        route: state.route,
        flowName: state.flowName ?? flow?.name ?? null,
        status: step ? 'active' : 'done',
        stepTitle: step?.title ?? null,
        position: step && flow ? flow.steps.indexOf(step) + 1 : null,
        total: flow ? flow.steps.length : null,
        answers: Object.values(state.answers).sort((a, b) => a.at.localeCompare(b.at)).map((answer) => ({ label: answer.fieldLabel || answer.title, value: answer.value || answer.outcomeLabel })),
    };
}
