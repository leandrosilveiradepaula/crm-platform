import { describe, expect, it } from 'vitest';
import {
    addDays, closingDayFor, closingReached, payoutAlertText, payoutAmountCents, payoutReceivedText, percentFor, percentForSession, payoutPlaceOf, periodLabel, previousMonthStart, sanitizePayoutSettings,
} from '../src/config/professional-payouts';

describe('Repasse dos profissionais', () => {
    it('cleans the settings: day 1 to 28, percentage 0 to 100, off by default', () => {
        expect(sanitizePayoutSettings(null)).toEqual({
            enabled: false, closingDay: 5, planClosingDay: null, invoiceDueDays: 7, reminderEveryDays: 3, paymentDays: 5, defaultPercent: 60, percents: {}, servicePercents: {},
        });
        const value = sanitizePayoutSettings({ enabled: true, closingDay: 31, defaultPercent: '55,5', percents: { 'prof-1': '70', 'prof 2': 50, ok: 120, bad: 'x' } });
        expect(value).toMatchObject({ enabled: true, closingDay: 5, defaultPercent: 55.5, percents: { 'prof-1': 70 } });
        expect(sanitizePayoutSettings({ closingDay: 28 }).closingDay).toBe(28);
        expect(sanitizePayoutSettings({ closingDay: 0 }).closingDay).toBe(5);
    });

    it('uses the professional percentage, else the default', () => {
        const settings = sanitizePayoutSettings({ defaultPercent: 60, percents: { a: 80 } });
        expect(percentFor(settings, 'a')).toBe(80);
        expect(percentFor(settings, 'b')).toBe(60);
    });

    it('rounds the payout down to the cent and never goes negative', () => {
        expect(payoutAmountCents(10_000, 60)).toBe(6_000);
        expect(payoutAmountCents(10_001, 60)).toBe(6_000);
        expect(payoutAmountCents(333, 33.33)).toBe(110);
        expect(payoutAmountCents(-5, 60)).toBe(0);
        expect(payoutAmountCents(10_000, 0)).toBe(0);
    });

    it('closes the previous month, including across a year', () => {
        expect(previousMonthStart(2027, 2)).toBe('2027-01-01');
        expect(previousMonthStart(2027, 1)).toBe('2026-12-01');
        expect(closingReached(5, 4)).toBe(false);
        expect(closingReached(5, 5)).toBe(true);
        expect(periodLabel('2026-12-01')).toBe('dezembro de 2026');
    });

    it('cleans the dates: each one has its own range and a bad value falls back', () => {
        const value = sanitizePayoutSettings({
            planClosingDay: 20, invoiceDueDays: 90, reminderEveryDays: 0, paymentDays: '10',
        });
        expect(value.planClosingDay).toBe(20);
        expect(value.invoiceDueDays).toBe(7);
        expect(value.reminderEveryDays).toBe(0);
        expect(value.paymentDays).toBe(10);
        expect(value).not.toHaveProperty('days');
        expect(sanitizePayoutSettings({ planClosingDay: 31 }).planClosingDay).toBeNull();
    });

    it('uses one closing day for every professional: the plan day for plan sessions, else the clinic day', () => {
        const settings = sanitizePayoutSettings({ closingDay: 5, planClosingDay: 20 });
        expect(closingDayFor(settings, 'particular')).toBe(5);
        expect(closingDayFor(settings, 'plan')).toBe(20);
        expect(closingDayFor(sanitizePayoutSettings({ closingDay: 5 }), 'plan')).toBe(5);
    });

    it('picks the percentage by professional, then by service and place, then the default', () => {
        const settings = sanitizePayoutSettings({
            defaultPercent: 50, percents: { own: 70 },
            servicePercents: { psico: { clinic: '60', office: 80, online: '', bad: 5 }, 'bad id': { clinic: 10 }, empty: {}, over: { clinic: 150 } },
        });
        expect(settings.servicePercents).toEqual({ psico: { clinic: 60, office: 80 } });
        expect(percentForSession(settings, 'x', 'psico', 'clinic')).toBe(60);
        expect(percentForSession(settings, 'x', 'psico', 'office')).toBe(80);
        expect(percentForSession(settings, 'x', 'psico', 'online')).toBe(50);
        expect(percentForSession(settings, 'x', 'other', 'clinic')).toBe(50);
        expect(percentForSession(settings, 'x', null, 'clinic')).toBe(50);
        expect(percentForSession(settings, 'own', 'psico', 'office')).toBe(70);
    });

    it('reads the place of a session: online wins, the office only when chosen, else the clinic', () => {
        expect(payoutPlaceOf('online', 'professional_office')).toBe('online');
        expect(payoutPlaceOf('in_person', 'professional_office')).toBe('office');
        expect(payoutPlaceOf('in_person', 'clinic')).toBe('clinic');
        expect(payoutPlaceOf(null, null)).toBe('clinic');
    });

    it('adds days across months and years', () => {
        expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
        expect(addDays('2027-02-25', 5)).toBe('2027-03-02');
        expect(addDays('2027-01-10', 0)).toBe('2027-01-10');
    });

    it('tells the professional the due date, the kind and the payment date', () => {
        const alert = payoutAlertText({ professionalName: 'Ana', periodStart: '2026-12-01', sessions: 3, amountCents: 1000, coverage: 'plan', dueOn: '2027-01-12' });
        expect(alert).toContain('(convênio)');
        expect(alert).toContain('até 12/01/2027');
        const reminder = payoutAlertText({ professionalName: 'Ana', periodStart: '2026-12-01', sessions: 3, amountCents: 1000, reminder: true });
        expect(reminder).toContain('Lembrete');
        expect(payoutReceivedText('2026-12-01', '2027-01-20')).toContain('até 20/01/2027');
        expect(payoutReceivedText('2026-12-01')).not.toContain('até');
    });

    it('writes the alert with the month, the sessions, the amount and what to send back', () => {
        const text = payoutAlertText({ professionalName: 'Ana Teste (Psicóloga)', periodStart: '2026-12-01', sessions: 12, amountCents: 96_000 });
        expect(text).toContain('Olá, Ana!');
        expect(text).toContain('dezembro de 2026');
        expect(text).toContain('Sessões atendidas: 12');
        expect(text).toMatch(/R\$\s?960,00/);
        expect(text).toContain('PDF');
    });
});
