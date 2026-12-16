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

    it('ignores debits, non-positive transactions, and repeated FITIDs', () => {
        const result = parseOfxStatement(statement([
            transaction({ fitId: 'same-id' }),
            transaction({ type: 'DEBIT', amount: '-25.00', fitId: 'debit-id' }),
            transaction({ amount: '-25.00', fitId: 'negative-id' }),
            transaction({ amount: '80.00', fitId: 'same-id' }),
        ].join('\n')));

        expect(result.credits).toHaveLength(1);
        expect(result.credits[0].amountCents).toBe(12590);
        expect(result.ignoredTransactions).toBe(3);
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
});
