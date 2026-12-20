import { describe, expect, it } from 'vitest';
import {
    consultationsUntilCharge, isChargedAutomatically, LEGACY_MONTHLY_PLAN, nextPlanCharge, patientPlanView, planRuleError, planSummary, planTriggerText,
    shapePlanRule, type PaymentPlanRule,
} from '../src/config/payment-plan';

const rule = (patch: Partial<PaymentPlanRule> = {}): PaymentPlanRule => ({
    trigger_kind: 'periodic', scope: 'all_open', interval_count: 1, interval_unit: 'months', weekday: null, monthly_day: 5, due_offset_days: 0, ...patch,
});
const event = (trigger_kind: 'booking' | 'after_session', patch: Partial<PaymentPlanRule> = {}) =>
    rule({ trigger_kind, interval_count: null, interval_unit: null, monthly_day: null, ...patch });
const weeks = (patch: Partial<PaymentPlanRule> = {}) => rule({ interval_unit: 'weeks', monthly_day: null, weekday: 3, ...patch });
const days = (interval_count: number) => rule({ interval_unit: 'days', monthly_day: null, interval_count });
const consultations = (interval_count: number) => rule({ interval_unit: 'consultations', monthly_day: null, interval_count });

describe('plan combinations', () => {
    it('accepts every moment, unit and charge scope that makes sense', () => {
        for (const value of [
            event('booking'), event('booking', { scope: 'triggering_appointment' }), event('after_session'),
            event('after_session', { scope: 'triggering_appointment', due_offset_days: 10 }),
            rule(), rule({ interval_count: 3, monthly_day: 31, due_offset_days: 2 }), weeks(), weeks({ interval_count: 2 }), days(15), consultations(4),
        ]) expect(planRuleError(value), JSON.stringify(value)).toBeNull();
    });

    it('rejects incomplete or contradictory rules', () => {
        for (const value of [
            rule({ trigger_kind: 'weekly' as never }), rule({ scope: 'triggering_appointment' }), rule({ interval_count: null }),
            rule({ interval_count: 0 }), rule({ interval_count: 1.5 }), rule({ interval_count: 366 }), rule({ interval_unit: null, monthly_day: null }),
            rule({ monthly_day: null }), rule({ monthly_day: 32 }), rule({ weekday: 1 }), weeks({ weekday: null }), weeks({ weekday: 8 }),
            weeks({ monthly_day: 5 }), rule({ interval_unit: 'days' }), rule({ interval_unit: 'consultations' }),
            event('booking', { interval_count: 1 }), event('after_session', { monthly_day: 5 }),
            rule({ due_offset_days: -1 }), rule({ due_offset_days: 366 }), rule({ due_offset_days: Number.NaN }),
        ]) expect(planRuleError(value), JSON.stringify(value)).not.toBeNull();
    });

    it('drops the fields that do not apply when the moment or unit changes', () => {
        expect(shapePlanRule({ ...rule(), trigger_kind: 'booking', scope: 'triggering_appointment' })).toEqual(event('booking', { scope: 'triggering_appointment' }));
        expect(shapePlanRule({ ...rule(), interval_unit: 'weeks' })).toEqual(weeks({ weekday: 1 }));
        expect(planRuleError(shapePlanRule({ ...weeks(), interval_unit: 'days' }))).toBeNull();
    });

    it('issues charges automatically only every 1 month, due the same day', () => {
        expect(isChargedAutomatically(rule())).toBe(true);
        expect(isChargedAutomatically(LEGACY_MONTHLY_PLAN)).toBe(true);
        for (const value of [rule({ interval_count: 2 }), rule({ due_offset_days: 1 }), weeks(), days(30), consultations(1), event('booking'), event('after_session')]) {
            expect(isChargedAutomatically(value)).toBe(false);
        }
    });

    it('describes the rule', () => {
        expect(planSummary(rule())).toBe('A cada mês, dia 5 · tudo em aberto · vence no mesmo dia');
        expect(planSummary(weeks({ interval_count: 2, due_offset_days: 1 }))).toBe('A cada 2 semanas, quarta-feira · tudo em aberto · vence 1 dia depois');
        expect(planSummary(event('booking', { scope: 'triggering_appointment', due_offset_days: 3 }))).toBe('No agendamento · só a consulta que disparou · vence 3 dias depois');
        expect(planSummary(consultations(4))).toBe('A cada 4 consultas · tudo em aberto · vence no mesmo dia');
    });
});

describe('next charge date', () => {
    const next = (value: PaymentPlanRule, today: string, startedOn: string | null, patch: { monthDay?: number; weekday?: number } = {}) =>
        nextPlanCharge(value, { today, startedOn, ...patch })?.date;

    it('charges monthly on the day, today included, and the last day of shorter months', () => {
        expect(next(rule(), '2027-01-05', null)).toBe('2027-01-05');
        expect(next(rule(), '2027-01-06', null)).toBe('2027-02-05');
        expect(next(rule(), '2026-12-19', '2026-12-19')).toBe('2027-01-05');
        expect(next(rule({ monthly_day: 31 }), '2027-02-10', '2027-01-01')).toBe('2027-02-28');
        expect(next(rule({ monthly_day: 31 }), '2028-02-10', '2027-01-01')).toBe('2028-02-29');
        expect(next(rule({ monthly_day: 30 }), '2027-03-01', '2027-01-01')).toBe('2027-03-30');
        expect(next(rule(), '2027-01-01', '2026-11-01', { monthDay: 20 })).toBe('2027-01-20');
    });

    it('counts several months from the day the patient received the plan', () => {
        const quarterly = rule({ interval_count: 3, monthly_day: 10 });
        expect(next(quarterly, '2027-01-01', '2027-01-01')).toBe('2027-01-10');
        expect(next(quarterly, '2027-01-11', '2027-01-01')).toBe('2027-04-10');
        expect(next(quarterly, '2027-05-01', '2027-01-11')).toBe('2027-05-10');
        expect(next(quarterly, '2027-05-11', '2027-01-11')).toBe('2027-08-10');
        const lastDay = rule({ interval_count: 2, monthly_day: 31 });
        expect(next(lastDay, '2027-02-01', '2026-12-01')).toBe('2027-02-28');
        expect(next(lastDay, '2027-03-01', '2026-12-01')).toBe('2027-04-30');
    });

    it('counts weeks from the first chosen weekday and days from the start', () => {
        // 2027-01-04 is a Monday.
        expect(next(weeks(), '2027-01-04', '2027-01-04')).toBe('2027-01-06');
        expect(next(weeks({ interval_count: 2 }), '2027-01-07', '2027-01-04')).toBe('2027-01-20');
        expect(next(weeks({ interval_count: 2 }), '2027-01-20', '2027-01-04')).toBe('2027-01-20');
        expect(next(weeks(), '2027-01-04', '2027-01-04', { weekday: 1 })).toBe('2027-01-04');
        expect(next(weeks(), '2027-01-09', '2027-01-04', { weekday: 7 })).toBe('2027-01-10');
        expect(next(days(15), '2027-01-01', '2027-01-01')).toBe('2027-01-16');
        expect(next(days(15), '2027-01-16', '2027-01-01')).toBe('2027-01-16');
        expect(next(days(15), '2027-01-17', '2027-01-01')).toBe('2027-01-31');
    });

    it('adds the due date offset across months', () => {
        expect(nextPlanCharge(rule({ monthly_day: 28, due_offset_days: 5 }), { today: '2027-02-01', startedOn: '2027-01-01' }))
            .toEqual({ date: '2027-02-28', dueDate: '2027-03-05' });
    });

    it('has no date for plans triggered by an event', () => {
        for (const value of [event('booking'), event('after_session'), consultations(4)]) {
            expect(nextPlanCharge(value, { today: '2027-01-01', startedOn: '2027-01-01' })).toBeNull();
        }
        expect(planTriggerText(event('booking'), null)).toBe('no próximo agendamento');
        expect(planTriggerText(event('after_session'), null)).toBe('após a próxima consulta');
        expect(planTriggerText(consultations(4), 0)).toBe('em 4 consultas cobráveis (0 desde o início do plano)');
        expect(planTriggerText(consultations(4), 7)).toBe('em 1 consulta cobrável (7 desde o início do plano)');
        expect(consultationsUntilCharge(4, 4)).toBe(4);
        expect(planTriggerText(consultations(4), null)).toBe('não foi possível calcular');
    });

    it('applies only the override that fits the plan', () => {
        const context = { today: '2027-01-01', startedOn: '2027-01-01', monthDay: 20, weekday: 2, chargeable: null };
        expect(patientPlanView({ name: 'Mensal', ...rule() }, context)).toMatchObject({ monthDay: 20, weekday: null, next: { date: '2027-01-20' } });
        expect(patientPlanView({ name: 'Semanal', ...weeks() }, context)).toMatchObject({ monthDay: null, weekday: 2, next: { date: '2027-01-05' } });
        expect(patientPlanView({ name: '15 dias', ...days(15) }, context)).toMatchObject({ monthDay: null, weekday: null, next: { date: '2027-01-16' } });
    });
});
