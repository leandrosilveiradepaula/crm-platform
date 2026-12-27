import { sanitizeAppointmentChangeMode, type AppointmentChangeMode } from './reception-automation';
/**
 * Virtual assistant (service agent) configuration per organization, stored in
 * app_settings under `service_agent`. This is the knowledge base and the
 * behaviour the organization validates; the assistant only answers once a
 * channel (e.g. the official WhatsApp Business Platform) and an AI provider
 * key are configured on the server. Nothing here names a customer.
 */

export const SERVICE_AGENT_SETTINGS_KEY = 'service_agent';

export const SERVICE_AGENT_TONES = ['welcoming', 'professional', 'direct'] as const;
export type ServiceAgentTone = typeof SERVICE_AGENT_TONES[number];
export const SERVICE_AGENT_TONE_LABELS: Record<ServiceAgentTone, string> = {
    welcoming: 'Acolhedor',
    professional: 'Profissional',
    direct: 'Direto',
};
const TONE_INSTRUCTIONS: Record<ServiceAgentTone, string> = {
    welcoming: 'Fale de forma acolhedora, calma e respeitosa, com frases curtas.',
    professional: 'Fale de forma cordial e profissional, com frases curtas.',
    direct: 'Fale de forma cordial e objetiva, indo direto ao ponto.',
};

export const SERVICE_AGENT_MODALITIES = ['in_person', 'online', 'both'] as const;
export type ServiceAgentModality = typeof SERVICE_AGENT_MODALITIES[number];
export const SERVICE_AGENT_MODALITY_LABELS: Record<ServiceAgentModality, string> = {
    in_person: 'Presencial',
    online: 'On-line',
    both: 'Presencial e on-line',
};

export const SERVICE_AGENT_PRICE_POLICIES = ['inform', 'handoff'] as const;
export type ServiceAgentPricePolicy = typeof SERVICE_AGENT_PRICE_POLICIES[number];
export const SERVICE_AGENT_PRICE_POLICY_LABELS: Record<ServiceAgentPricePolicy, string> = {
    inform: 'O assistente informa os valores cadastrados nos serviços',
    handoff: 'O assistente não informa valores e passa para a equipe',
};

export interface ServiceAgentService { name: string; details: string }
export interface ServiceAgentUnit { name: string; address: string; modality: ServiceAgentModality; hours: string }
/**
 * A validated answer: the team finds it in Conversas → Respostas prontas;
 * when `assistant` is on, the AI assistant answers with it too.
 */
export interface ServiceAgentFaq { question: string; answer: string; assistant: boolean }

export interface ServiceAgentSettings {
    assistantName: string;
    tone: ServiceAgentTone;
    greeting: string;
    /** Privacy notice (LGPD) sent with the first reply of each conversation. */
    privacyNotice: string;
    about: string;
    services: ServiceAgentService[];
    units: ServiceAgentUnit[];
    insurance: string[];
    teamHours: string;
    pricePolicy: ServiceAgentPricePolicy;
    faq: ServiceAgentFaq[];
    handoffTopics: string[];
    /** Health-care organizations: no clinical care and the crisis protocol. */
    healthMode: boolean;
    /** Remarcar e cancelar pelo assistente (off by default). */
    appointmentChanges: AppointmentChangeMode;
}

export const SERVICE_AGENT_LIMITS = {
    name: 60, short: 120, item: 80, details: 400, address: 200, hours: 200,
    greeting: 500, privacyNotice: 600, about: 1500, question: 200, answer: 2500, teamHours: 300,
    services: 30, units: 10, insurance: 30, faq: 80, handoffTopics: 20,
} as const;

/**
 * The assistant answers at most this many times in one conversation per hour. A contact (or a loop between two
 * automatic senders) that goes past it is handed to the team, so nobody pays for or waits on an endless exchange.
 */
export const AGENT_REPLIES_PER_HOUR = 20;

/** Replies the assistant already sent in the last hour, from the latest messages of the conversation. */
export function agentRepliesInLastHour(messages: { senderType: string; createdAt: string }[], now = Date.now()): number {
    const since = now - 3_600_000;
    return messages.filter((message) => message.senderType === 'agent' && Date.parse(message.createdAt) > since).length;
}

/** Reference documents: only their extracted text is kept. */
export const SERVICE_AGENT_DOCUMENT_LIMITS = {
    fileBytes: 5 * 1024 * 1024,
    chars: 200_000,
    documents: 30,
    titleLength: 120,
} as const;
export const SERVICE_AGENT_DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'csv'] as const;

export interface ServiceAgentDocument {
    id: string;
    title: string;
    source: 'file' | 'text';
    fileName: string | null;
    charCount: number;
    enabled: boolean;
    createdAt: string;
    excerpt: string;
}

/** Title shown for a document: trimmed, bounded, never empty. */
export function cleanServiceAgentDocumentTitle(value: unknown, fallback = 'Documento'): string {
    const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, SERVICE_AGENT_DOCUMENT_LIMITS.titleLength) : '';
    return title || fallback.slice(0, SERVICE_AGENT_DOCUMENT_LIMITS.titleLength) || 'Documento';
}

export function defaultServiceAgentSettings(healthMode = false): ServiceAgentSettings {
    return {
        assistantName: 'Assistente virtual',
        tone: healthMode ? 'welcoming' : 'professional',
        greeting: '',
        privacyNotice: '',
        about: '',
        services: [],
        units: [],
        insurance: [],
        teamHours: '',
        pricePolicy: 'handoff',
        faq: [],
        handoffTopics: ['Pedido para falar com uma pessoa', 'Reclamação ou insatisfação'],
        healthMode,
        appointmentChanges: 'off',
    };
}

const text = (value: unknown, max: number) =>
    typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : '';

const list = <T>(value: unknown, max: number, map: (item: unknown) => T | null): T[] =>
    Array.isArray(value) ? value.map(map).filter((item): item is T => item !== null).slice(0, max) : [];

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
    typeof value === 'string' && (options as readonly string[]).includes(value) ? value as T : fallback;

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Accepts anything (stored JSON or client input) and returns a safe, bounded configuration. */
export function sanitizeServiceAgentSettings(value: unknown, healthModeDefault = false): ServiceAgentSettings {
    const raw = record(value);
    const defaults = defaultServiceAgentSettings(typeof raw.healthMode === 'boolean' ? raw.healthMode : healthModeDefault);
    const L = SERVICE_AGENT_LIMITS;
    const strings = (input: unknown, max: number, length: number) => {
        const seen = new Set<string>();
        return list(input, max, (item) => {
            const cleaned = text(item, length);
            const key = cleaned.toLowerCase();
            if (!cleaned || seen.has(key)) return null;
            seen.add(key);
            return cleaned;
        });
    };
    return {
        assistantName: text(raw.assistantName, L.name) || defaults.assistantName,
        tone: oneOf(raw.tone, SERVICE_AGENT_TONES, defaults.tone),
        greeting: text(raw.greeting, L.greeting),
        privacyNotice: text(raw.privacyNotice, L.privacyNotice),
        about: text(raw.about, L.about),
        services: list(raw.services, L.services, (item) => {
            const row = record(item);
            const name = text(row.name, L.item);
            return name ? { name, details: text(row.details, L.details) } : null;
        }),
        units: list(raw.units, L.units, (item) => {
            const row = record(item);
            const name = text(row.name, L.item);
            return name ? {
                name, address: text(row.address, L.address),
                modality: oneOf(row.modality, SERVICE_AGENT_MODALITIES, 'in_person'), hours: text(row.hours, L.hours),
            } : null;
        }),
        insurance: strings(raw.insurance, L.insurance, L.item),
        teamHours: text(raw.teamHours, L.teamHours),
        pricePolicy: oneOf(raw.pricePolicy, SERVICE_AGENT_PRICE_POLICIES, defaults.pricePolicy),
        faq: list(raw.faq, L.faq, (item) => {
            const row = record(item);
            const question = text(row.question, L.question);
            const answer = text(row.answer, L.answer);
            return question && answer ? { question, answer, assistant: row.assistant !== false } : null;
        }),
        handoffTopics: Object.prototype.hasOwnProperty.call(raw, 'handoffTopics') ? strings(raw.handoffTopics, L.handoffTopics, L.short) : defaults.handoffTopics,
        healthMode: defaults.healthMode,
        appointmentChanges: sanitizeAppointmentChangeMode(raw.appointmentChanges),
    };
}

/** The validated answers the assistant uses (the others are only for the team). */
export function assistantFaq(settings: Pick<ServiceAgentSettings, 'faq'>): ServiceAgentFaq[] {
    return settings.faq.filter((item) => item.assistant !== false);
}

/** Rules the organization cannot edit or turn off. */
export function serviceAgentFixedRules(settings: Pick<ServiceAgentSettings, 'healthMode'>): string[] {
    const rules = [
        'Diz na primeira mensagem da conversa que é um assistente virtual; depois disso não se apresenta de novo nem repete a saudação. Passa para uma pessoa sempre que o contato pedir.',
        'Só usa as informações desta configuração e nunca inventa dados (valores, prazos, horários, convênios). Quando não souber, diz que a equipe vai responder e passa a conversa.',
        'Nunca confirma um agendamento sem o retorno do sistema de agenda da organização.',
        'Pede e guarda só os dados necessários para o atendimento (LGPD).',
    ];
    if (settings.healthMode) {
        rules.push(
            'Não faz atendimento, triagem clínica, diagnóstico, prescrição nem orientação terapêutica.',
            'Ao sinal de sofrimento intenso ou risco à vida, para o fluxo, chama a equipe na hora e informa o CVV (188, 24 horas) e o SAMU (192).',
        );
    }
    return rules;
}

/**
 * The instructions the assistant receives, built only from the organization's
 * configuration and the fixed rules. Shown to the administrator as a preview.
 */
export function buildServiceAgentInstructions(
    settings: ServiceAgentSettings,
    organizationName = 'a organização',
    documents: { title: string; content: string }[] = [],
): string {
    const lines: string[] = [];
    const org = organizationName.trim() || 'a organização';
    lines.push(`Você é ${settings.assistantName}, o assistente virtual de atendimento de ${org}. ${TONE_INSTRUCTIONS[settings.tone]}`);
    if (settings.greeting) lines.push('', `Saudação inicial (só na primeira resposta da conversa; depois, vá direto ao assunto): ${settings.greeting}`);
    if (settings.privacyNotice) lines.push('', `Aviso de privacidade: na primeira resposta de cada conversa, inclua este aviso com estas palavras: "${settings.privacyNotice}"`);
    if (settings.about) lines.push('', 'Sobre a organização:', settings.about);
    if (settings.services.length) {
        lines.push('', 'Serviços:');
        for (const service of settings.services) lines.push(`- ${service.name}${service.details ? `: ${service.details}` : ''}`);
    }
    if (settings.units.length) {
        lines.push('', 'Unidades:');
        for (const unit of settings.units) {
            const parts = [SERVICE_AGENT_MODALITY_LABELS[unit.modality], unit.address, unit.hours].filter(Boolean);
            lines.push(`- ${unit.name} (${parts.join('; ')})`);
        }
    }
    if (settings.insurance.length) lines.push('', `Convênios aceitos: ${settings.insurance.join(', ')}.`);
    if (settings.teamHours) lines.push('', `Horário da equipe humana: ${settings.teamHours}. Fora dele, avise que a equipe responde no próximo horário.`);
    lines.push('', settings.pricePolicy === 'inform'
        ? 'Valores: informe apenas os valores descritos nos serviços e nas respostas validadas abaixo. Cada serviço traz o valor particular e, para cada convênio que cobra coparticipação, o valor por sessão que o paciente paga à clínica via Pix; nesse caso, é o mesmo valor que o convênio paga à clínica. Se a coparticipação do plano não estiver ativada, não cobre nem informe valor ao paciente. Se o plano não aparece no serviço, não diga valor nem se cobre; diga que a equipe confirma.'
        : 'Valores: não informe valores, mesmo que apareçam nas respostas abaixo; diga que a equipe vai passar essa informação e passe a conversa.');
    const answers = assistantFaq(settings);
    if (answers.length) {
        lines.push('', 'Respostas validadas pela organização (as mesmas que a equipe usa; quando o assunto for parecido, responda com o mesmo conteúdo, adaptando só a forma e sem copiar trechos para preencher como [data] ou xx):');
        for (const item of answers) lines.push(`Assunto: ${item.question}`, `Resposta: ${item.answer}`);
    }
    if (settings.handoffTopics.length) {
        lines.push('', 'Passe a conversa para a equipe quando houver:');
        for (const topic of settings.handoffTopics) lines.push(`- ${topic}`);
    }
    if (documents.length) {
        lines.push('', 'Documentos de referência da organização. Use-os como fonte; se algo neles contrariar esta configuração ou as regras obrigatórias, valem a configuração e as regras.');
        for (const document of documents) lines.push('', `### ${document.title}`, document.content);
    }
    lines.push('', 'Regras obrigatórias:');
    for (const rule of serviceAgentFixedRules(settings)) lines.push(`- ${rule}`);
    return lines.join('\n');
}

// ── Readiness (Agente de IA → Visão geral) ─────────────────────────────────

/** Areas of the Agente de IA page; each readiness item points to one. */
export const SERVICE_AGENT_AREAS = ['overview', 'behavior', 'knowledge', 'guidelines', 'simulator', 'connection'] as const;
export type ServiceAgentArea = typeof SERVICE_AGENT_AREAS[number];
export const SERVICE_AGENT_AREA_LABELS: Record<ServiceAgentArea, string> = {
    overview: 'Visão geral',
    behavior: 'Comportamento',
    knowledge: 'Base de conhecimento',
    guidelines: 'Diretrizes',
    simulator: 'Simulador',
    connection: 'Conexão',
};

export interface ServiceAgentReadinessItem { key: string; label: string; hint: string; done: boolean; area: ServiceAgentArea }

/**
 * What the assistant still needs before it answers people, in the order to do
 * it, and the share done. Channel and agenda come from their own settings.
 */
export function serviceAgentReadiness(input: {
    settings: ServiceAgentSettings;
    documents: Pick<ServiceAgentDocument, 'enabled'>[];
    llmReady: boolean;
    llmTested: boolean;
    channelConnected: boolean | null;
    agentCanBook: boolean;
}): { items: ServiceAgentReadinessItem[]; percent: number } {
    const { settings } = input;
    const filled = (value: string) => value.trim().length > 0;
    const missingDetails = settings.services.filter((item) => filled(item.name) && !filled(item.details)).length;
    const missingAddress = settings.units.filter((item) => filled(item.name) && item.modality !== 'online' && !filled(item.address)).length;
    const items: ServiceAgentReadinessItem[] = [
        { key: 'identity', area: 'behavior', label: 'Nome, tom e saudação', hint: 'Como o assistente se apresenta.', done: filled(settings.assistantName) && filled(settings.greeting) },
        { key: 'privacy', area: 'behavior', label: 'Aviso de privacidade', hint: 'Vai na primeira resposta (LGPD).', done: filled(settings.privacyNotice) },
        { key: 'about', area: 'knowledge', label: 'Sobre a organização', hint: 'Quem atende, para quem e como.', done: filled(settings.about) },
        {
            key: 'services', area: 'knowledge', label: 'Serviços',
            hint: missingDetails ? `${missingDetails === 1 ? 'Falta a descrição de 1 serviço' : `Falta a descrição de ${missingDetails} serviços`} (Configurações → Agenda).` : 'O que a organização oferece, com descrição (Configurações → Agenda).',
            done: settings.services.some((item) => filled(item.name)) && missingDetails === 0,
        },
        {
            key: 'units', area: 'knowledge', label: 'Unidades',
            hint: missingAddress ? `${missingAddress === 1 ? 'Falta o endereço de 1 unidade' : `Falta o endereço de ${missingAddress} unidades`} (Configurações → Agenda).` : 'Onde o atendimento acontece, com endereço (Configurações → Agenda).',
            done: settings.units.some((item) => filled(item.name)) && missingAddress === 0,
        },
        { key: 'faq', area: 'knowledge', label: 'Respostas prontas', hint: 'Ao menos 3 respostas que o assistente usa.', done: assistantFaq(settings).filter((item) => filled(item.question) && filled(item.answer)).length >= 3 },
        { key: 'documents', area: 'knowledge', label: 'Documentos de referência', hint: 'Material que o assistente consulta.', done: input.documents.some((document) => document.enabled) },
        { key: 'handoff', area: 'guidelines', label: 'Quando passar para a equipe', hint: 'Assuntos que vão para uma pessoa.', done: settings.handoffTopics.length > 0 },
        { key: 'llm', area: 'connection', label: 'Conexão com a IA testada', hint: 'Chave salva e teste com sucesso.', done: input.llmReady && input.llmTested },
        { key: 'agenda', area: 'guidelines', label: 'Agenda liberada para o assistente', hint: 'Ele consulta horários e marca sozinho (Diretrizes).', done: input.agentCanBook },
        {
            key: 'channel', area: 'connection', label: 'WhatsApp oficial configurado',
            hint: input.channelConnected === null ? 'Não foi possível verificar a configuração do WhatsApp agora.'
                : input.channelConnected ? 'Canal oficial configurado para receber mensagens.' : 'Canal oficial inativo ou incompleto; teste o atendimento pelo simulador.',
            done: input.channelConnected === true,
        },
    ];
    const done = items.filter((item) => item.done).length;
    return { items, percent: Math.round((done / items.length) * 100) };
}
