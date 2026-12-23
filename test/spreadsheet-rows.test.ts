import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/utils/spreadsheetRows';

describe('parseCsv', () => {
    it('reads quoted fields, doubled quotes and line breaks inside quotes', () => {
        expect(parseCsv('nome,obs\r\n"Silva, Ana","disse ""oi""\nlinha 2"\r\n')).toEqual([
            ['nome', 'obs'], ['Silva, Ana', 'disse "oi"\nlinha 2'],
        ]);
    });
    it('detects semicolons, strips the BOM and skips blank lines', () => {
        expect(parseCsv('\uFEFFa;b\n\n1;2\n')).toEqual([['a', 'b'], ['1', '2']]);
    });
});
