import type { CellValue } from 'exceljs';

/** Reduces an ExcelJS cell value to a plain string, number or empty string. */
function plainCell(value: CellValue): string | number {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === 'object') {
        if ('richText' in value) return value.richText.map((part) => part.text).join('');
        if ('result' in value) return plainCell((value.result ?? '') as CellValue);
        if ('text' in value) return String(value.text ?? '');
        if ('error' in value) return '';
        return '';
    }
    return value as string | number;
}

/** Reads the first sheet of an .xlsx file as rows of plain values. */
export async function readFirstSheetRows(buffer: ArrayBuffer): Promise<(string | number)[][]> {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return [];
    const rows: (string | number)[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row) => {
        const values = (row.values as CellValue[]).slice(1);
        rows.push(Array.from(values, (value) => plainCell(value ?? null)));
    });
    return rows;
}
