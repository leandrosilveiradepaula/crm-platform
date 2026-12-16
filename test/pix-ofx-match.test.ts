import { describe, expect, it } from 'vitest';
import { suggestPixOfxMatches, type PixOfxMatchCredit } from '../src/lib/finance/pix-ofx-match';
import type { PixReconciliationRow } from '../src/services/PixReconciliationService';

const row = (id: string, overrides: Partial<PixReconciliationRow> = {}): PixReconciliationRow => ({
    id, patientName: 'Paciente ' + id, amountCents: 20000, dueOn: '2027-01-05', txid: 'TXID' + id,
    status: 'open', createdVia: 'manual', createdAt: '2027-01-01T00:00:00Z', createdBy: 'QA',
    confirmedAt: null, confirmedBy: null, appointmentCount: 1, ...overrides,
});
const credit = (id: string, overrides: Partial<PixOfxMatchCredit> = {}): PixOfxMatchCredit => ({
    id, amountCents: 20000, transactionType: 'CREDIT', references: 'PIX RECEBIDO', unavailable: false, ...overrides,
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

    it('ignores used or blocked credits, which therefore do not hide the free one', () => {
        expect(offers([credit('1', { unavailable: true }), credit('2')], [row('a')])).toEqual([null, 'a']);
    });
});
