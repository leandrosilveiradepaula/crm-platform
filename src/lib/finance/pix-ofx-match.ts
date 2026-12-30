import type { PixReconciliationRow } from '@/services/PixReconciliationService';

/**
 * Suggestion only: nothing here confirms a payment. A person still checks the
 * bank credit and confirms one charge in the dialog.
 */
export type PixOfxMatchCredit = {
    id: string;
    amountCents: number;
    postedOn: string;
    transactionType: string;
    references: string;
    /** Already used, or the database refuses to use it: never offers a button. */
    unavailable: boolean;
};

export type PixOfxMatch = {
    kind: 'txid' | 'txid_amount_mismatch' | 'amount' | 'none';
    rows: PixReconciliationRow[];
};

export const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

/** A Pix may have arrived up to this many days before its charge was registered. */
export const EARLY_PAYMENT_DAYS = 30;

const formatters = new Map<string, Intl.DateTimeFormat>();
/** Calendar day of an instant in the organization's time zone, like the database. */
function dayIn(timeZone: string, instant: string) {
    let formatter = formatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
        formatters.set(timeZone, formatter);
    }
    return formatter.format(new Date(instant));
}

const addDays = (day: string, days: number) =>
    new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

export const registeredAfterCredit = (row: PixReconciliationRow, postedOn: string, timeZone = DEFAULT_TIME_ZONE) =>
    dayIn(timeZone, row.createdAt) > postedOn;

/** Money can precede an unpaid charge for a while; a paid one is only shown for money after it. */
export function canExplain(row: PixReconciliationRow, postedOn: string, timeZone = DEFAULT_TIME_ZONE) {
    return dayIn(timeZone, row.createdAt) <= addDays(postedOn, row.status === 'paid' ? 0 : EARLY_PAYMENT_DAYS);
}

export function matchPixOfxCredit(
    credit: Omit<PixOfxMatchCredit, 'id' | 'unavailable'>, allRows: PixReconciliationRow[],
    timeZone = DEFAULT_TIME_ZONE,
): PixOfxMatch {
    const rows = allRows.filter((row) => canExplain(row, credit.postedOn, timeZone));
    const reference = credit.references.toLocaleLowerCase('en-US');
    const txidMatches = rows.filter((row) => reference.includes(row.txid.toLocaleLowerCase('en-US')));
    if (txidMatches.length) {
        const sameAmount = txidMatches.filter((row) => row.amountCents === credit.amountCents);
        return sameAmount.length
            ? { kind: 'txid', rows: sameAmount }
            : { kind: 'txid_amount_mismatch', rows: txidMatches };
    }

    if (!['CREDIT', 'DEP', 'DIRECTDEP', 'XFER'].includes(credit.transactionType)) {
        return { kind: 'none', rows: [] };
    }
    const amountMatches = rows.filter((row) => row.amountCents === credit.amountCents);
    return amountMatches.length ? { kind: 'amount', rows: amountMatches } : { kind: 'none', rows: [] };
}

/**
 * `choices` are the unpaid charges (open, or replaced and still payable) a person may
 * confirm this credit against. `offer` is the one the CRM suggests: the only candidate
 * that existed when the money arrived (or, with none, the only one at all), with no other
 * available credit pointing at it. Any other choice asks the person to check the patient.
 */
export function suggestPixOfxMatches<T extends PixOfxMatchCredit>(
    credits: T[], rows: PixReconciliationRow[], timeZone = DEFAULT_TIME_ZONE,
) {
    const entries = credits.map((credit) => {
        const match = matchPixOfxCredit(credit, rows, timeZone);
        const choices = !credit.unavailable && (match.kind === 'txid' || match.kind === 'amount')
            ? match.rows.filter((row) => row.status !== 'paid') : [];
        return { credit, match, choices };
    });
    const candidateCounts = new Map<string, number>();
    for (const { choices } of entries) {
        for (const row of choices) candidateCounts.set(row.id, (candidateCounts.get(row.id) ?? 0) + 1);
    }
    return entries.map(({ credit, match, choices }) => {
        const before = choices.filter((row) => !registeredAfterCredit(row, credit.postedOn, timeZone));
        const pool = before.length ? before : choices;
        const offer = pool.length === 1 && candidateCounts.get(pool[0].id) === 1 ? pool[0] : null;
        return { credit, match, choices, offer };
    });
}
