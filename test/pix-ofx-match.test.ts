import { describe, expect, it } from 'vitest';
import { matchPixOfxCredit, suggestPixOfxMatches, type PixOfxMatchCredit } from '../src/lib/finance/pix-ofx-match';
import type { PixReconciliationRow } from '../src/services/PixReconciliationService';

const row = (id: string, overrides: Partial<PixReconciliationRow> = {}): PixReconciliationRow => ({
    id, patientName: 'Paciente ' + id, amountCents: 20000, dueOn: '2027-01-05', txid: 'TXID' + id,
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

    it('never matches money received before the charge existed, by Sao Paulo date', () => {
        const rows = [row('a', { createdAt: '2027-01-06T02:00:00Z' })]; // still the 5th in Sao Paulo

        expect(offers([credit('1', { postedOn: '2027-01-05' })], rows)).toEqual(['a']);
        expect(offers([credit('1', { postedOn: '2027-01-04' })], rows)).toEqual([null]);
        const [byTxid] = suggestPixOfxMatches([credit('1', { postedOn: '2027-01-04', references: 'TXIDa' })], rows);
        expect(byTxid.match).toEqual({ kind: 'none', rows: [] });
    });

    it('lets a person link a credit only to a hand-confirmed charge without one', () => {
        const rows = [row('paid', { status: 'paid' }), row('linked', { status: 'paid' })];
        const linkable = (overrides: Partial<PixOfxMatchCredit>) =>
            suggestPixOfxMatches([credit('1', overrides)], rows, new Set(['linked']))[0].linkable.map((item) => item.id);

        expect(linkable({})).toEqual(['paid']);
        expect(linkable({ unavailable: true })).toEqual([]);
        expect(linkable({ amountCents: 100 })).toEqual([]);
        expect(linkable({ postedOn: '2026-12-01' })).toEqual([]);
    });

    it('lets money received up to 7 days before a paid charge be linked to it, without losing the open one', () => {
        const suggest = (createdAt: string) => suggestPixOfxMatches([credit('1')], [
            row('older'), row('newer', { status: 'paid', createdAt }),
        ])[0];

        const within = suggest('2027-01-13T02:00:00Z'); // the 12th in Sao Paulo
        expect(within.offer?.id).toBe('older');
        expect(within.linkable.map((item) => item.id)).toEqual(['newer']);

        const outside = suggest('2027-01-13T03:30:00Z');
        expect(outside.offer?.id).toBe('older');
        expect(outside.match.rows.map((item) => item.id)).toEqual(['older']);
        expect(outside.linkable).toEqual([]);

        // A paid charge that already existed still leaves the choice to the person.
        expect(suggest('2027-01-04T12:00:00Z').offer).toBeNull();
    });

    it('follows the organization time zone for the calendar day', () => {
        // 03:30Z is the 6th in Sao Paulo and still the 5th in Manaus.
        const rows = [row('a', { createdAt: '2027-01-06T03:30:00Z' })];

        expect(suggestPixOfxMatches([credit('1')], rows)[0].offer).toBeNull();
        expect(suggestPixOfxMatches([credit('1')], rows, new Set(), 'America/Manaus')[0].offer?.id).toBe('a');
        expect(matchPixOfxCredit(credit('1'), rows, 'America/Manaus').kind).toBe('amount');
    });

    it('links only until 3 days after the manual confirmation, in the organization time zone', () => {
        const rows = [row('old', { status: 'paid', createdAt: '2026-12-01T12:00:00Z', confirmedAt: '2027-01-05T02:00:00Z' })];
        const linkable = (postedOn: string, zone?: string) =>
            suggestPixOfxMatches([credit('1', { postedOn })], rows, new Set(), zone)[0].linkable.map((item) => item.id);

        expect(linkable('2027-01-07')).toEqual(['old']); // confirmed on the 4th in Sao Paulo
        expect(linkable('2027-01-08')).toEqual([]);
        expect(linkable('2027-01-08', 'UTC')).toEqual(['old']); // the 5th in UTC
        expect(linkable('2027-02-10')).toEqual([]);
    });

    it('lets a credit with a reused FITID be linked but never confirm an open charge', () => {
        const rows = [row('open'), row('paid', { status: 'paid' })];
        const [entry] = suggestPixOfxMatches([credit('1', { linkOnly: true })], rows);

        expect(entry.offer).toBeNull();
        expect(entry.linkable.map((item) => item.id)).toEqual(['paid']);
        expect(suggestPixOfxMatches([credit('1', { linkOnly: true, unavailable: true })], rows)[0].linkable).toEqual([]);
        // A link-only credit does not make another credit's offer ambiguous.
        expect(suggestPixOfxMatches([credit('1', { linkOnly: true }), credit('2')], [row('open')])[1].offer?.id).toBe('open');
    });

    it('never offers to settle an open charge registered after the money arrived', () => {
        const [entry] = suggestPixOfxMatches([credit('1')], [row('a', { createdAt: '2027-01-06T12:00:00Z' })]);

        expect(entry.offer).toBeNull();
        expect(entry.match.rows).toEqual([]);
    });

    it('ignores used or blocked credits, which therefore do not hide the free one', () => {
        expect(offers([credit('1', { unavailable: true }), credit('2')], [row('a')])).toEqual([null, 'a']);
    });
});
