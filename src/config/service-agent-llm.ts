/**
 * AI provider connection of the virtual assistant. The organization chooses
 * the provider (Claude from Anthropic or ChatGPT from OpenAI), the model and
 * pastes its own key; the key is sealed on the server and never shown again.
 */

export const SERVICE_AGENT_LLM_PROVIDERS = ['anthropic', 'openai'] as const;
export type ServiceAgentLlmProvider = typeof SERVICE_AGENT_LLM_PROVIDERS[number];

export const SERVICE_AGENT_LLM_PROVIDER_LABELS: Record<ServiceAgentLlmProvider, string> = {
    anthropic: 'Claude (Anthropic)',
    openai: 'ChatGPT (OpenAI)',
};

export interface ServiceAgentLlmModel {
    id: string;
    label: string;
    description: string;
    /** OpenAI only: the model takes reasoning_effort, so the effort setting applies. */
    reasoning?: boolean;
}

export const SERVICE_AGENT_LLM_MODELS: Record<ServiceAgentLlmProvider, ServiceAgentLlmModel[]> = {
    anthropic: [
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', description: 'Mais capaz. Recomendado para atender pacientes.' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', description: 'Equilíbrio entre qualidade, velocidade e custo.' },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', description: 'Mais rápido e mais barato, para respostas simples.' },
    ],
    openai: [
        { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', description: 'Rápido e econômico, com ferramentas. Recomendado para começar.', reasoning: true },
        { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', description: 'Equilíbrio entre qualidade, velocidade e custo.' },
        { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', description: 'Mais capaz e mais caro.' },
        { id: 'gpt-6-luna', label: 'GPT-6 Luna', description: 'Mais barato, para respostas simples.' },
    ],
};

/** Model used when a provider is chosen for the first time. */
export const SERVICE_AGENT_LLM_DEFAULT_MODELS: Record<ServiceAgentLlmProvider, string> = {
    anthropic: 'claude-opus-5-5',
    openai: 'gpt-5.4-mini',
};

export const SERVICE_AGENT_LLM_EFFORTS = ['low', 'medium', 'high'] as const;
export type ServiceAgentLlmEffort = typeof SERVICE_AGENT_LLM_EFFORTS[number];
export const SERVICE_AGENT_LLM_EFFORT_LABELS: Record<ServiceAgentLlmEffort, string> = {
    low: 'Baixo: respostas mais rápidas',
    medium: 'Médio: recomendado',
    high: 'Alto: pensa mais antes de responder',
};

export const SERVICE_AGENT_LLM_DEFAULT = { provider: 'anthropic' as ServiceAgentLlmProvider, model: 'claude-opus-5-5', effort: 'medium' as ServiceAgentLlmEffort };

/** What the browser may see: never the key itself. */
export interface ServiceAgentLlmView {
    provider: ServiceAgentLlmProvider;
    model: string;
    effort: ServiceAgentLlmEffort;
    hasKey: boolean;
    keyHint: string | null;
    encryptionReady: boolean;
    lastTest: { at: string; ok: boolean; message: string } | null;
}

export function isServiceAgentLlmProvider(value: unknown): value is ServiceAgentLlmProvider {
    return typeof value === 'string' && (SERVICE_AGENT_LLM_PROVIDERS as readonly string[]).includes(value);
}

export function isServiceAgentLlmModel(provider: ServiceAgentLlmProvider, model: unknown): model is string {
    return typeof model === 'string' && SERVICE_AGENT_LLM_MODELS[provider].some((option) => option.id === model);
}

export function serviceAgentLlmModelUsesReasoning(provider: ServiceAgentLlmProvider, model: string): boolean {
    return Boolean(SERVICE_AGENT_LLM_MODELS[provider].find((option) => option.id === model)?.reasoning);
}

export function isServiceAgentLlmEffort(value: unknown): value is ServiceAgentLlmEffort {
    return typeof value === 'string' && (SERVICE_AGENT_LLM_EFFORTS as readonly string[]).includes(value);
}

/** Basic shape check for an Anthropic API key; the real check is the test call. */
export function looksLikeAnthropicKey(value: unknown): value is string {
    return typeof value === 'string' && /^sk-ant-[A-Za-z0-9_-]{16,300}$/.test(value);
}

/** Basic shape check for an OpenAI API key (sk-, sk-proj-, sk-svcacct-...), never an Anthropic one. */
export function looksLikeOpenAiKey(value: unknown): value is string {
    return typeof value === 'string' && /^sk-[A-Za-z0-9_-]{20,400}$/.test(value) && !value.startsWith('sk-ant-');
}

export function looksLikeProviderKey(provider: ServiceAgentLlmProvider, value: unknown): value is string {
    return provider === 'openai' ? looksLikeOpenAiKey(value) : looksLikeAnthropicKey(value);
}

export const SERVICE_AGENT_LLM_KEY_PLACEHOLDERS: Record<ServiceAgentLlmProvider, string> = {
    anthropic: 'sk-ant-...',
    openai: 'sk-proj-...',
};

export const SERVICE_AGENT_LLM_KEY_ERRORS: Record<ServiceAgentLlmProvider, string> = {
    anthropic: 'A chave não parece uma chave da Anthropic (começa com sk-ant-).',
    openai: 'A chave não parece uma chave da OpenAI (começa com sk-, por exemplo sk-proj-).',
};

export const apiKeyHint = (key: string) => key.slice(-4);

// ── Test conversation (Settings → Assistente) ─────────────────────────────

export type ServiceAgentTestMessage = { role: 'user' | 'assistant'; content: string };

export const SERVICE_AGENT_TEST_LIMITS = { messages: 20, chars: 2000 } as const;

/**
 * Added to the instructions only in the test conversation: the assistant has
 * no tools yet, so it must not pretend to book or check the agenda.
 */
export const SERVICE_AGENT_TEST_NOTE = [
    'Ambiente de teste dentro do CRM: quem conversa é a equipe da organização simulando um contato.',
    'Você ainda não tem acesso à agenda nem a sistemas externos. Nunca diga que agendou, remarcou ou cancelou algo;',
    'quando o pedido depender da agenda, diga que a equipe vai confirmar os horários.',
].join(' ');

/**
 * Accepts only a short alternating conversation that starts and ends with the
 * person; returns null for anything else.
 */
export function sanitizeServiceAgentTestMessages(value: unknown): ServiceAgentTestMessage[] | null {
    if (!Array.isArray(value) || value.length === 0 || value.length > SERVICE_AGENT_TEST_LIMITS.messages) return null;
    const messages: ServiceAgentTestMessage[] = [];
    for (const [index, item] of value.entries()) {
        if (!item || typeof item !== 'object') return null;
        const { role, content } = item as Record<string, unknown>;
        const expected = index % 2 === 0 ? 'user' : 'assistant';
        if (role !== expected || typeof content !== 'string') return null;
        const clean = content.replace(/\u0000/g, '').trim();
        if (!clean || clean.length > SERVICE_AGENT_TEST_LIMITS.chars * (role === 'assistant' ? 4 : 1)) return null;
        messages.push({ role: expected, content: clean });
    }
    return messages[messages.length - 1].role === 'user' ? messages : null;
}
