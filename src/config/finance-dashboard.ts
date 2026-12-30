/**
 * Financial dashboard of the clinic: one month at a glance (received, owed now, health plans, payouts).
 * Pure helpers; the numbers come from the services that already own each flow.
 */
import type { LedgerTotals } from '@/services/PaymentLedgerService';
import type { PlanReceivableTotals } from './plan-receivables';

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** A valid `YYYY-MM` between 2020 and 2100, else null. */
export function parseMonth(value: unknown): string | null {
    const match = typeof value === 'string' ? MONTH.exec(value) : null;
    return match && Number(match[1]) >= 2020 && Number(match[1]) <= 2100 ? value as string : null;
}

export function shiftMonth(month: string, by: number): string {
    const [year, number] = month.split('-').map(Number);
    const date = new Date(Date.UTC(year, number - 1 + by, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** First and last calendar day of a month, as YYYY-MM-DD. */
export function monthBounds(month: string): { from: string; to: string } {
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
    return { from: `${month}-01`, to: `${month}-${String(next.getUTCDate()).padStart(2, '0')}` };
}

export const monthLabel = (month: string): string => `${MONTHS[Number(month.slice(5, 7)) - 1] ?? ''} de ${month.slice(0, 4)}`;

export type ReceivedSummary = { pixCents: number; planCents: number; manualCents: number; creditCents: number; receivedCents: number; refundedCents: number; netCents: number; unrecordedCount: number };

/** Money received in the month, what was given back, and the net. A payment with credit counts as received on the day it is used. */
export function receivedSummary(totals: LedgerTotals): ReceivedSummary {
    const receivedCents = totals.pixCents + totals.planCents + totals.manualCents + totals.creditCents;
    return { ...totals, receivedCents, netCents: receivedCents - totals.refundedCents };
}

export type OwedItem = { amountCents: number | null };
export type OwedPatient = { status: 'ready' | 'review'; items: OwedItem[]; charges: Array<{ status: 'open' | 'replaced'; amountCents: number; dueOn: string }> };
export type OwedSummary = {
    patients: number; owedCents: number; unpricedSessions: number; heldPatients: number;
    openPixCount: number; openPixCents: number; overduePixCount: number; overduePixCents: number;
};

/** What patients owe today: priced sessions not yet paid, sessions with no confirmed price, patients held for review and the open Pix codes. */
export function owedSummary(patients: readonly OwedPatient[], today: string): OwedSummary {
    const summary: OwedSummary = { patients: 0, owedCents: 0, unpricedSessions: 0, heldPatients: 0, openPixCount: 0, openPixCents: 0, overduePixCount: 0, overduePixCents: 0 };
    for (const patient of patients) {
        let owes = false;
        for (const item of patient.items) {
            if (item.amountCents === null) { summary.unpricedSessions++; owes = true; } else if (item.amountCents > 0) { summary.owedCents += item.amountCents; owes = true; }
        }
        if (owes) summary.patients++;
        if (patient.status === 'review') summary.heldPatients++;
        for (const charge of patient.charges) {
            if (charge.status !== 'open') continue;
            summary.openPixCount++; summary.openPixCents += charge.amountCents;
            if (charge.dueOn < today) { summary.overduePixCount++; summary.overduePixCents += charge.amountCents; }
        }
    }
    return summary;
}

export type PlanSummary = { sessions: number; expectedCents: number; receivedCents: number; openCents: number; overdueCents: number; deniedCents: number; unpriced: number };

export function planSummary(totals: readonly PlanReceivableTotals[]): PlanSummary {
    return totals.reduce<PlanSummary>((sum, item) => ({
        sessions: sum.sessions + item.sessions, expectedCents: sum.expectedCents + item.expectedCents, receivedCents: sum.receivedCents + item.receivedCents,
        openCents: sum.openCents + item.openCents, overdueCents: sum.overdueCents + item.overdueCents, deniedCents: sum.deniedCents + item.deniedCents, unpriced: sum.unpriced + item.unpriced,
    }), { sessions: 0, expectedCents: 0, receivedCents: 0, openCents: 0, overdueCents: 0, deniedCents: 0, unpriced: 0 });
}

export type PayoutLike = { status: 'waiting_invoice' | 'invoice_received' | 'paid'; amountCents: number; invoiceDueOn: string | null; paidAt: string | null };
export type PayoutSummary = {
    waitingCount: number; waitingCents: number; lateInvoiceCount: number; toPayCount: number; toPayCents: number; paidCount: number; paidCents: number;
};

/** Payouts still open (waiting for the invoice, or invoice received and not paid) and what was paid in the month (`paidInMonth` decides). */
export function payoutSummary(rows: readonly PayoutLike[], today: string, paidInMonth: (paidAt: string) => boolean): PayoutSummary {
    const summary: PayoutSummary = { waitingCount: 0, waitingCents: 0, lateInvoiceCount: 0, toPayCount: 0, toPayCents: 0, paidCount: 0, paidCents: 0 };
    for (const row of rows) {
        if (row.status === 'waiting_invoice') {
            if (row.amountCents <= 0) continue;
            summary.waitingCount++; summary.waitingCents += row.amountCents;
            if (row.invoiceDueOn && row.invoiceDueOn < today) summary.lateInvoiceCount++;
        } else if (row.status === 'invoice_received') {
            summary.toPayCount++; summary.toPayCents += row.amountCents;
        } else if (row.paidAt && paidInMonth(row.paidAt)) {
            summary.paidCount++; summary.paidCents += row.amountCents;
        }
    }
    return summary;
}
