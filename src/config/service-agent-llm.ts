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
