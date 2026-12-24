import type { HealthPlan } from './scheduling';

/**
 * Rules of one health plan applied to one appointment. Pure: the services read the data,
 * this decides what is missing or what needs the Recepção's confirmation.
 */
export type PlanPendency = 'card' | 'card_expired' | 'password' | 'token' | 'referral' | 'plan_start' | 'waiting_period' | 'monthly_limit';

/** What the Recepção resolves by confirming the session as particular (self-pay). */
export const PARTICULAR_REASONS = ['monthly_limit', 'waiting_period'] as const;
export type ParticularReason = typeof PARTICULAR_REASONS[number];
export const isParticularReason = (value: unknown): value is ParticularReason => (PARTICULAR_REASONS as readonly string[]).includes(value as string);

export const PLAN_PENDENCY_LABELS: Readonly<Record<PlanPendency, string>> = Object.freeze({
    card: 'Falta a carteirinha do paciente.',
    card_expired: 'A carteirinha do paciente está vencida.',
    password: 'Falta a senha do plano.',
    token: 'Falta o token desta sessão.',
    referral: 'Falta o encaminhamento com CID e assinatura conferida.',
    plan_start: 'Informe a data de início do plano: o serviço tem carência.',
    waiting_period: 'O paciente está em carência neste serviço.',
    monthly_limit: 'O limite de sessões do mês neste plano foi atingido.',
});

/** Pendencies the Recepção can settle by attending as particular. */
export const isParticularDecision = (pendency: PlanPendency): pendency is ParticularReason => pendency === 'monthly_limit' || pendency === 'waiting_period';

export interface PatientPlanFacts {
    hasCard: boolean;
    hasPassword: boolean;
    cardValidUntil: string | null;
    startedOn: string | null;
}

export interface PlanRuleInput {
    plan: Pick<HealthPlan, 'requiresCard' | 'requiresPassword' | 'requiresToken' | 'requiresReferral' | 'monthlySessionLimit' | 'waitingPeriods'>;
    serviceId: string;
    /** Local date of the appointment, YYYY-MM-DD. */
    date: string;
    patient: PatientPlanFacts;
    hasReferral: boolean;
    hasToken: boolean;
    /** Position of this session among the patient's plan sessions of the month (1 = first). */
    sessionNumber: number;
    /** Set when the Recepção already confirmed this session as particular. */
    particularReason: ParticularReason | null;
}

export interface PlanRuleResult {
    pendencies: PlanPendency[];
    /** Confirmed as particular: the plan data is no longer asked for and the price is the particular one. */
    particular: boolean;
    waitingUntil: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` plus whole days, calendar arithmetic in UTC (no time zone drift). */
export function addDays(date: string, days: number): string {
    const base = new Date(`${date}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() + days);
    return base.toISOString().slice(0, 10);
}

export function evaluatePlanRules(input: PlanRuleInput): PlanRuleResult {
    const { plan, patient } = input;
    const period = (plan.waitingPeriods ?? []).find((item) => item.serviceId === input.serviceId) ?? null;
    const startedOn = patient.startedOn && DATE.test(patient.startedOn) ? patient.startedOn : null;
    const waitingUntil = period && startedOn ? addDays(startedOn, period.days) : null;

    const pendencies: PlanPendency[] = [];
    const limit = plan.monthlySessionLimit ?? null;
    const overLimit = limit !== null && input.sessionNumber > limit;
    const inWaiting = Boolean(waitingUntil && input.date < waitingUntil);

    // Confirmed as particular: the session leaves the plan, so nothing else of the plan is asked.
    if (input.particularReason) return { pendencies: [], particular: true, waitingUntil };

    if (plan.requiresCard && !patient.hasCard) pendencies.push('card');
    if (patient.cardValidUntil && DATE.test(patient.cardValidUntil) && patient.cardValidUntil < input.date) pendencies.push('card_expired');
    if (plan.requiresPassword && !patient.hasPassword) pendencies.push('password');
    if (plan.requiresToken && !input.hasToken) pendencies.push('token');
    if (plan.requiresReferral && !input.hasReferral) pendencies.push('referral');
    if (period && !startedOn) pendencies.push('plan_start');
    if (inWaiting) pendencies.push('waiting_period');
    if (overLimit) pendencies.push('monthly_limit');
    return { pendencies, particular: false, waitingUntil };
}

/**
 * Position of each session among the patient's plan sessions of one month (1 = first), ordered by time then id.
 * Sessions already confirmed as particular do not count and get a number past the last counted one.
 */
export function sessionNumbers(sessions: ReadonlyArray<{ id: string; startsAt: string }>, particularIds: ReadonlySet<string>): Map<string, number> {
    const ordered = [...sessions].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
    const numbers = new Map<string, number>();
    let counted = 0;
    for (const session of ordered) if (!particularIds.has(session.id)) numbers.set(session.id, ++counted);
    for (const session of ordered) if (particularIds.has(session.id)) numbers.set(session.id, counted + 1);
    return numbers;
}
