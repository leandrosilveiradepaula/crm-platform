import { describe, expect, it } from 'vitest';
import { monthlyPixReminderDueOn } from '@/services/MonthlyPixLifecycleService';

describe('monthly Pix reminder cadence', () => {
    it('is due exactly one calendar day after the charge due date', () => {
        expect(monthlyPixReminderDueOn('2027-01-05')).toBe('2027-01-06');
        expect(monthlyPixReminderDueOn('2027-01-31')).toBe('2027-02-01');
    });

    it('rejects malformed dates instead of scheduling a reminder', () => {
        expect(monthlyPixReminderDueOn('2027-02-30')).toBeNull();
        expect(monthlyPixReminderDueOn('not-a-date')).toBeNull();
    });
});
