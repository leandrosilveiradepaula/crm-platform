export type SpreadsheetRow = unknown[];

/** RFC 4180-style CSV: quoted fields, doubled quotes and line breaks inside quotes. */
export function parseCsv(text: string, delimiter?: string): SpreadsheetRow[] {
    const source = text.replace(/^\uFEFF/, '');
    const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
    const separator = delimiter ?? (firstLine.split(';').length > firstLine.split(',').length ? ';' : ',');
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (quoted) {
            if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
            else if (char === '"') quoted = false;
            else field += char;
        } else if (char === '"') quoted = true;
        else if (char === separator) { row.push(field); field = ''; }
        else if (char === '\n' || char === '\r') {
            if (char === '\r' && source[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.some((cell) => cell !== '')) rows.push(row);
            row = [];
        } else field += char;
    }
    row.push(field);
    if (row.some((cell) => cell !== '')) rows.push(row);
    return rows;
}

/** Reads the first sheet of a .csv or .xlsx file in the browser. The legacy .xls format is not supported. */
export async function readSpreadsheetRows(file: File): Promise<SpreadsheetRow[]> {
    const name = file.name.toLowerCase();
    if (name.endsWith('.csv')) return parseCsv(await file.text());
    if (name.endsWith('.xlsx')) {
        const { readSheet } = await import('read-excel-file/browser');
        return (await readSheet(file)) as SpreadsheetRow[];
    }
    throw new Error('UNSUPPORTED_SPREADSHEET_FORMAT');
}
