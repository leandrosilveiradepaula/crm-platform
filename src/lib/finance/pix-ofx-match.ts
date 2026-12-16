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

export function matchPixOfxCredit(
    credit: Omit<PixOfxMatchCredit, 'id' | 'unavailable'>, allRows: PixReconciliationRow[],
): PixOfxMatch {
    // Money received before the charge existed did not pay it. Same rule as the database.
    const rows = allRows.filter((row) => SAO_PAULO_DATE.format(new Date(row.createdAt)) <= credit.postedOn);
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
        const only = match.rows.length === 1 ? match.rows[0] : null;
        const offer = !credit.unavailable && (match.kind === 'txid' || match.kind === 'amount')
            && only?.status === 'open' && candidateCounts.get(only.id) === 1
            ? only : null;
        const linkable = !credit.unavailable && (match.kind === 'txid' || match.kind === 'amount')
            ? match.rows.filter((row) => row.status === 'paid' && !linkedChargeIds.has(row.id))
            : [];
        return { credit, match, offer, linkable };
    });
}
