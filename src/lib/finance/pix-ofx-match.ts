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
};

export type PixOfxMatch = {
    kind: 'txid' | 'txid_amount_mismatch' | 'amount' | 'none';
    rows: PixReconciliationRow[];
};

const SAO_PAULO_DATE = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

/**
 * A hand-confirmed charge may have been paid this many days before it was
 * registered. Applies to linking only, which settles nothing; same as the database.
 */
const EARLY_PAYMENT_DAYS = 7;

const registeredOn = (row: PixReconciliationRow) => SAO_PAULO_DATE.format(new Date(row.createdAt));

export const registeredAfterCredit = (row: PixReconciliationRow, postedOn: string) => registeredOn(row) > postedOn;

function canExplain(row: PixReconciliationRow, postedOn: string) {
    const tolerance = row.status === 'paid' ? EARLY_PAYMENT_DAYS : 0;
    return registeredOn(row) <= new Date(Date.parse(postedOn) + tolerance * 86_400_000).toISOString().slice(0, 10);
}

export function matchPixOfxCredit(
    credit: Omit<PixOfxMatchCredit, 'id' | 'unavailable'>, allRows: PixReconciliationRow[],
): PixOfxMatch {
    // Money received before an open charge existed does not settle it.
    const rows = allRows.filter((row) => canExplain(row, credit.postedOn));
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
 * `offer` is the only open charge a credit may be confirmed against: exactly one
 * candidate, and no other available credit pointing at the same charge.
 * `linkable` are hand-confirmed charges the credit may be attached to; a person
 * picks one, and nothing is settled again.
 */
export function suggestPixOfxMatches<T extends PixOfxMatchCredit>(
    credits: T[], rows: PixReconciliationRow[], linkedChargeIds: ReadonlySet<string> = new Set(),
) {
    const entries = credits.map((credit) => ({ credit, match: matchPixOfxCredit(credit, rows) }));
    const candidateCounts = new Map<string, number>();
    for (const { credit, match } of entries) {
        if (credit.unavailable || (match.kind !== 'txid' && match.kind !== 'amount')) continue;
        for (const row of match.rows) {
            if (row.status === 'open') candidateCounts.set(row.id, (candidateCounts.get(row.id) ?? 0) + 1);
        }
    }
    return entries.map(({ credit, match }) => {
        // Charges registered after the money arrived are only there to be linked:
        // they neither get nor take away a confirmation.
        const confirmable = match.rows.filter((row) => !registeredAfterCredit(row, credit.postedOn));
        const only = confirmable.length === 1 ? confirmable[0] : null;
        const offer = !credit.unavailable && (match.kind === 'txid' || match.kind === 'amount')
            && only?.status === 'open' && candidateCounts.get(only.id) === 1
            ? only : null;
        const linkable = !credit.unavailable && (match.kind === 'txid' || match.kind === 'amount')
            ? match.rows.filter((row) => row.status === 'paid' && !linkedChargeIds.has(row.id))
            : [];
        return { credit, match, offer, linkable };
    });
}
