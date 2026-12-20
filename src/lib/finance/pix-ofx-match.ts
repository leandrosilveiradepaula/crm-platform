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
    /** Already linked, or the database refuses to link it: never offers a button. */
    unavailable: boolean;
    /** May be attached to a hand-confirmed charge but never settles an open one. */
    linkOnly?: boolean;
};

export type PixOfxMatch = {
    kind: 'txid' | 'txid_amount_mismatch' | 'amount' | 'none';
    rows: PixReconciliationRow[];
};

export const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

/** A hand-confirmed charge may have been paid this many days before it was registered. */
const EARLY_PAYMENT_DAYS = 7;
/** ...and the credit may arrive this many days after the manual confirmation. */
const LATE_PAYMENT_DAYS = 3;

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

/** Open charges need the money after their creation; paid ones may have been paid a few days earlier. */
function canExplain(row: PixReconciliationRow, postedOn: string, timeZone: string) {
    const tolerance = row.status === 'paid' ? EARLY_PAYMENT_DAYS : 0;
    return dayIn(timeZone, row.createdAt) <= addDays(postedOn, tolerance);
}

/** Linking a credit to a hand-confirmed charge: not long after that confirmation. */
function canLink(row: PixReconciliationRow, postedOn: string, timeZone: string) {
    return row.status === 'paid'
        && (!row.confirmedAt || postedOn <= addDays(dayIn(timeZone, row.confirmedAt), LATE_PAYMENT_DAYS));
}

export function matchPixOfxCredit(
    credit: Omit<PixOfxMatchCredit, 'id' | 'unavailable' | 'linkOnly'>, allRows: PixReconciliationRow[],
    timeZone = DEFAULT_TIME_ZONE,
): PixOfxMatch {
    // Money received before an open charge existed does not settle it.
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
 * `offer` is the only unpaid charge (open, or replaced and still payable) a credit
 * may be confirmed against: exactly one
 * candidate, and no other available credit pointing at the same charge.
 * `linkable` are hand-confirmed charges the credit may be attached to; a person
 * picks one, and nothing is settled again.
 */
export function suggestPixOfxMatches<T extends PixOfxMatchCredit>(
    credits: T[], rows: PixReconciliationRow[], linkedChargeIds: ReadonlySet<string> = new Set(),
    timeZone = DEFAULT_TIME_ZONE,
) {
    const entries = credits.map((credit) => ({ credit, match: matchPixOfxCredit(credit, rows, timeZone) }));
    const candidateCounts = new Map<string, number>();
    for (const { credit, match } of entries) {
        if (credit.unavailable || credit.linkOnly || (match.kind !== 'txid' && match.kind !== 'amount')) continue;
        for (const row of match.rows) {
            if (row.status !== 'paid') candidateCounts.set(row.id, (candidateCounts.get(row.id) ?? 0) + 1);
        }
    }
    return entries.map(({ credit, match }) => {
        // Charges registered after the money arrived are only there to be linked:
        // they neither get nor take away a confirmation.
        const confirmable = match.rows.filter((row) => !registeredAfterCredit(row, credit.postedOn, timeZone));
        const only = confirmable.length === 1 ? confirmable[0] : null;
        const offer = !credit.unavailable && !credit.linkOnly && (match.kind === 'txid' || match.kind === 'amount')
            && only && only.status !== 'paid' && candidateCounts.get(only.id) === 1
            ? only : null;
        const linkable = !credit.unavailable && (match.kind === 'txid' || match.kind === 'amount')
            ? match.rows.filter((row) => canLink(row, credit.postedOn, timeZone) && !linkedChargeIds.has(row.id))
            : [];
        return { credit, match, offer, linkable };
    });
}
