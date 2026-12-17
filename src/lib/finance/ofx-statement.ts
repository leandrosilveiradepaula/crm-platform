export type OfxCredit = {
    id: string;
    amountCents: number;
    postedOn: string;
    transactionType: string;
    references: string;
    /** Set when the bank sent no usable FITID; `id` is then positional. */
    missingFitId?: true;
};

export type OfxStatement = {
    credits: OfxCredit[];
    ignoredTransactions: number;
    invalidTransactions: number;
    /** Credits whose FITID was repeated in the file with other data. */
    reusedFitIdCredits: number;
    statementStartOn: string | null;
    statementEndOn: string | null;
};

export type OfxStatementError =
    | 'invalid_format'
    | 'currency_unknown'
    | 'unsupported_currency'
    | 'multiple_statements'
    | 'too_many_transactions'
    | 'no_transactions';

const MAX_TRANSACTIONS = 500;
const XML_TAG = '[A-Z][A-Z0-9_]*';

function field(block: string, name: string): string {
    const pattern = new RegExp(
        '<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)(?:<\\/' + name + '\\s*>|(?=<' + XML_TAG + '(?:\\s|>)|$))',
        'i',
    );
    return (pattern.exec(block)?.[1] ?? '').trim();
}

function amountInCents(value: string): number | null {
    const match = /^([+-]?)(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim().replaceAll(' ', ''));
    if (!match) return null;
    const whole = Number(match[2]);
    const fraction = Number((match[3] ?? '').padEnd(2, '0'));
    const absolute = whole * 100 + fraction;
    if (!Number.isSafeInteger(absolute)) return null;
    return match[1] === '-' ? -absolute : absolute;
}

function postedDate(value: string): string | null {
    const match = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
    if (!match) return null;
    const date = match[1] + '-' + match[2] + '-' + match[3];
    const parsed = new Date(date + 'T00:00:00.000Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function xmlText(value: string): string {
    return value
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&apos;', "'");
}

export function parseOfxStatement(contents: string): OfxStatement {
    if (!/<OFX(?:\s|>)/i.test(contents)) throw new Error('invalid_format' satisfies OfxStatementError);
    if ([...contents.matchAll(/<(?:CC)?STMTRS\b/gi)].length > 1) throw new Error('multiple_statements' satisfies OfxStatementError);
    const currencyCodes = [...contents.matchAll(/<CURDEF\b[^>]*>([\s\S]*?)(?:<\/CURDEF\s*>|(?=<[A-Z][A-Z0-9_]*(?:\s|>)|$))/gi)]
        .map((entry) => (entry[1] ?? '').trim().toUpperCase())
        .filter(Boolean);
    if (!currencyCodes.length) throw new Error('currency_unknown' satisfies OfxStatementError);
    if (currencyCodes.some((currency) => currency !== 'BRL')) {
        throw new Error('unsupported_currency' satisfies OfxStatementError);
    }
    const blocks = [...contents.matchAll(/<STMTTRN\b[^>]*>([\s\S]*?)(?:<\/STMTTRN\s*>|(?=<STMTTRN\b)|(?=<\/BANKTRANLIST\b)|(?=<\/OFX\b)|$)/gi)];
    if (!blocks.length) throw new Error('no_transactions' satisfies OfxStatementError);
    if (blocks.length > MAX_TRANSACTIONS) throw new Error('too_many_transactions' satisfies OfxStatementError);

    const readable: Array<Omit<OfxCredit, 'id' | 'missingFitId'> & { fitId: string; index: number }> = [];
    let ignoredTransactions = 0;
    let invalidTransactions = 0;

    blocks.forEach((entry, index) => {
        const block = entry[1] ?? '';
        const cents = amountInCents(field(block, 'TRNAMT'));
        const transactionType = field(block, 'TRNTYPE').toUpperCase();
        if (cents === null) {
            invalidTransactions += 1;
            return;
        }
        if (cents <= 0 || ['DEBIT', 'CHECK', 'PAYMENT', 'FEE', 'DIRECTDEBIT', 'WITHDRAWAL', 'ATM', 'POS'].includes(transactionType)) {
            ignoredTransactions += 1;
            return;
        }

        const date = postedDate(field(block, 'DTPOSTED'));
        if (!date) {
            invalidTransactions += 1;
            return;
        }

        const fitId = xmlText(field(block, 'FITID'));
        const references = ['NAME', 'MEMO', 'REFNUM', 'CHECKNUM', 'FITID']
            .map((name) => xmlText(field(block, name)))
            .filter(Boolean)
            .join(' ')
            .replace(/\s+/g, ' ')
            .slice(0, 500);
        readable.push({ fitId, index, amountCents: cents, postedOn: date, transactionType, references });
    });

    // Some banks repeat one FITID for different entries. Such a FITID does not
    // identify anything: its entries are read as if the bank had sent none.
    const signature = (item: (typeof readable)[number]) =>
        JSON.stringify([item.postedOn, item.amountCents, item.references]);
    const signatures = new Map<string, Set<string>>();
    for (const item of readable) {
        if (!item.fitId) continue;
        signatures.set(item.fitId, (signatures.get(item.fitId) ?? new Set<string>()).add(signature(item)));
    }

    const credits: OfxCredit[] = [];
    const seen = new Set<string>();
    let reusedFitIdCredits = 0;
    for (const { fitId, index, ...item } of readable) {
        const reused = (signatures.get(fitId)?.size ?? 0) > 1;
        const positional = !fitId || reused;
        // An exact repetition of the same entry is still read only once.
        const key = !fitId ? 'position:' + index
            : reused ? fitId + signature({ fitId, index, ...item }) : fitId;
        if (seen.has(key)) {
            ignoredTransactions += 1;
            continue;
        }
        seen.add(key);
        if (reused) reusedFitIdCredits += 1;
        const id = positional ? 'ofx-' + item.postedOn + '-' + item.amountCents + '-' + index : fitId;
        credits.push({ id, ...item, ...(positional ? { missingFitId: true as const } : {}) });
    }

    const startOn = postedDate(field(contents, 'DTSTART'));
    const endOn = postedDate(field(contents, 'DTEND'));
    // An inverted period is bank noise: keep the credits, drop the period.
    const validPeriod = !startOn || !endOn || startOn <= endOn;
    return {
        credits, ignoredTransactions, invalidTransactions, reusedFitIdCredits,
        statementStartOn: validPeriod ? startOn : null,
        statementEndOn: validPeriod ? endOn : null,
    };
}
