import { describe, expect, it } from 'vitest';
import { parseOfxStatement } from '@/lib/finance/ofx-statement';

const statement = (transactions: string, currency = 'BRL') => `
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>${currency}</CURDEF>
<BANKTRANLIST><DTSTART>20270101000000</DTSTART><DTEND>20270131235959</DTEND>
${transactions}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const tx = (id: string, amount: string, type = 'CREDIT', date = '20270105120000') =>
    `<STMTTRN><TRNTYPE>${type}</TRNTYPE><DTPOSTED>${date}</DTPOSTED><TRNAMT>${amount}</TRNAMT><FITID>${id}</FITID><NAME>Pagamento</NAME></STMTTRN>`;

describe('parseOfxStatement', () => {
    it('keeps only positive BRL credits and deduplicates FITID', () => {
        const result = parseOfxStatement(statement(tx('same', '40.00') + tx('same', '40.00') + tx('debit', '-2.00', 'DEBIT')));
        expect(result.credits).toEqual([{ id: 'same', amountCents: 4000, postedOn: '2027-01-05', transactionType: 'CREDIT', references: 'Pagamento same' }]);
        expect(result.ignoredTransactions).toBe(2);
    });

    it('rejects missing/unsupported currency and multiple statements', () => {
        expect(() => parseOfxStatement('<OFX></OFX>')).toThrow('currency_unknown');
        expect(() => parseOfxStatement(statement(tx('a', '1'), 'USD'))).toThrow('unsupported_currency');
        expect(() => parseOfxStatement(statement(tx('a', '1')).replace('<STMTRS>', '<STMTRS><STMTRS>'))).toThrow('multiple_statements');
    });

    it('counts malformed amounts and dates as invalid instead of creating credits', () => {
        const result = parseOfxStatement(statement(tx('bad-amount', '1.234') + tx('bad-date', '2.00', 'CREDIT', '20270230000000')));
        expect(result.credits).toHaveLength(0);
        expect(result.invalidTransactions).toBe(2);
    });

    it('rejects empty statements and statements beyond the supported transaction limit', () => {
        expect(() => parseOfxStatement(statement(''))).toThrow('no_transactions');
        expect(() => parseOfxStatement(statement(Array.from({ length: 501 }, (_, i) => tx(String(i), '1')).join('')))).toThrow('too_many_transactions');
    });
});
