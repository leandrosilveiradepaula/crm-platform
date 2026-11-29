/**
 * AI provider connection of the virtual assistant. Only Claude (Anthropic) is
 * wired for now, as in the proposal; the provider field keeps room for others.
 */

export const SERVICE_AGENT_LLM_PROVIDERS = ['anthropic'] as const;
export type ServiceAgentLlmProvider = typeof SERVICE_AGENT_LLM_PROVIDERS[number];

export const SERVICE_AGENT_LLM_PROVIDER_LABELS: Record<ServiceAgentLlmProvider, string> = {
    anthropic: 'Claude (Anthropic)',
};

export const SERVICE_AGENT_LLM_MODELS: Record<ServiceAgentLlmProvider, { id: string; label: string; description: string }[]> = {
    anthropic: [
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', description: 'Mais capaz. Recomendado para atender pacientes.' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', description: 'Equilíbrio entre qualidade, velocidade e custo.' },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', description: 'Mais rápido e mais barato, para respostas simples.' },
    ],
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

export function isServiceAgentLlmModel(provider: ServiceAgentLlmProvider, model: unknown): model is string {
    return typeof model === 'string' && SERVICE_AGENT_LLM_MODELS[provider].some((option) => option.id === model);
}

export function isServiceAgentLlmEffort(value: unknown): value is ServiceAgentLlmEffort {
    return typeof value === 'string' && (SERVICE_AGENT_LLM_EFFORTS as readonly string[]).includes(value);
}

/** Basic shape check for an Anthropic API key; the real check is the test call. */
export function looksLikeAnthropicKey(value: unknown): value is string {
    return typeof value === 'string' && /^sk-ant-[A-Za-z0-9_-]{16,300}$/.test(value);
}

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
