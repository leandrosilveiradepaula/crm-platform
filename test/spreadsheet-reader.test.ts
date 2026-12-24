import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readFirstSheetRows } from '@/utils/spreadsheet';

describe('readFirstSheetRows', () => {
    it('reads the first sheet as plain values, including formulas, rich text and dates', async () => {
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('First');
        workbook.addWorksheet('Second').addRow(['ignored']);
        sheet.addRow(['Name', 'Value', 'Total', 'Date']);
        sheet.addRow(['Ana', 10, { formula: 'B2*2', result: 20 }, new Date('2026-12-24T00:00:00Z')]);
        sheet.addRow([{ richText: [{ text: 'Be' }, { text: 'to' }] }, null, 5]);
        const buffer = await workbook.xlsx.writeBuffer();

        const rows = await readFirstSheetRows(buffer as ArrayBuffer);

        expect(rows[0]).toEqual(['Name', 'Value', 'Total', 'Date']);
        expect(rows[1]).toEqual(['Ana', 10, 20, '2026-12-24']);
        expect(rows[2].slice(0, 3)).toEqual(['Beto', '', 5]);
    });
});
