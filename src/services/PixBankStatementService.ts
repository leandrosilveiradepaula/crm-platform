import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseOfxStatement } from '@/lib/finance/ofx-statement';

const BUCKET = 'pix-bank-statements';
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CREDITS_PER_VIEW = 2500;
const MAX_IMPORTS_PER_VIEW = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type AccountRow = {
    id: string;
    institution: string;
    account_label: string;
    is_active: boolean;
    created_at: string;
};

type ImportRow = {
    id: string;
    bank_account_id: string;
    original_filename: string;
    storage_path: string;
    file_size: number;
    statement_start_on: string | null;
    statement_end_on: string | null;
    transaction_count: number;
    credit_count: number;
    ignored_count: number;
    invalid_count: number;
    imported_at: string;
    file_purged_at: string | null;
};

type TransactionRow = {
    id: string;
    statement_import_id: string;
    amount_cents: number;
    posted_on: string;
    transaction_type: string;
    bank_reference: string;
    matched_charge_id: string | null;
    confirmed_at: string | null;
};

export type PixBankAccountItem = {
    id: string;
    institution: string;
    accountLabel: string;
    active: boolean;
};

export type PixOfxTransactionItem = {
    id: string;
    amountCents: number;
    postedOn: string;
    transactionType: string;
    references: string;
    matchedChargeId: string | null;
    confirmedAt: string | null;
};

export type PixOfxImportItem = {
    id: string;
    accountId: string;
    accountName: string;
    filename: string;
    fileSize: number;
    statementStartOn: string | null;
    statementEndOn: string | null;
    transactionCount: number;
    creditCount: number;
    ignoredCount: number;
    invalidCount: number;
    importedAt: string;
    transactions: PixOfxTransactionItem[];
};

export type PixOfxSnapshot = {
    accounts: PixBankAccountItem[];
    imports: PixOfxImportItem[];
};

function sha256(value: Uint8Array | string): string {
    return createHash('sha256').update(value).digest('hex');
}

function decodeOfx(bytes: Uint8Array): string {
    const header = Buffer.from(bytes.subarray(0, 512)).toString('latin1');
    if (/CHARSET\s*:\s*(?:1252|WINDOWS-1252|ANSI|8859-1|ISO-8859-1)/i.test(header)) {
        return new TextDecoder('windows-1252').decode(bytes);
    }
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
}

function safeFilename(value: string): string {
    const base = value.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, '').trim() ?? '';
    const clean = base.slice(-160);
    return /\.(ofx|qfx)$/i.test(clean) ? clean : '';
}

function validDate(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function accountName(account: AccountRow): string {
    return `${account.institution} · ${account.account_label}`;
}

function transactionKey(input: { id: string; postedOn: string; amountCents: number; type: string; references: string }): string {
    return sha256([input.id, input.postedOn, input.amountCents, input.type, input.references].join('\u001f'));
}

function missingMigration(error: { code?: string; message?: string } | null | undefined): boolean {
    return error?.code === '42P01' || error?.code === 'PGRST205' || /pix_bank_(accounts|statement)/i.test(error?.message ?? '');
}

function throwDatabase(error: { code?: string; message?: string } | null | undefined, fallback: string): never {
    if (missingMigration(error)) throw new Error('PIX_OFX_MIGRATION_REQUIRED');
    throw new Error(fallback);
}

export class PixBankStatementService {
    static async accounts(organizationId: string): Promise<PixBankAccountItem[]> {
        const db = createAdminClient();
        const { data, error } = await db.from('pix_bank_accounts')
            .select('id,institution,account_label,is_active,created_at').eq('organization_id', organizationId)
            .order('institution').order('account_label').limit(100);
        if (error || !Array.isArray(data)) throwDatabase(error, 'PIX_OFX_ACCOUNTS_UNAVAILABLE');
        return (data as AccountRow[]).map((row) => ({
            id: row.id, institution: row.institution, accountLabel: row.account_label, active: row.is_active,
        }));
    }

    static async snapshot(organizationId: string, from: string, to: string): Promise<PixOfxSnapshot> {
        if (!validDate(from) || !validDate(to) || from > to) throw new Error('PIX_OFX_INVALID_RANGE');
        const db = createAdminClient();
        const [accountResult, importResult] = await Promise.all([
            db.from('pix_bank_accounts').select('id,institution,account_label,is_active,created_at')
                .eq('organization_id', organizationId).order('institution').order('account_label').limit(100),
            db.from('pix_bank_statement_imports')
                .select('id,bank_account_id,original_filename,storage_path,file_size,statement_start_on,statement_end_on,transaction_count,credit_count,ignored_count,invalid_count,imported_at,file_purged_at')
                .or(`and(statement_start_on.lte.${to},statement_end_on.gte.${from}),and(statement_start_on.is.null,statement_end_on.is.null),and(statement_start_on.is.null,statement_end_on.gte.${from}),and(statement_start_on.lte.${to},statement_end_on.is.null)`)
                .eq('organization_id', organizationId).order('imported_at', { ascending: false }).order('id', { ascending: false }).limit(MAX_IMPORTS_PER_VIEW + 1),
        ]);
        if (accountResult.error || !Array.isArray(accountResult.data)) throwDatabase(accountResult.error, 'PIX_OFX_ACCOUNTS_UNAVAILABLE');
        if (importResult.error || !Array.isArray(importResult.data)) throwDatabase(importResult.error, 'PIX_OFX_IMPORTS_UNAVAILABLE');

        const accounts = accountResult.data as AccountRow[];
        const imports = importResult.data as ImportRow[];
        if (imports.length > MAX_IMPORTS_PER_VIEW) throw new Error('PIX_OFX_TOO_MANY_IMPORTS');
        if (!imports.length) return {
            accounts: accounts.map((row) => ({ id: row.id, institution: row.institution, accountLabel: row.account_label, active: row.is_active })),
            imports: [],
        };

        const accountMap = new Map(accounts.map((account) => [account.id, account]));
        const importIds = imports.map((item) => item.id);
        const { data: txData, error: txError } = await db.from('pix_bank_statement_transactions')
            .select('id,statement_import_id,amount_cents,posted_on,transaction_type,bank_reference,matched_charge_id,confirmed_at')
            .eq('organization_id', organizationId).in('statement_import_id', importIds)
            .gte('posted_on', from).lte('posted_on', to)
            .order('posted_on', { ascending: false }).order('id', { ascending: false }).limit(MAX_CREDITS_PER_VIEW + 1);
        if (txError || !Array.isArray(txData)) throwDatabase(txError, 'PIX_OFX_TRANSACTIONS_UNAVAILABLE');
        if (txData.length > MAX_CREDITS_PER_VIEW) throw new Error('PIX_OFX_TOO_MANY_TRANSACTIONS');

        const transactionMap = new Map<string, PixOfxTransactionItem[]>();
        for (const row of txData as TransactionRow[]) {
            const rows = transactionMap.get(row.statement_import_id) ?? [];
            rows.push({
                id: row.id, amountCents: Number(row.amount_cents), postedOn: row.posted_on,
                transactionType: row.transaction_type, references: row.bank_reference,
                matchedChargeId: row.matched_charge_id, confirmedAt: row.confirmed_at,
            });
            transactionMap.set(row.statement_import_id, rows);
        }

        return {
            accounts: accounts.map((row) => ({ id: row.id, institution: row.institution, accountLabel: row.account_label, active: row.is_active })),
            imports: imports.map((row) => ({
                id: row.id, accountId: row.bank_account_id,
                accountName: accountMap.has(row.bank_account_id) ? accountName(accountMap.get(row.bank_account_id)!) : 'Conta inativa',
                filename: row.original_filename, fileSize: Number(row.file_size),
                statementStartOn: row.statement_start_on, statementEndOn: row.statement_end_on,
                transactionCount: row.transaction_count, creditCount: row.credit_count,
                ignoredCount: row.ignored_count, invalidCount: row.invalid_count, importedAt: row.imported_at,
                transactions: transactionMap.get(row.id) ?? [],
            })),
        };
    }

    static async createAccount(organizationId: string, userId: string, input: { institution: unknown; accountLabel: unknown }): Promise<void> {
        const institution = typeof input.institution === 'string' ? input.institution.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
        const accountLabel = typeof input.accountLabel === 'string' ? input.accountLabel.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
        if (institution.length < 1 || institution.length > 80 || accountLabel.length < 1 || accountLabel.length > 80) {
            throw new Error('PIX_OFX_INVALID_ACCOUNT');
        }
        const db = createAdminClient();
        const { error } = await db.from('pix_bank_accounts').insert({
            organization_id: organizationId, institution, account_label: accountLabel,
            created_by: userId, updated_by: userId,
        });
        if (error?.code === '23505') throw new Error('PIX_OFX_DUPLICATE_ACCOUNT');
        if (error) throwDatabase(error, 'PIX_OFX_ACCOUNT_SAVE_FAILED');
    }

    static async setAccountActive(organizationId: string, userId: string, accountId: string, active: boolean): Promise<boolean> {
        if (!UUID.test(accountId) || typeof active !== 'boolean') return false;
        const db = createAdminClient();
        const { data, error } = await db.from('pix_bank_accounts')
            .update({ is_active: active, updated_by: userId, updated_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('id', accountId).select('id').maybeSingle();
        if (error) throwDatabase(error, 'PIX_OFX_ACCOUNT_UPDATE_FAILED');
        return typeof data?.id === 'string';
    }

    static async importStatement(organizationId: string, userId: string, accountId: string, filenameInput: string, bytes: Uint8Array): Promise<{ duplicate: boolean; importId: string; creditCount: number }> {
        if (!UUID.test(accountId) || !bytes.byteLength || bytes.byteLength > MAX_FILE_BYTES) throw new Error('PIX_OFX_INVALID_FILE');
        const filename = safeFilename(filenameInput);
        if (!filename) throw new Error('PIX_OFX_INVALID_FILENAME');
        let parsed: ReturnType<typeof parseOfxStatement>;
        try {
            parsed = parseOfxStatement(decodeOfx(bytes));
        } catch (error) {
            const code = error instanceof Error ? error.message : '';
            if (['invalid_format', 'currency_unknown', 'unsupported_currency', 'multiple_statements', 'too_many_transactions', 'no_transactions'].includes(code)) {
                throw new Error(`PIX_OFX_${code.toUpperCase()}`);
            }
            throw new Error('PIX_OFX_INVALID_FILE');
        }
        const db = createAdminClient();
        const { data: account, error: accountError } = await db.from('pix_bank_accounts')
            .select('id').eq('organization_id', organizationId).eq('id', accountId).eq('is_active', true).maybeSingle();
        if (accountError || !account) throwDatabase(accountError, 'PIX_OFX_ACCOUNT_NOT_AVAILABLE');

        const digest = sha256(bytes);
        const { data: existing, error: existingError } = await db.from('pix_bank_statement_imports')
            .select('id,credit_count').eq('organization_id', organizationId).eq('bank_account_id', accountId).eq('sha256', digest).maybeSingle();
        if (existingError) throwDatabase(existingError, 'PIX_OFX_IMPORT_CHECK_FAILED');
        if (existing?.id) return { duplicate: true, importId: existing.id, creditCount: Number(existing.credit_count) };

        const fileId = randomUUID();
        const storagePath = `${organizationId}/${fileId}.ofx`;
        const uploaded = await db.storage.from(BUCKET).upload(storagePath, bytes, {
            contentType: 'application/octet-stream', upsert: false,
        });
        if (uploaded.error) throw new Error('PIX_OFX_PRIVATE_FILE_STORE_FAILED');

        const credits = parsed.credits.map((credit) => ({
            organization_id: organizationId, bank_account_id: accountId, statement_import_id: fileId,
            transaction_key: transactionKey({ id: credit.id, postedOn: credit.postedOn, amountCents: credit.amountCents, type: credit.transactionType, references: credit.references }),
            ofx_transaction_id: credit.id.slice(0, 200), amount_cents: credit.amountCents,
            posted_on: credit.postedOn, transaction_type: (credit.transactionType || 'CREDIT').slice(0, 40),
            bank_reference: credit.references.slice(0, 500),
        }));

        const { error: importError } = await db.from('pix_bank_statement_imports').insert({
            id: fileId, organization_id: organizationId, bank_account_id: accountId,
            original_filename: filename, storage_path: storagePath, sha256: digest, file_size: bytes.byteLength,
            currency: 'BRL', statement_start_on: parsed.statementStartOn, statement_end_on: parsed.statementEndOn,
            transaction_count: parsed.credits.length + parsed.ignoredTransactions + parsed.invalidTransactions,
            credit_count: parsed.credits.length, ignored_count: parsed.ignoredTransactions,
            invalid_count: parsed.invalidTransactions, imported_by: userId,
        });
        if (importError) {
            await db.storage.from(BUCKET).remove([storagePath]);
            if (importError.code === '23505') {
                const { data: duplicate } = await db.from('pix_bank_statement_imports')
                    .select('id,credit_count').eq('organization_id', organizationId).eq('bank_account_id', accountId).eq('sha256', digest).maybeSingle();
                if (duplicate?.id) return { duplicate: true, importId: duplicate.id, creditCount: Number(duplicate.credit_count) };
            }
            throwDatabase(importError, 'PIX_OFX_IMPORT_SAVE_FAILED');
        }
        if (credits.length) {
            const { error: transactionError } = await db.from('pix_bank_statement_transactions').insert(credits);
            if (transactionError) {
                await db.storage.from(BUCKET).remove([storagePath]);
                await db.from('pix_bank_statement_imports').delete().eq('organization_id', organizationId).eq('id', fileId);
                throwDatabase(transactionError, 'PIX_OFX_TRANSACTIONS_SAVE_FAILED');
            }
        }
        return { duplicate: false, importId: fileId, creditCount: credits.length };
    }

    static async fileUrl(organizationId: string, importId: string): Promise<string | null> {
        if (!UUID.test(importId)) return null;
        const db = createAdminClient();
        const { data, error } = await db.from('pix_bank_statement_imports').select('storage_path,file_purged_at')
            .eq('organization_id', organizationId).eq('id', importId).maybeSingle();
        if (error || !data || data.file_purged_at || data.storage_path !== `${organizationId}/${importId}.ofx`) return null;
        const { data: signed, error: signError } = await db.storage.from(BUCKET).createSignedUrl(data.storage_path, 120);
        return signError || !signed?.signedUrl ? null : signed.signedUrl;
    }

    /** Purges only the original OFX object after five years; parsed ledger rows remain. */
    static async purgeExpiredOriginalFiles(now = new Date()): Promise<{ purged: number; failed: number }> {
        const db = createAdminClient();
        const cutoff = new Date(now);
        cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 5);
        const { data, error } = await db.from('pix_bank_statement_imports')
            .select('id,organization_id,storage_path')
            .is('file_purged_at', null).lt('imported_at', cutoff.toISOString())
            .order('imported_at').limit(100);
        if (error || !Array.isArray(data)) throwDatabase(error, 'PIX_OFX_RETENTION_QUERY_FAILED');
        let purged = 0;
        let failed = 0;
        for (const row of data as Array<{ id: string; organization_id: string; storage_path: string }>) {
            if (row.storage_path !== `${row.organization_id}/${row.id}.ofx`) { failed++; continue; }
            const { error: removeError } = await db.storage.from(BUCKET).remove([row.storage_path]);
            if (removeError) { failed++; continue; }
            const { error: updateError } = await db.from('pix_bank_statement_imports').update({ file_purged_at: now.toISOString() })
                .eq('id', row.id).eq('organization_id', row.organization_id).is('file_purged_at', null);
            if (updateError) failed++; else purged++;
        }
        return { purged, failed };
    }

    static async confirmTransaction(organizationId: string, userId: string, transactionId: string, chargeId: string): Promise<boolean> {
        if (!UUID.test(transactionId) || !UUID.test(chargeId)) return false;
        const db = createAdminClient();
        const { data, error } = await db.rpc('confirm_monthly_billing_pix_charge_from_ofx', {
            p_organization_id: organizationId, p_charge_id: chargeId,
            p_transaction_id: transactionId, p_confirmed_by: userId,
        });
        return !error && data === true;
    }
}
