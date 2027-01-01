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

/** Warnings a person may dismiss after checking the bank. */
export const PIX_OFX_REVIEW_REASONS = ['possible_shifted_duplicate', 'possible_manual_payment', 'same_fitid', 'before_charge'] as const;
export type PixOfxReviewReason = (typeof PIX_OFX_REVIEW_REASONS)[number];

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
    reusedFitIdCount: number;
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
    /** 'package_sale': the credit paid a prepaid session package, not a charge. */
    matchKind: 'ofx_confirmation' | 'manual_link' | 'package_sale' | null;
    confirmedAt: string | null;
    blockReason: PixOfxBlockReason | null;
    reviewReasons: PixOfxReviewReason[];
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

export type PixOfxImportResult = {
    duplicate: boolean;
    creditCount: number;
    newCreditCount: number;
    reusedFitIdCount: number;
    /** Period the file says it covers; null when it does not say. */
    statementStartOn: string | null;
    statementEndOn: string | null;
};

export type PixOfxConfirmFailure =
    | PixOfxBlockReason | 'review_required' | 'before_charge' | 'amount_mismatch' | 'not_partial' | 'charge_not_open'
    | 'sale_not_open' | 'not_found' | 'unavailable';

export type PixOfxUnlinkFailure = 'invalid' | 'final_first' | 'not_allowed' | 'not_linked' | 'not_found' | 'unavailable';
const UNLINK_ERRORS: Array<[string, PixOfxUnlinkFailure]> = [
    ['PIX_OFX_UNLINK_INVALID', 'invalid'], ['PIX_OFX_UNLINK_FINAL_FIRST', 'final_first'],
    ['PIX_OFX_UNLINK_NOT_ALLOWED', 'not_allowed'], ['PIX_OFX_UNLINK_NOT_LINKED', 'not_linked'], ['PIX_OFX_CREDIT_NOT_FOUND', 'not_found'],
];

export type PixOfxMatchResult = { ok: true } | { ok: false; reason: PixOfxConfirmFailure };

const CONFIRM_ERRORS: Array<[string, PixOfxConfirmFailure]> = [
    ['PIX_OFX_REVIEW_REQUIRED', 'review_required'],
    ['PIX_OFX_CREDIT_BEFORE_CHARGE', 'before_charge'],
    ['PIX_OFX_AMOUNT_MISMATCH', 'amount_mismatch'],
    ['PIX_OFX_NOT_PARTIAL', 'not_partial'],
    ['MONTHLY_BILLING_PIX_NOT_OPEN', 'charge_not_open'],
    ['PACKAGE_SALE_NOT_OPEN', 'sale_not_open'],
    ['PIX_OFX_CREDIT_NOT_FOUND', 'not_found'],
];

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
                .select('id,bank_account_id,original_filename,statement_start_on,statement_end_on,credit_count,ignored_count,invalid_count,reused_fitid_count,imported_at')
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
                invalidCount: Number(row.invalid_count), reusedFitIdCount: Number(row.reused_fitid_count),
                importedAt: String(row.imported_at),
            })),
            creditsFrom,
            creditsTo,
            creditsTruncated: creditRows.length > MAX_CREDITS_PER_VIEW,
            credits: creditRows.slice(0, MAX_CREDITS_PER_VIEW).map((row) => ({
                id: String(row.credit_id), accountId: String(row.account_id), amountCents: Number(row.amount_cents),
                postedOn: String(row.posted_on), transactionType: String(row.transaction_type),
                references: String(row.bank_reference ?? ''), hasFitId: row.has_fitid === true,
                matchedChargeId: (row.matched_charge_id as string | null) ?? null,
                matchKind: (row.match_kind as PixOfxCreditItem['matchKind']) ?? null,
                confirmedAt: (row.confirmed_at as string | null) ?? null,
                blockReason: (row.block_reason as PixOfxBlockReason | null) ?? null,
                reviewReasons: (row.review_reasons as PixOfxReviewReason[] | null) ?? [],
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
            p_reused_fitid_count: Math.min(parsed.reusedFitIdCredits, credits.length),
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
            reusedFitIdCount: parsed.reusedFitIdCredits,
            statementStartOn: parsed.statementStartOn,
            statementEndOn: parsed.statementEndOn,
        };
    }

    /** One database transaction links the credit and settles the open charge. */
    static confirmCredit(
        organizationId: string, userId: string, creditId: unknown, chargeId: unknown, acknowledged: unknown = [],
    ): Promise<PixOfxMatchResult> {
        return PixBankStatementService.match('confirm_monthly_billing_pix_charge_from_ofx', 'p_confirmed_by',
            organizationId, userId, creditId, chargeId, acknowledged);
    }

    /** The credit pays a prepaid package; the credit of the patient is created in the same transaction. */
    static confirmPackageSale(
        organizationId: string, userId: string, creditId: unknown, saleId: unknown, acknowledged: unknown = [],
    ): Promise<PixOfxMatchResult> {
        return PixBankStatementService.match('confirm_patient_package_sale_from_ofx', 'p_confirmed_by',
            organizationId, userId, creditId, saleId, acknowledged, 'p_sale_id');
    }

    /**
     * A credit smaller than the balance of an open charge is kept as a partial
     * payment and settles nothing. A credit equal to the remaining balance
     * settles the charge, so the last payment uses the same call.
     */
    static async recordPartialOrRemainder(
        organizationId: string, userId: string, creditId: unknown, chargeId: unknown, acknowledged: unknown = [],
    ): Promise<PixOfxMatchResult> {
        const partial = await PixBankStatementService.match('record_partial_pix_from_ofx', 'p_confirmed_by',
            organizationId, userId, creditId, chargeId, acknowledged);
        if (partial.ok || partial.reason !== 'not_partial') return partial;
        return PixBankStatementService.confirmCredit(organizationId, userId, creditId, chargeId, acknowledged);
    }

    /** Undoes a match made by mistake; the database refuses when something already depends on it. */
    static async unlink(organizationId: string, userId: string, creditId: unknown, reason: unknown):
        Promise<{ ok: true } | { ok: false; reason: PixOfxUnlinkFailure }> {
        if (typeof creditId !== 'string' || !UUID.test(creditId)) return { ok: false, reason: 'not_found' };
        const text = typeof reason === 'string' ? plainText(reason) : '';
        if (text.length < 3 || text.length > 200) return { ok: false, reason: 'invalid' };
        const { data, error } = await createAdminClient().rpc('unlink_pix_ofx_credit', {
            p_organization_id: organizationId, p_credit_id: creditId, p_actor: userId, p_reason: text,
        });
        if (!error && data === true) return { ok: true };
        return { ok: false, reason: UNLINK_ERRORS.find(([code]) => error?.message?.includes(code))?.[1] ?? 'unavailable' };
    }

    private static async match(
        procedure: string, actorParameter: string, organizationId: string, userId: string,
        creditId: unknown, chargeId: unknown, acknowledged: unknown, subjectParameter = 'p_charge_id',
    ): Promise<PixOfxMatchResult> {
        if (typeof creditId !== 'string' || !UUID.test(creditId) || typeof chargeId !== 'string' || !UUID.test(chargeId)) {
            return { ok: false, reason: 'not_found' };
        }
        const dismissed = PIX_OFX_REVIEW_REASONS.filter((reason) => Array.isArray(acknowledged) && acknowledged.includes(reason));
        const db = createAdminClient();
        const { data, error } = await db.rpc(procedure, {
            p_organization_id: organizationId, [subjectParameter]: chargeId, p_credit_id: creditId,
            [actorParameter]: userId, p_acknowledged_reasons: dismissed,
        });
        if (!error && data === true) return { ok: true };
        const message = error?.message ?? '';
        const blocked = /PIX_OFX_CREDIT_BLOCKED:(matched|account_inactive|same_fitid|other_account|day_amount_limit)/.exec(message);
        if (blocked) return { ok: false, reason: blocked[1] as PixOfxBlockReason };
        return { ok: false, reason: CONFIRM_ERRORS.find(([code]) => message.includes(code))?.[1] ?? 'unavailable' };
    }
}
