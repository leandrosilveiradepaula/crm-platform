import { addDays } from './health-plan-rules';

/** What the clinic expects from a health plan for one performed session, and where it stands. */
export type ReceivableStatus = 'open' | 'overdue' | 'paid' | 'denied' | 'unpriced';

export const RECEIVABLE_STATUS_LABELS: Readonly<Record<ReceivableStatus, string>> = Object.freeze({
    open: 'A receber', overdue: 'Em atraso', paid: 'Paga', denied: 'Glosada', unpriced: 'Sem valor do plano',
});

export interface PlanReceivableRow {
    appointmentId: string;
    patientId: string;
    patientName: string;
    /** Local date of the session, YYYY-MM-DD. */
    date: string;
    serviceName: string;
    planId: string | null;
    planName: string;
    /** The plan's value per session, from the recorded price; null when it is not set. */
    expectedCents: number | null;
    receivedCents: number | null;
    status: ReceivableStatus;
    reason: string | null;
    settledOn: string | null;
    /** The plan asks for a token on each session and none was recorded: the plan may refuse to pay. */
    tokenMissing: boolean;
    /** The batch (malote) that sent the session; only a sent session is paid or refused. */
    batch: { id: string; number: number; sentOn: string; protocol: string | null } | null;
}

/** One batch sent to a plan: what was asked, what came back and what is still unanswered. */
export interface PlanBatch {
    id: string;
    number: number;
    planName: string;
    sentOn: string;
    protocol: string | null;
    sessions: number;
    pendingSessions: number;
    sentCents: number;
    paidCents: number;
    deniedCents: number;
}

export type PlanBatchItem = { expectedCents: number; settlement: { status: 'paid' | 'denied'; receivedCents: number | null } | null };

export function batchTotals(items: readonly PlanBatchItem[]) {
    return items.reduce((total, item) => ({
        sessions: total.sessions + 1,
        pendingSessions: total.pendingSessions + (item.settlement ? 0 : 1),
        sentCents: total.sentCents + item.expectedCents,
        paidCents: total.paidCents + (item.settlement?.status === 'paid' ? item.settlement.receivedCents ?? 0 : 0),
        deniedCents: total.deniedCents + (item.settlement?.status === 'denied' ? item.expectedCents : 0),
    }), { sessions: 0, pendingSessions: 0, sentCents: 0, paidCents: 0, deniedCents: 0 });
}

/** A session can go in a new batch when it has the plan's value and was neither sent nor answered. */
export const canSendToPlan = (row: PlanReceivableRow) =>
    Boolean(row.planId) && row.expectedCents !== null && !row.batch && (row.status === 'open' || row.status === 'overdue');

export interface PlanReceivableTotals {
    planId: string | null;
    planName: string;
    sessions: number;
    expectedCents: number;
    receivedCents: number;
    openCents: number;
    overdueCents: number;
    deniedCents: number;
    unpriced: number;
}

export function receivableStatus(input: {
    settlement: { status: 'paid' | 'denied' } | null; expectedCents: number | null; date: string; today: string; deadlineDays: number | null;
}): ReceivableStatus {
    if (input.settlement) return input.settlement.status;
    if (input.expectedCents === null) return 'unpriced';
    if (input.deadlineDays && input.today > addDays(input.date, input.deadlineDays)) return 'overdue';
    return 'open';
}

/** One summary per plan: what is expected, received, still open, overdue and refused. */
export function totalsByPlan(rows: readonly PlanReceivableRow[]): PlanReceivableTotals[] {
    const map = new Map<string, PlanReceivableTotals>();
    for (const row of rows) {
        const key = row.planId ?? row.planName;
        const total = map.get(key) ?? { planId: row.planId, planName: row.planName, sessions: 0, expectedCents: 0, receivedCents: 0, openCents: 0, overdueCents: 0, deniedCents: 0, unpriced: 0 };
        total.sessions += 1;
        const expected = row.expectedCents ?? 0;
        total.expectedCents += expected;
        if (row.status === 'paid') total.receivedCents += row.receivedCents ?? 0;
        else if (row.status === 'denied') total.deniedCents += expected;
        else if (row.status === 'overdue') total.overdueCents += expected;
        else if (row.status === 'open') total.openCents += expected;
        else total.unpriced += 1;
        map.set(key, total);
    }
    return [...map.values()].sort((a, b) => a.planName.localeCompare(b.planName, 'pt-BR'));
}
