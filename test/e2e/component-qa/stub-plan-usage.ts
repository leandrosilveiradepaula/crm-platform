// Fixture plan for component-only QA; no session, database or server action.
const day = (offset: number) => new Date(Date.UTC(2027, 0, 10 + offset, 15)).toISOString();
const usage = { users: 3, pendingInvitations: 1, whatsappMessages: 480, aiCalls: 200 };
const base = { hasPlan: true, planCode: 'basico', planName: 'Básico', trialEndsAt: null, periodEndsAt: null, usage };
const CASES = {
    trial: { ...base, status: 'trial', trialEndsAt: day(14), limits: { users: 5, whatsappMessages: 1000, aiCalls: 200 } },
    active: { ...base, status: 'active', periodEndsAt: day(30), limits: { users: 5, whatsappMessages: 1000, aiCalls: null } },
    none: { ...base, hasPlan: false, planCode: null, planName: null, status: null, limits: { users: null, whatsappMessages: null, aiCalls: null } },
} as const;

export async function getPlanOverview() {
    const wanted = new URLSearchParams(location.search).get('case') ?? 'trial';
    if (wanted === 'error') return { success: false as const, error: 'Não foi possível carregar o plano agora.' };
    return { success: true as const, plan: CASES[wanted as keyof typeof CASES] ?? CASES.trial };
}
