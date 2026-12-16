import { createHash } from 'node:crypto';
import { parseOfxStatement, type OfxStatementError } from '@/lib/finance/ofx-statement';
import { createAdminClient } from '@/lib/supabase/admin';

export const PIX_OFX_MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Stays below the PostgREST response cap, so a longer list is detected. */
const MAX_CREDITS_PER_VIEW = 900;
const MAX_ACCOUNTS = 100;
const RECENT_IMPORTS = 20;
/** Credits are listed around the due-date filter: early and late payments. */
const DAYS_BEFORE_RANGE = 31;
const DAYS_AFTER_RANGE = 31;
const MAX_AMOUNT_CENTS = 50_000_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const PARSE_ERRORS: OfxStatementError[] = [
    'invalid_format', 'currency_unknown', 'unsupported_currency',
    'multiple_statements', 'too_many_transactions', 'no_transactions',
];
const DATABASE_ERRORS = ['PIX_OFX_ACCOUNT_NOT_AVAILABLE', 'PIX_OFX_ACTOR_NOT_AVAILABLE', 'PIX_OFX_FILE_IN_OTHER_ACCOUNT'];

export type PixOfxBlockReason = 'matched' | 'account_inactive' | 'same_fitid' | 'other_account' | 'day_amount_limit';

export type PixBankAccountItem = { id: string; institution: string; accountLabel: string; active: boolean };

export type PixOfxImportItem = {
    id: string;
    accountId: string;
    filename: string;
    statementStartOn: string | null;
    statementEndOn: string | null;
    creditCount: number;
    ignoredCount: number;
    invalidCount: number;
    importedAt: string;
};

export type PixOfxCreditItem = {
    id: string;
    accountId: string;
    amountCents: number;
    postedOn: string;
    transactionType: string;
    references: string;
    hasFitId: boolean;
    matchedChargeId: string | null;
    confirmedAt: string | null;
    blockReason: PixOfxBlockReason | null;
};

export type PixOfxSnapshot = {
    accounts: PixBankAccountItem[];
    imports: PixOfxImportItem[];
    creditsFrom: string;
    creditsTo: string;
    credits: PixOfxCreditItem[];
    /** True when the window holds more credits than the screen lists. */
    creditsTruncated: boolean;
};

export type PixOfxImportResult = { duplicate: boolean; creditCount: number; newCreditCount: number };

export type PixOfxConfirmFailure =
    | PixOfxBlockReason | 'amount_mismatch' | 'charge_not_open' | 'not_found' | 'unavailable';

type DatabaseError = { code?: string; message?: string } | null | undefined;

/** A missing table or function means the 20270102000000 migration is not applied yet. */
function fail(error: DatabaseError, fallback: string): never {
    if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code ?? '')) {
        throw new Error('PIX_OFX_MIGRATION_REQUIRED');
    }
    const known = DATABASE_ERRORS.find((code) => error?.message?.includes(code));
    throw new Error(known ?? fallback);
}

function validDate(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function shiftDate(value: string, days: number): string {
    return new Date(Date.parse(`${value}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function plainText(value: string): string {
    return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

function safeFilename(value: string): string {
    const base = plainText(value.split(/[\\/]/).pop() ?? '');
    return /\.(ofx|qfx)$/i.test(base) ? base.slice(-160).trim() : '';
}

/** Brazilian banks often export Windows-1252 while declaring other charsets. */
function decodeOfx(bytes: Uint8Array): string {
    const header = new TextDecoder('windows-1252').decode(bytes.subarray(0, 512));
    if (!/CHARSET\s*:\s*(?:1252|WINDOWS-1252|ANSI|8859-1|ISO-8859-1)/i.test(header)) {
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
            // Not UTF-8: fall through to Windows-1252.
        }
    }
    return new TextDecoder('windows-1252').decode(bytes);
}

/** Server-only. Callers enforce billing:confirm and pass the session tenant. */
export class PixBankStatementService {
    static async snapshot(organizationId: string, from: string, to: string): Promise<PixOfxSnapshot> {
        if (!validDate(from) || !validDate(to) || from > to) throw new Error('PIX_OFX_INVALID_RANGE');
        const creditsFrom = shiftDate(from, -DAYS_BEFORE_RANGE);
        const creditsTo = shiftDate(to, DAYS_AFTER_RANGE);
        const db = createAdminClient();
        const [accounts, imports, credits] = await Promise.all([
            db.from('pix_bank_accounts').select('id,institution,account_label,is_active')
                .eq('organization_id', organizationId).order('institution').order('account_label').limit(MAX_ACCOUNTS),
            db.from('pix_bank_statement_imports')
                .select('id,bank_account_id,original_filename,statement_start_on,statement_end_on,credit_count,ignored_count,invalid_count,imported_at')
                .eq('organization_id', organizationId)
                .order('imported_at', { ascending: false }).order('id', { ascending: false })
                .limit(RECENT_IMPORTS),
            db.rpc('list_pix_ofx_credits', {
                p_organization_id: organizationId, p_from: creditsFrom, p_to: creditsTo, p_limit: MAX_CREDITS_PER_VIEW + 1,
            }),
        ]);
        for (const result of [accounts, imports, credits]) {
            if (result.error || !Array.isArray(result.data)) fail(result.error, 'PIX_OFX_UNAVAILABLE');
        }

        const creditRows = credits.data as Array<Record<string, unknown>>;
        return {
            accounts: (accounts.data as Array<Record<string, unknown>>).map((row) => ({
                id: String(row.id), institution: String(row.institution),
                accountLabel: String(row.account_label), active: row.is_active === true,
            })),
            imports: (imports.data as Array<Record<string, unknown>>).map((row) => ({
                id: String(row.id), accountId: String(row.bank_account_id), filename: String(row.original_filename),
                statementStartOn: (row.statement_start_on as string | null) ?? null,
                statementEndOn: (row.statement_end_on as string | null) ?? null,
                creditCount: Number(row.credit_count), ignoredCount: Number(row.ignored_count),
                invalidCount: Number(row.invalid_count), importedAt: String(row.imported_at),
            })),
            creditsFrom,
            creditsTo,
            creditsTruncated: creditRows.length > MAX_CREDITS_PER_VIEW,
            credits: creditRows.slice(0, MAX_CREDITS_PER_VIEW).map((row) => ({
                id: String(row.credit_id), accountId: String(row.account_id), amountCents: Number(row.amount_cents),
                postedOn: String(row.posted_on), transactionType: String(row.transaction_type),
                references: String(row.bank_reference ?? ''), hasFitId: row.has_fitid === true,
                matchedChargeId: (row.matched_charge_id as string | null) ?? null,
                confirmedAt: (row.confirmed_at as string | null) ?? null,
                blockReason: (row.block_reason as PixOfxBlockReason | null) ?? null,
            })),
        };
    }

    static async createAccount(
        organizationId: string, userId: string, input: { institution: unknown; accountLabel: unknown },
    ): Promise<void> {
        const institution = typeof input.institution === 'string' ? plainText(input.institution) : '';
        const accountLabel = typeof input.accountLabel === 'string' ? plainText(input.accountLabel) : '';
        if (!institution || institution.length > 80 || !accountLabel || accountLabel.length > 80) {
            throw new Error('PIX_OFX_INVALID_ACCOUNT');
        }
        const db = createAdminClient();
        const { error } = await db.from('pix_bank_accounts').insert({
            organization_id: organizationId, institution, account_label: accountLabel,
            created_by: userId, updated_by: userId,
        });
        if (error?.code === '23505') throw new Error('PIX_OFX_DUPLICATE_ACCOUNT');
        if (error) fail(error, 'PIX_OFX_ACCOUNT_SAVE_FAILED');
    }

    static async setAccountActive(organizationId: string, userId: string, accountId: unknown, active: unknown): Promise<boolean> {
        if (typeof accountId !== 'string' || !UUID.test(accountId) || typeof active !== 'boolean') return false;
        const db = createAdminClient();
        const { data, error } = await db.from('pix_bank_accounts')
            .update({ is_active: active, updated_by: userId, updated_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('id', accountId).select('id').maybeSingle();
        if (error) fail(error, 'PIX_OFX_ACCOUNT_SAVE_FAILED');
        return typeof data?.id === 'string';
    }

    /**
     * Parses the file on the server and stores metadata and positive credits in
     * one database transaction. The file bytes and the debits are not stored.
     */
    static async importStatement(
        organizationId: string, userId: string, accountId: string, filenameInput: string, bytes: Uint8Array,
    ): Promise<PixOfxImportResult> {
        if (!UUID.test(accountId)) throw new Error('PIX_OFX_ACCOUNT_NOT_AVAILABLE');
        const filename = safeFilename(filenameInput);
        if (!filename) throw new Error('PIX_OFX_INVALID_FILENAME');
        if (!bytes.byteLength || bytes.byteLength > PIX_OFX_MAX_FILE_BYTES) throw new Error('PIX_OFX_INVALID_SIZE');

        let parsed: ReturnType<typeof parseOfxStatement>;
        try {
            parsed = parseOfxStatement(decodeOfx(bytes));
        } catch (error) {
            const code = PARSE_ERRORS.find((value) => error instanceof Error && error.message === value);
            throw new Error(code ? `PIX_OFX_${code.toUpperCase()}` : 'PIX_OFX_INVALID_FORMAT');
        }

        const credits = parsed.credits.filter((credit) => credit.amountCents <= MAX_AMOUNT_CENTS);
        const db = createAdminClient();
        const { data, error } = await db.rpc('import_pix_bank_statement', {
            p_organization_id: organizationId,
            p_bank_account_id: accountId,
            p_imported_by: userId,
            p_filename: filename,
            p_sha256: createHash('sha256').update(bytes).digest('hex'),
            p_file_size: bytes.byteLength,
            p_statement_start_on: parsed.statementStartOn,
            p_statement_end_on: parsed.statementEndOn,
            p_ignored_count: parsed.ignoredTransactions,
            p_invalid_count: parsed.invalidTransactions + parsed.credits.length - credits.length,
            p_credits: credits.map((credit) => ({
                amountCents: credit.amountCents,
                postedOn: credit.postedOn,
                transactionType: plainText(credit.transactionType).slice(0, 40) || 'CREDIT',
                reference: plainText(credit.references).slice(0, 500),
                fitId: credit.missingFitId ? null : plainText(credit.id).slice(0, 255) || null,
            })),
        });
        if (error || !data) fail(error, 'PIX_OFX_IMPORT_SAVE_FAILED');
        const result = data as { duplicate?: unknown; creditCount?: unknown; newCreditCount?: unknown };
        return {
            duplicate: result.duplicate === true,
            creditCount: Number(result.creditCount),
            newCreditCount: Number(result.newCreditCount),
        };
    }

    /** One database transaction links the credit and settles the charge. */
    static async confirmCredit(
        organizationId: string, userId: string, creditId: unknown, chargeId: unknown,
    ): Promise<{ ok: true } | { ok: false; reason: PixOfxConfirmFailure }> {
        if (typeof creditId !== 'string' || !UUID.test(creditId) || typeof chargeId !== 'string' || !UUID.test(chargeId)) {
            return { ok: false, reason: 'not_found' };
        }
        const db = createAdminClient();
        const { data, error } = await db.rpc('confirm_monthly_billing_pix_charge_from_ofx', {
            p_organization_id: organizationId, p_charge_id: chargeId,
            p_credit_id: creditId, p_confirmed_by: userId,
        });
        if (!error && data === true) return { ok: true };
        const message = error?.message ?? '';
        const blocked = /PIX_OFX_CREDIT_BLOCKED:(matched|account_inactive|same_fitid|other_account|day_amount_limit)/.exec(message);
        if (blocked) return { ok: false, reason: blocked[1] as PixOfxBlockReason };
        if (message.includes('PIX_OFX_AMOUNT_MISMATCH')) return { ok: false, reason: 'amount_mismatch' };
        if (message.includes('MONTHLY_BILLING_PIX_NOT_OPEN')) return { ok: false, reason: 'charge_not_open' };
        if (message.includes('PIX_OFX_CREDIT_NOT_FOUND')) return { ok: false, reason: 'not_found' };
        return { ok: false, reason: 'unavailable' };
    }
}
