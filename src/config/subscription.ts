// Plans, usage limits and what a clinic sees when a limit or an access state stops it.

export type UsageMetric = 'whatsapp_messages' | 'ai_calls';
export type SubscriptionStatus = 'trial' | 'active' | 'canceled';
/** Why a company may not be used. 'ok' means it may. */
export type AccessState = 'ok' | 'suspended' | 'trial_ended' | 'canceled';

export interface PlanLimits {
    /** Active people plus pending invitations. Null = unlimited. */
    users: number | null;
    whatsappMessages: number | null;
    aiCalls: number | null;
}

export const NO_LIMITS: PlanLimits = { users: null, whatsappMessages: null, aiCalls: null };

export const USAGE_LABELS: Record<UsageMetric, string> = {
    whatsapp_messages: 'Mensagens de WhatsApp no mês',
    ai_calls: 'Usos de IA no mês',
};

export const LIMIT_MESSAGES = {
    users: 'O plano da clínica atingiu o limite de pessoas com acesso. Desative um acesso ou peça a mudança de plano.',
    whatsapp_messages: 'O plano da clínica atingiu o limite de mensagens de WhatsApp deste mês. Peça a mudança de plano ou aguarde o próximo mês.',
    ai_calls: 'O plano da clínica atingiu o limite de usos de IA deste mês. Peça a mudança de plano ou aguarde o próximo mês.',
} as const;

export const ACCESS_MESSAGES: Record<Exclude<AccessState, 'ok'>, string> = {
    suspended: 'O acesso desta clínica está suspenso. Fale com o responsável pelo contrato.',
    trial_ended: 'O período de teste desta clínica terminou. Fale com o responsável pela plataforma para contratar um plano.',
    canceled: 'A assinatura desta clínica foi encerrada. Fale com o responsável pela plataforma.',
};

/** Same wording for every blocked state at the session check; the sign-in screen is the one that explains. */
export const BLOCKED_SESSION_ERROR = 'Forbidden: organization suspended';

export class UsageLimitError extends Error {
    constructor(readonly limit: UsageMetric | 'users') {
        super(LIMIT_MESSAGES[limit]);
        this.name = 'UsageLimitError';
    }
}

export const PLAN_CODE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
export const TRIAL_DAYS = { min: 1, max: 90 } as const;
