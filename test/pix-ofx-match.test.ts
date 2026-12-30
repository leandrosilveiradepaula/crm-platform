import { describe, expect, it } from 'vitest';
import { matchPixOfxCredit, suggestPixOfxMatches, type PixOfxMatchCredit } from '../src/lib/finance/pix-ofx-match';
import type { PixReconciliationRow } from '../src/services/PixReconciliationService';

const row = (id: string, overrides: Partial<PixReconciliationRow> = {}): PixReconciliationRow => ({
    id, patientId: 'p-' + id, patientName: 'Paciente ' + id, amountCents: 20000, dueOn: '2027-01-05', txid: 'TXID' + id,
    status: 'open', createdVia: 'manual', createdAt: '2027-01-01T00:00:00Z', createdBy: 'QA',
    confirmedAt: null, confirmedBy: null, appointmentCount: 1, ...overrides,
});
const credit = (id: string, overrides: Partial<PixOfxMatchCredit> = {}): PixOfxMatchCredit => ({
    id, amountCents: 20000, postedOn: '2027-01-05', transactionType: 'CREDIT', references: 'PIX RECEBIDO',
    unavailable: false, ...overrides,
});
const offers = (credits: PixOfxMatchCredit[], rows: PixReconciliationRow[]) =>
    suggestPixOfxMatches(credits, rows).map((entry) => entry.offer?.id ?? null);

describe('OFX credit suggestions', () => {
    it('offers the single open charge matched by TxID, or by amount alone', () => {
        const rows = [row('a'), row('b')];

        expect(offers([credit('1', { references: 'pix txidb' })], rows)).toEqual(['b']);
        expect(offers([credit('1')], [row('a')])).toEqual(['a']);
    });

    it('never chooses between several charges or several credits', () => {
        expect(offers([credit('1')], [row('a'), row('b')])).toEqual([null]);
        expect(offers([credit('1'), credit('2')], [row('a')])).toEqual([null, null]);
    });

    it('does not offer a paid charge, a different amount or a non-credit type matched by amount', () => {
        expect(offers([credit('1')], [row('a', { status: 'paid' })])).toEqual([null]);
        const [mismatch] = suggestPixOfxMatches([credit('1', { references: 'TXIDa', amountCents: 100 })], [row('a')]);
        expect(mismatch.match.kind).toBe('txid_amount_mismatch');
        expect(mismatch.offer).toBeNull();
        expect(offers([credit('1', { transactionType: 'INT' })], [row('a')])).toEqual([null]);
    });

    it('matches money up to 30 days before an unpaid charge, and never before a paid one', () => {
        const rows = [row('a', { createdAt: '2027-02-04T12:00:00Z' })];

        expect(offers([credit('1', { postedOn: '2027-01-05' })], rows)).toEqual(['a']); // exactly 30 days
        expect(offers([credit('1', { postedOn: '2027-01-04' })], rows)).toEqual([null]);
        const [byTxid] = suggestPixOfxMatches([credit('1', { postedOn: '2027-01-04', references: 'TXIDa' })], rows);
        expect(byTxid.match).toEqual({ kind: 'none', rows: [] });
        const paid = [row('a', { status: 'paid', createdAt: '2027-01-06T12:00:00Z' })];
        expect(matchPixOfxCredit(credit('1'), paid).kind).toBe('none');
    });

    it('suggests the charge that existed when the money arrived over a later one, leaving both to choose', () => {
        const rows = [row('older'), row('newer', { createdAt: '2027-01-08T12:00:00Z' })];
        const [entry] = suggestPixOfxMatches([credit('1')], rows);

        expect(entry.offer?.id).toBe('older');
        expect(entry.choices.map((item) => item.id)).toEqual(['older', 'newer']);
    });

    it('follows the organization time zone for the calendar day', () => {
        // 03:30Z is the 6th in Sao Paulo and still the 5th in Manaus.
        const rows = [row('a'), row('b', { createdAt: '2027-01-06T03:30:00Z' })];

        expect(suggestPixOfxMatches([credit('1')], rows)[0].offer?.id).toBe('a');
        expect(suggestPixOfxMatches([credit('1')], rows, 'America/Manaus')[0].offer).toBeNull();
    });

    it('gives no choice for a used or blocked credit', () => {
        const [entry] = suggestPixOfxMatches([credit('1', { unavailable: true })], [row('a')]);

        expect(entry.choices).toEqual([]);
        expect(entry.offer).toBeNull();
    });

    it('ignores used or blocked credits, which therefore do not hide the free one', () => {
        expect(offers([credit('1', { unavailable: true }), credit('2')], [row('a')])).toEqual([null, 'a']);
    });
});
