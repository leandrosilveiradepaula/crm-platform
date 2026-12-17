import { describe, expect, it } from 'vitest';
import { parseOfxStatement } from '../src/lib/finance/ofx-statement';

function statement(transactions: string, currency = 'BRL') {
    return [
        'OFXHEADER:100',
        'DATA:OFXSGML',
        'VERSION:102',
        '<OFX>',
        '<BANKMSGSRSV1><STMTTRNRS><STMTRS>',
        '<CURDEF>' + currency,
        '<BANKTRANLIST>',
        transactions,
        '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1>',
        '</OFX>',
    ].join('\n');
}

function transaction({
    type = 'CREDIT',
    date = '20261205101500[-3:BRT]',
    amount = '125.90',
    fitId = 'TXID-TESTE-00000001',
    memo = 'Pix recebido',
}: {
    type?: string;
    date?: string;
    amount?: string;
    fitId?: string;
    memo?: string;
} = {}) {
    return [
        '<STMTTRN>',
        '<TRNTYPE>' + type,
        '<DTPOSTED>' + date,
        '<TRNAMT>' + amount,
        '<FITID>' + fitId,
        '<MEMO>' + memo,
        '</STMTTRN>',
    ].join('\n');
}

describe('OFX statement parsing for Pix reconciliation', () => {
    it('extracts positive BRL credits and keeps TxID reference text in memory', () => {
        const result = parseOfxStatement(statement(transaction({ memo: 'Pix recebido TXID-TESTE-00000001' })));

        expect(result.credits).toEqual([{
            id: 'TXID-TESTE-00000001',
            amountCents: 12590,
            postedOn: '2026-12-05',
            transactionType: 'CREDIT',
            references: 'Pix recebido TXID-TESTE-00000001 TXID-TESTE-00000001',
        }]);
        expect(result.ignoredTransactions).toBe(0);
        expect(result.invalidTransactions).toBe(0);
    });

    it('ignores debits and non-positive transactions, and keeps entries that reuse a FITID', () => {
        const result = parseOfxStatement(statement([
            transaction({ fitId: 'same-id' }),
            transaction({ type: 'DEBIT', amount: '-25.00', fitId: 'debit-id' }),
            transaction({ amount: '-25.00', fitId: 'negative-id' }),
            transaction({ amount: '80.00', fitId: 'same-id' }),
        ].join('\n')));

        // "same-id" comes back with another amount: neither entry is silently dropped.
        expect(result.credits.map((credit) => credit.amountCents)).toEqual([12590, 8000]);
        expect(result.credits.every((credit) => credit.missingFitId)).toBe(true);
        expect(new Set(result.credits.map((credit) => credit.id)).size).toBe(2);
        expect(result.reusedFitIdCredits).toBe(2);
        expect(result.ignoredTransactions).toBe(2);
        expect(result.invalidTransactions).toBe(0);
    });

    it('reads an exact repetition of one entry only once', () => {
        const result = parseOfxStatement(statement([
            transaction({ fitId: 'same-id' }), transaction({ fitId: 'same-id' }),
        ].join('\n')));

        expect(result.credits).toHaveLength(1);
        expect(result.credits[0].id).toBe('same-id');
        expect(result.credits[0].missingFitId).toBeUndefined();
        expect(result.ignoredTransactions).toBe(1);
        expect(result.reusedFitIdCredits).toBe(0);
    });

    it.each([
        ['date', { date: '20261206101500' }],
        ['amount', { amount: '80.00' }],
        ['memo', { memo: 'Pix de outra pessoa' }],
    ])('keeps both entries when a repeated FITID differs in %s', (_field, change) => {
        const result = parseOfxStatement(statement([
            transaction({ fitId: 'reused' }), transaction({ fitId: 'reused', ...change }),
            transaction({ fitId: 'reused', ...change }), transaction({ fitId: 'other' }),
        ].join('\n')));

        expect(result.credits.map((credit) => [credit.id === 'other', credit.missingFitId ?? false]))
            .toEqual([[false, true], [false, true], [true, false]]);
        expect(result.reusedFitIdCredits).toBe(2);
        expect(result.ignoredTransactions).toBe(1);
    });

    it('rejects statements without a declared currency and currencies other than BRL', () => {
        expect(() => parseOfxStatement(statement(transaction(), ''))).toThrow('currency_unknown');
        expect(() => parseOfxStatement(statement(transaction(), 'USD'))).toThrow('unsupported_currency');
    });

    it('counts invalid transaction values and dates without offering them as credits', () => {
        const result = parseOfxStatement(statement([
            transaction({ amount: '1.001', fitId: 'invalid-amount' }),
            transaction({ date: '20261340101500', fitId: 'invalid-date' }),
        ].join('\n')));

        expect(result.credits).toHaveLength(0);
        expect(result.invalidTransactions).toBe(2);
    });

    it('limits parsing to 500 transactions', () => {
        const contents = statement(Array.from({ length: 501 }, (_, index) => transaction({ fitId: 'id-' + index })).join('\n'));

        expect(() => parseOfxStatement(contents)).toThrow('too_many_transactions');
    });

    it('rejects files that do not contain an OFX document or bank transactions', () => {
        expect(() => parseOfxStatement('not an ofx file')).toThrow('invalid_format');
        expect(() => parseOfxStatement(statement(''))).toThrow('no_transactions');
    });

    it('rejects more than one bank or card statement in the same file', () => {
        const contents = statement(transaction());

        expect(() => parseOfxStatement(contents.replace('<STMTRS>', '<STMTRS><STMTRS>'))).toThrow('multiple_statements');
        expect(() => parseOfxStatement(contents.replace('<STMTRS>', '<STMTRS><CCSTMTRS>'))).toThrow('multiple_statements');
    });

    it('reads the statement period and drops an inverted one', () => {
        const period = (start: string, end: string) => parseOfxStatement(statement(
            '<DTSTART>' + start + '\n<DTEND>' + end + '\n' + transaction(),
        ));

        expect(period('20261201000000', '20261231235959')).toMatchObject({
            statementStartOn: '2026-12-01', statementEndOn: '2026-12-31',
        });
        expect(period('20261231', '20261201')).toMatchObject({ statementStartOn: null, statementEndOn: null });
        expect(parseOfxStatement(statement(transaction()))).toMatchObject({ statementStartOn: null, statementEndOn: null });
    });

    it('marks credits the bank sent without FITID', () => {
        const [withId, withoutId] = parseOfxStatement(statement([
            transaction(), transaction({ fitId: '' }),
        ].join('\n'))).credits;

        expect(withId.missingFitId).toBeUndefined();
        expect(withoutId.missingFitId).toBe(true);
    });
});
