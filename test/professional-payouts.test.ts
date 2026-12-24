import { describe, expect, it } from 'vitest';
import {
    closingReached, payoutAlertText, payoutAmountCents, percentFor, periodLabel, previousMonthStart, sanitizePayoutSettings,
} from '../src/config/professional-payouts';

describe('Repasse dos profissionais', () => {
    it('cleans the settings: day 1 to 28, percentage 0 to 100, off by default', () => {
        expect(sanitizePayoutSettings(null)).toEqual({ enabled: false, closingDay: 5, defaultPercent: 60, percents: {} });
        const value = sanitizePayoutSettings({ enabled: true, closingDay: 31, defaultPercent: '55,5', percents: { 'prof-1': '70', 'prof 2': 50, ok: 120, bad: 'x' } });
        expect(value).toEqual({ enabled: true, closingDay: 5, defaultPercent: 55.5, percents: { 'prof-1': 70 } });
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
        expect(closingReached({ closingDay: 5 }, 4)).toBe(false);
        expect(closingReached({ closingDay: 5 }, 5)).toBe(true);
        expect(periodLabel('2026-12-01')).toBe('dezembro de 2026');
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
