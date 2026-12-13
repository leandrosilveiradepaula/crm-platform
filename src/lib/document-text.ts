import { inflateRawSync } from 'node:zlib';

/**
 * Server-side plain-text extraction for the assistant's reference documents.
 * Supports PDF (pdf-parse, already a dependency), DOCX (read straight from the
 * ZIP container, no extra dependency) and plain text / Markdown / CSV.
 * Images and scanned PDFs have no text layer and are reported as such.
 */

export const DOCUMENT_TEXT_TYPES = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    txt: 'text/plain',
    md: 'text/markdown',
    csv: 'text/csv',
} as const;
export type DocumentTextKind = keyof typeof DOCUMENT_TEXT_TYPES;

export function documentKindFor(fileName: string): DocumentTextKind | null {
    const extension = fileName.toLowerCase().split('.').pop() || '';
    return (Object.keys(DOCUMENT_TEXT_TYPES) as DocumentTextKind[]).includes(extension as DocumentTextKind)
        ? extension as DocumentTextKind : null;
}

/** Collapse whitespace while keeping paragraph breaks. */
export function normalizeDocumentText(text: string): string {
    return text
        .replace(/\r\n?/g, '\n')
        .replace(/\u0000/g, '')
        .replace(/[ \t\f\v ]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (value: string) => value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
        const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return XML_ENTITIES[entity.toLowerCase()] ?? match;
});

/** Reads one entry of a ZIP archive (stored or deflated) by name. */
export function readZipEntry(buffer: Buffer, name: string): Buffer | null {
    // End of central directory: signature 0x06054b50 within the last 64 KiB.
    const start = Math.max(0, buffer.length - 65557);
    let eocd = -1;
    for (let i = buffer.length - 22; i >= start; i--) {
        if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const entries = buffer.readUInt16LE(eocd + 10);
    let offset = buffer.readUInt32LE(eocd + 16);
    for (let index = 0; index < entries && offset + 46 <= buffer.length; index++) {
        if (buffer.readUInt32LE(offset) !== 0x02014b50) return null;
        const method = buffer.readUInt16LE(offset + 10);
        const compressedSize = buffer.readUInt32LE(offset + 20);
        const nameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const localOffset = buffer.readUInt32LE(offset + 42);
        const entryName = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
        if (entryName === name) {
            if (buffer.readUInt32LE(localOffset) !== 0x04034b50) return null;
            const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
            const data = buffer.subarray(dataStart, dataStart + compressedSize);
            if (method === 0) return Buffer.from(data);
            if (method === 8) return inflateRawSync(data, { maxOutputLength: 50 * 1024 * 1024 });
            return null;
        }
        offset += 46 + nameLength + extraLength + commentLength;
    }
    return null;
}

export function extractDocxText(buffer: Buffer): string {
    const xml = readZipEntry(buffer, 'word/document.xml');
    if (!xml) throw new Error('DOCX_INVALID');
    const body = xml.toString('utf8')
        .replace(/<w:tab\/>/g, '\t')
        .replace(/<w:br\/>|<w:cr\/>/g, '\n')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<\/w:tc>/g, '\t');
    const text = body.replace(/<[^>]+>/g, '');
    return decodeXml(text);
}

async function extractPdfText(buffer: Buffer): Promise<string> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (data: Uint8Array) => Promise<{ text: string }>;
    // The legacy pdf-parse PDF.js build can misread a Buffer from a Vitest
    // worker realm. A plain Uint8Array is accepted by PDF.js and keeps the
    // same bytes while avoiding cross-realm Buffer checks.
    const result = await pdfParse(new Uint8Array(buffer));
    return result.text || '';
}

export async function extractDocumentText(buffer: Buffer, kind: DocumentTextKind): Promise<string> {
    let text: string;
    if (kind === 'pdf') text = await extractPdfText(buffer);
    else if (kind === 'docx') text = extractDocxText(buffer);
    else text = new TextDecoder('utf-8').decode(buffer);
    return normalizeDocumentText(text);
}
