import { EXPENSE_CATEGORIES, type ExpenseCategory } from '@/lib/finance/expenses';

export type MonthResult = {
    month: string; sessions: number; unpricedSessions: number;
    privateCents: number; planCents: number; planLossCents: number; revenueCents: number;
    payoutCents: number;
    /** A coverage with sessions in the month has no payout closed yet. */
    payoutPending: boolean;
    expenses: Array<{ category: ExpenseCategory; cents: number }>; expenseCents: number;
    resultCents: number;
};

export type CashMonth = {
    month: string; privateCents: number; planCents: number; expenseCents: number; payoutCents: number; refundCents: number;
    unmatchedCents: number; unmatchedCount: number; inCents: number; outCents: number; netCents: number;
};

function cents(value: unknown): number {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw new Error('FINANCE_INVALID_DATA');
    return number;
}

const record = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('FINANCE_INVALID_DATA');
    return value as Record<string, unknown>;
};

/** Reads `finance_month_result`. Money given back is not a cost: the session it paid for is not revenue either. */
export function monthResult(month: string, raw: unknown): MonthResult {
    const data = record(raw);
    const privateCents = cents(data.privateCents);
    const planCents = cents(data.planCents);
    const planLossCents = cents(data.planLossCents);
    const payoutCents = cents(data.payoutCents);
    const coverages = Array.isArray(data.payoutCoverages) ? data.payoutCoverages : [];
    const byCategory = new Map((Array.isArray(data.expenses) ? data.expenses : []).map((item) => {
        const row = record(item);
        return [String(row.category), cents(row.cents)] as const;
    }));
    const expenses = EXPENSE_CATEGORIES.flatMap((category) => byCategory.has(category) ? [{ category, cents: byCategory.get(category)! }] : []);
    const expenseCents = expenses.reduce((sum, item) => sum + item.cents, 0);
    const revenueCents = privateCents + planCents - planLossCents;
    return {
        month, sessions: cents(data.sessions), unpricedSessions: cents(data.unpricedSessions),
        privateCents, planCents, planLossCents, revenueCents, payoutCents,
        payoutPending: (cents(data.privateSessions) > 0 && !coverages.includes('particular'))
            || (cents(data.planSessions) > 0 && !coverages.includes('plan')),
        expenses, expenseCents, resultCents: revenueCents - payoutCents - expenseCents,
    };
}

/** Reads `finance_cash_year`. */
export function cashMonths(raw: unknown): CashMonth[] {
    if (!Array.isArray(raw)) throw new Error('FINANCE_INVALID_DATA');
    return raw.map((item) => {
        const row = record(item);
        const value = {
            month: String(row.month), privateCents: cents(row.privateCents), planCents: cents(row.planCents),
            expenseCents: cents(row.expenseCents), payoutCents: cents(row.payoutCents), refundCents: cents(row.refundCents),
            unmatchedCents: cents(row.unmatchedCents), unmatchedCount: cents(row.unmatchedCount),
        };
        const inCents = value.privateCents + value.planCents;
        const outCents = value.expenseCents + value.payoutCents + value.refundCents;
        return { ...value, inCents, outCents, netCents: inCents - outCents };
    });
}
