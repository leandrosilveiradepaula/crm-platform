/**
 * Rules of a payment plan: when it charges, how often, on which day, what it
 * charges and when it is due. Pure functions; the database enforces the same
 * combinations. Dates are local calendar days of the clinic ('YYYY-MM-DD').
 */

export const PLAN_TRIGGERS = ['booking', 'after_session', 'periodic'] as const;
export type PlanTrigger = typeof PLAN_TRIGGERS[number];
export const PLAN_UNITS = ['days', 'weeks', 'months', 'consultations'] as const;
export type PlanUnit = typeof PLAN_UNITS[number];
export type PlanScope = 'all_open' | 'triggering_appointment';

export interface PaymentPlanRule {
    trigger_kind: PlanTrigger;
    scope: PlanScope;
    interval_count: number | null;
    interval_unit: PlanUnit | null;
    /** ISO weekday, 1 = Monday. */
    weekday: number | null;
    monthly_day: number | null;
    due_offset_days: number;
}

export const PLAN_LIMITS = { interval: 365, dueOffsetDays: 365 } as const;

export const PLAN_TRIGGER_LABELS: Record<PlanTrigger, string> = {
    booking: 'No agendamento', after_session: 'Após cada consulta', periodic: 'Periodicamente',
};
export const PLAN_UNIT_LABELS: Record<PlanUnit, [one: string, many: string]> = {
    days: ['dia', 'dias'], weeks: ['semana', 'semanas'], months: ['mês', 'meses'], consultations: ['consulta', 'consultas'],
};
export const WEEKDAY_LABELS = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'];

/** The plan the legacy text "Mensal" stands for while plans are not activated. */
export const LEGACY_MONTHLY_PLAN: PaymentPlanRule & { name: string } = Object.freeze({
    name: 'Mensal', trigger_kind: 'periodic', scope: 'all_open', interval_count: 1, interval_unit: 'months',
    weekday: null, monthly_day: 5, due_offset_days: 0,
});
export const isLegacyMonthlyMethod = (method: string | null | undefined): boolean => method?.trim().toLocaleLowerCase('pt-BR') === 'mensal';

/** A rule with the fields that do not apply to its moment and unit removed, and defaults for the ones that do. */
export function shapePlanRule(rule: PaymentPlanRule): PaymentPlanRule {
    const periodic = rule.trigger_kind === 'periodic';
    const unit = periodic ? rule.interval_unit ?? 'months' : null;
    return {
        trigger_kind: rule.trigger_kind,
        scope: periodic ? 'all_open' : rule.scope,
        interval_count: periodic ? rule.interval_count : null,
        interval_unit: unit,
        weekday: unit === 'weeks' ? rule.weekday ?? 1 : null,
        monthly_day: unit === 'months' ? rule.monthly_day : null,
        due_offset_days: rule.due_offset_days,
    };
}

const integerBetween = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Why a rule cannot be saved, or null when it is valid. */
export function planRuleError(rule: PaymentPlanRule): string | null {
    if (!PLAN_TRIGGERS.includes(rule.trigger_kind)) return 'Escolha quando cobrar.';
    if (rule.scope !== 'all_open' && rule.scope !== 'triggering_appointment') return 'Escolha o que cobrar.';
    if (!integerBetween(rule.due_offset_days, 0, PLAN_LIMITS.dueOffsetDays)) return `Informe o vencimento entre 0 e ${PLAN_LIMITS.dueOffsetDays} dias.`;
    if (rule.trigger_kind !== 'periodic') {
        return rule.interval_count === null && rule.interval_unit === null && rule.weekday === null && rule.monthly_day === null
            ? null : 'Frequência e dia valem somente para cobrança periódica.';
    }
    if (rule.scope !== 'all_open') return 'A cobrança periódica inclui todas as consultas em aberto.';
    if (!integerBetween(rule.interval_count, 1, PLAN_LIMITS.interval)) return `Informe um intervalo entre 1 e ${PLAN_LIMITS.interval}.`;
    if (!rule.interval_unit || !PLAN_UNITS.includes(rule.interval_unit)) return 'Escolha a unidade do intervalo.';
    if (rule.interval_unit === 'weeks' ? !integerBetween(rule.weekday, 1, 7) : rule.weekday !== null) return 'Escolha o dia da semana somente para semanas.';
    if (rule.interval_unit === 'months' ? !integerBetween(rule.monthly_day, 1, 31) : rule.monthly_day !== null) return 'Informe um dia do mês de 1 a 31 somente para meses.';
    return null;
}

/** Which day of the plan a patient can change for themselves. */
export function planDayKind(rule: PaymentPlanRule): 'month' | 'week' | null {
    return rule.interval_unit === 'months' ? 'month' : rule.interval_unit === 'weeks' ? 'week' : null;
}

/** The only plan the system issues charges for today: every 1 month, due on the charge day. */
export function isChargedAutomatically(rule: PaymentPlanRule): boolean {
    return rule.trigger_kind === 'periodic' && rule.interval_unit === 'months' && rule.interval_count === 1 && rule.due_offset_days === 0;
}

export function planSummary(rule: PaymentPlanRule): string {
    const parts: string[] = [];
    if (rule.trigger_kind === 'periodic' && rule.interval_unit && rule.interval_count) {
        const [one, many] = PLAN_UNIT_LABELS[rule.interval_unit];
        const every = rule.interval_count === 1 ? `A cada ${one}` : `A cada ${rule.interval_count} ${many}`;
        const day = rule.interval_unit === 'weeks' && rule.weekday ? `, ${WEEKDAY_LABELS[rule.weekday - 1].toLocaleLowerCase('pt-BR')}`
            : rule.interval_unit === 'months' && rule.monthly_day ? `, dia ${rule.monthly_day}` : '';
        parts.push(every + day);
    } else parts.push(PLAN_TRIGGER_LABELS[rule.trigger_kind]);
    parts.push(rule.scope === 'all_open' ? 'tudo em aberto' : 'só a consulta que disparou');
    const offset = rule.due_offset_days;
    parts.push(offset === 0 ? 'vence no mesmo dia' : `vence ${offset} ${offset === 1 ? 'dia' : 'dias'} depois`);
    return parts.join(' · ');
}

const DAY_MS = 86_400_000;
const parseDay = (value: string) => Date.parse(`${value}T00:00:00Z`);
const formatDay = (value: number) => new Date(value).toISOString().slice(0, 10);

/** Day of a month counted from year 0; shorter months use their last day. */
function dayOfMonth(monthIndex: number, day: number): number {
    const year = Math.floor(monthIndex / 12);
    const month = monthIndex - year * 12;
    return Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()));
}

const monthIndexOf = (value: number) => new Date(value).getUTCFullYear() * 12 + new Date(value).getUTCMonth();

export interface NextCharge { date: string; dueDate: string }

/**
 * Next charge day, today included. Null when the plan is triggered by an event
 * (booking, consultation or a number of consultations) instead of a date.
 * Counting starts on `startedOn`; without it (legacy monthly text), today.
 * Weeks and months start on the first matching day from then; a number of days
 * starts one full interval after it.
 */
export function nextPlanCharge(rule: PaymentPlanRule, context: {
    today: string; startedOn?: string | null; monthDay?: number | null; weekday?: number | null;
}): NextCharge | null {
    if (rule.trigger_kind !== 'periodic' || !rule.interval_count || !rule.interval_unit) return null;
    const every = rule.interval_count;
    const today = parseDay(context.today);
    const start = context.startedOn ? parseDay(context.startedOn) : today;
    if (!Number.isFinite(today) || !Number.isFinite(start)) return null;
    let date: number;
    if (rule.interval_unit === 'days') {
        const step = every * DAY_MS;
        date = start + Math.max(1, Math.ceil((today - start) / step)) * step;
    } else if (rule.interval_unit === 'weeks') {
        const weekday = context.weekday ?? rule.weekday;
        if (!weekday) return null;
        const first = start + ((weekday - (new Date(start).getUTCDay() || 7) + 7) % 7) * DAY_MS;
        const step = every * 7 * DAY_MS;
        date = first + Math.max(0, Math.ceil((today - first) / step)) * step;
    } else if (rule.interval_unit === 'months') {
        const day = context.monthDay ?? rule.monthly_day;
        if (!day) return null;
        let anchor = monthIndexOf(start);
        if (dayOfMonth(anchor, day) < start) anchor += 1;
        let steps = Math.max(0, Math.floor((monthIndexOf(today) - anchor) / every));
        while (dayOfMonth(anchor + steps * every, day) < today) steps += 1;
        date = dayOfMonth(anchor + steps * every, day);
    } else return null;
    return { date: formatDay(date), dueDate: formatDay(date + rule.due_offset_days * DAY_MS) };
}

/** Chargeable consultations still missing for the next charge of an "every N consultations" plan. */
export function consultationsUntilCharge(every: number, chargeable: number): number {
    return every - (Math.max(0, chargeable) % every);
}

/** The event that charges, when there is no date to show. */
export function planTriggerText(rule: PaymentPlanRule, chargeable: number | null): string {
    if (rule.trigger_kind === 'booking') return 'no próximo agendamento';
    if (rule.trigger_kind === 'after_session') return 'após a próxima consulta';
    const every = rule.interval_count ?? 0;
    if (rule.interval_unit !== 'consultations' || !every || chargeable === null) return 'não foi possível calcular';
    const missing = consultationsUntilCharge(every, chargeable);
    return `em ${missing} ${missing === 1 ? 'consulta cobrável' : 'consultas cobráveis'} (${chargeable} desde o início do plano)`;
}

export const formatPlanDate = (value: string) => value.split('-').reverse().join('/');

export interface PatientPlanView {
    name: string;
    rule: PaymentPlanRule;
    /** The patient's own day, when the plan has one and the patient changed it. */
    monthDay: number | null;
    weekday: number | null;
    next: NextCharge | null;
    /** Text of the triggering event, when there is no next date. */
    event: string | null;
    chargedAutomatically: boolean;
}

export function patientPlanView(plan: PaymentPlanRule & { name: string }, context: {
    today: string; startedOn: string | null; monthDay: number | null; weekday: number | null; chargeable: number | null;
}): PatientPlanView {
    const kind = planDayKind(plan);
    const monthDay = kind === 'month' ? context.monthDay : null;
    const weekday = kind === 'week' ? context.weekday : null;
    const next = nextPlanCharge(plan, { today: context.today, startedOn: context.startedOn, monthDay, weekday });
    return {
        name: plan.name, rule: plan, monthDay, weekday, next,
        event: next ? null : planTriggerText(plan, context.chargeable),
        chargedAutomatically: isChargedAutomatically(plan),
    };
}
