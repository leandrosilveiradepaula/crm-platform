/**
 * What patients owe today, for the delinquency panel and the patient statement. It only reads: charges
 * and consultations come from the same preview Cobranças uses. The caller enforces billing:view.
 */
import { resolveOrganizationBrand } from '@/config/brand';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '@/config/scheduling';
import { overdueOf, patientBalance, type Overdue, type PatientBalance } from '@/lib/finance/receivables';
import { shiftDay, type StatementPeriod } from '@/lib/finance/reminders';
import { createAdminClient } from '@/lib/supabase/admin';
import { FinancialGuardianService } from './FinancialGuardianService';
import { MonthlyBillingPreviewService, type MonthlyBillingPreview } from './MonthlyBillingPreviewService';
import { PaymentLedgerService, type LedgerRow } from './PaymentLedgerService';
import { PixProofService } from './PixProofService';

const CHUNK = 200;
const PERIOD_LIMIT = 2000;
/** A statement credit older than this and still unmatched is most likely not a patient's payment. */
const UNCONFIRMED_DAYS = 15;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STATEMENT_MONTHS = [3, 6, 12] as const;
export type StatementMonths = typeof STATEMENT_MONTHS[number];

export type ReminderRecord = { chargeId: string; kind: 'before' | 'after'; status: 'sending' | 'sent' | 'skipped' | 'failed'; detail: string | null; attemptedAt: string };
export type DelinquencyRow = Overdue & {
    patientId: string; patientName: string; guardianName: string | null; planName: string | null;
    inReview: boolean; unpricedSessions: number; creditCents: number;
    /** A WhatsApp proof waits for the statement. */
    proofReceived: boolean;
    /** The statement has an unconfirmed credit with the value of one of these charges. */
    creditToConfirm: boolean;
    lastReminder: ReminderRecord | null;
};
export type Delinquency = {
    rows: DelinquencyRow[]; today: string; timeZone: string; startsOn: string | null; complete: boolean;
    /** Last day every active account has a statement for; null when some account has none. */
    statementThrough: string | null;
};
export type PatientStatement = {
    patientId: string; patientName: string; guardianName: string | null; planName: string | null; clinicName: string;
    today: string; timeZone: string; months: StatementMonths;
    balance: PatientBalance; creditCents: number; inReview: boolean; complete: boolean; proofReceived: boolean;
    paid: LedgerRow[];
};

const EMPTY_BALANCE: PatientBalance = { sessions: [], charges: [], abatedCents: 0, totalCents: 0, unpricedSessions: 0 };

export const localDay = (timeZone: string, at: number) => new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(at));

export class PatientReceivableService {
    static async timeZone(organizationId: string): Promise<string> {
        const { data, error } = await createAdminClient().from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle();
        if (error) throw new Error('RECEIVABLES_UNAVAILABLE');
        return sanitizeSchedulingSettings(data?.value).timeZone;
    }

    /** Amount already received for each open charge paid in parts. */
    static async partials(organizationId: string, chargeIds: string[]): Promise<Map<string, number>> {
        const totals = new Map<string, number>();
        const db = createAdminClient();
        for (let index = 0; index < chargeIds.length; index += CHUNK) {
            const { data, error } = await db.from('monthly_billing_charge_partials').select('charge_id,amount_cents')
                .eq('organization_id', organizationId).in('charge_id', chargeIds.slice(index, index + CHUNK));
            if (error || !Array.isArray(data)) throw new Error('RECEIVABLES_UNAVAILABLE');
            for (const row of data as Array<{ charge_id: string; amount_cents: number }>) {
                totals.set(row.charge_id, (totals.get(row.charge_id) ?? 0) + Number(row.amount_cents));
            }
        }
        return totals;
    }

    /** Active bank accounts and the periods of their imported statements. */
    static async statements(organizationId: string): Promise<{ accountIds: string[]; periods: StatementPeriod[]; through: string | null }> {
        const db = createAdminClient();
        const [accounts, imports] = await Promise.all([
            db.from('pix_bank_accounts').select('id').eq('organization_id', organizationId).eq('is_active', true),
            db.from('pix_bank_statement_imports').select('bank_account_id,statement_start_on,statement_end_on')
                .eq('organization_id', organizationId).order('imported_at', { ascending: false }).limit(PERIOD_LIMIT),
        ]);
        if (accounts.error || imports.error || !Array.isArray(accounts.data) || !Array.isArray(imports.data)) throw new Error('RECEIVABLES_UNAVAILABLE');
        const accountIds = (accounts.data as Array<{ id: string }>).map((row) => row.id);
        const periods = (imports.data as Array<{ bank_account_id: string; statement_start_on: string | null; statement_end_on: string | null }>)
            .flatMap((row) => row.statement_start_on && row.statement_end_on
                ? [{ accountId: row.bank_account_id, startOn: row.statement_start_on, endOn: row.statement_end_on }] : []);
        const ends = accountIds.map((id) => periods.filter((period) => period.accountId === id).map((period) => period.endOn).sort().at(-1));
        // The end day of a file is not counted as covered.
        const through = ends.length && ends.every(Boolean) ? shiftDay((ends as string[]).sort()[0], -1) : null;
        return { accountIds, periods, through };
    }

    /**
     * Charges with a recent statement credit of the same value that nobody has matched yet: the patient
     * may have paid, so nobody should be chased before Finance looks.
     */
    static async unconfirmedCredits(organizationId: string, charges: Array<{ id: string; balanceCents: number }>, today: string): Promise<Set<string>> {
        const found = new Set<string>();
        if (!charges.length) return found;
        const db = createAdminClient();
        const amounts = [...new Set(charges.map((charge) => charge.balanceCents))];
        const credits: Array<{ id: string; amount_cents: number }> = [];
        for (let index = 0; index < amounts.length; index += CHUNK) {
            const { data, error } = await db.from('pix_bank_statement_credits').select('id,amount_cents')
                .eq('organization_id', organizationId).is('matched_charge_id', null)
                .gte('posted_on', shiftDay(today, -UNCONFIRMED_DAYS)).in('amount_cents', amounts.slice(index, index + CHUNK)).limit(1000);
            if (error || !Array.isArray(data)) throw new Error('RECEIVABLES_UNAVAILABLE');
            credits.push(...data as Array<{ id: string; amount_cents: number }>);
        }
        if (!credits.length) return found;
        const used = new Set<string>();
        for (let index = 0; index < credits.length; index += CHUNK) {
            const { data, error } = await db.from('monthly_billing_charge_partials').select('credit_id')
                .eq('organization_id', organizationId).in('credit_id', credits.slice(index, index + CHUNK).map((credit) => credit.id));
            if (error || !Array.isArray(data)) throw new Error('RECEIVABLES_UNAVAILABLE');
            for (const row of data as Array<{ credit_id: string }>) used.add(row.credit_id);
            // A credit that paid a prepaid package is not money a charge may be waiting for.
            const packages = await db.from('patient_package_sales').select('bank_credit_id')
                .eq('organization_id', organizationId).in('bank_credit_id', credits.slice(index, index + CHUNK).map((credit) => credit.id));
            if (packages.error || !Array.isArray(packages.data)) throw new Error('RECEIVABLES_UNAVAILABLE');
            for (const row of packages.data as Array<{ bank_credit_id: string }>) used.add(row.bank_credit_id);
        }
        const free = new Set(credits.filter((credit) => !used.has(credit.id)).map((credit) => Number(credit.amount_cents)));
        for (const charge of charges) if (free.has(charge.balanceCents)) found.add(charge.id);
        return found;
    }

    /** Latest reminder attempt of each of these charges. */
    static async reminders(organizationId: string, chargeIds: string[]): Promise<Map<string, ReminderRecord>> {
        const latest = new Map<string, ReminderRecord>();
        const db = createAdminClient();
        for (let index = 0; index < chargeIds.length; index += CHUNK) {
            const { data, error } = await db.from('billing_charge_reminders').select('charge_id,kind,status,detail,attempted_at')
                .eq('organization_id', organizationId).in('charge_id', chargeIds.slice(index, index + CHUNK));
            if (error || !Array.isArray(data)) throw new Error('RECEIVABLES_UNAVAILABLE');
            for (const row of data as Array<{ charge_id: string; kind: 'before' | 'after'; status: ReminderRecord['status']; detail: string | null; attempted_at: string }>) {
                const current = latest.get(row.charge_id);
                if (!current || current.attemptedAt < row.attempted_at) {
                    latest.set(row.charge_id, { chargeId: row.charge_id, kind: row.kind, status: row.status, detail: row.detail, attemptedAt: row.attempted_at });
                }
            }
        }
        return latest;
    }

    private static async load(organizationId: string, now: number) {
        const preview: MonthlyBillingPreview = await MonthlyBillingPreviewService.preview(organizationId, now);
        const partials = await PatientReceivableService.partials(organizationId, preview.patients.flatMap((patient) => patient.charges.map((charge) => charge.id)));
        return { preview, partials, today: localDay(preview.timeZone, now) };
    }

    static async delinquency(organizationId: string, now = Date.now()): Promise<Delinquency> {
        const { preview, partials, today } = await PatientReceivableService.load(organizationId, now);
        const late = preview.patients.flatMap((patient) => {
            const balance = patientBalance(patient, partials);
            const overdue = overdueOf(balance, today);
            return overdue ? [{ patient, balance, overdue, charges: balance.charges.filter((charge) => charge.dueOn < today && charge.balanceCents > 0) }] : [];
        });
        const patientIds = late.map((entry) => entry.patient.patientId);
        const charges = late.flatMap((entry) => entry.charges);
        const [guardians, statements, unconfirmed, reminders, proofs] = await Promise.all([
            FinancialGuardianService.namesFor(organizationId, patientIds),
            PatientReceivableService.statements(organizationId),
            PatientReceivableService.unconfirmedCredits(organizationId, charges, today),
            PatientReceivableService.reminders(organizationId, charges.map((charge) => charge.id)),
            patientIds.length ? PixProofService.awaiting(organizationId, { patientIds }, now) : Promise.resolve([]),
        ]);
        const waiting = new Set(proofs.map((proof) => proof.patientId));
        const rows: DelinquencyRow[] = late.map(({ patient, balance, overdue, charges: own }) => ({
            ...overdue,
            patientId: patient.patientId, patientName: patient.patientName, planName: patient.planName,
            guardianName: guardians.get(patient.patientId) ?? null,
            inReview: patient.status === 'review', unpricedSessions: balance.unpricedSessions, creditCents: patient.creditCents ?? 0,
            proofReceived: waiting.has(patient.patientId),
            creditToConfirm: own.some((charge) => unconfirmed.has(charge.id)),
            lastReminder: own.flatMap((charge) => reminders.get(charge.id) ?? [])
                .sort((a, b) => b.attemptedAt.localeCompare(a.attemptedAt))[0] ?? null,
        })).sort((a, b) => b.daysLate - a.daysLate || a.patientName.localeCompare(b.patientName, 'pt-BR'));
        return {
            rows, today, timeZone: preview.timeZone, startsOn: preview.startsOn, complete: preview.complete,
            statementThrough: statements.through,
        };
    }

    /** null when the patient is not of this organization. */
    static async statement(organizationId: string, patientId: string, months: StatementMonths = 3, now = Date.now()): Promise<PatientStatement | null> {
        if (!ID.test(patientId)) return null;
        const db = createAdminClient();
        const lead = await db.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).eq('id', patientId).maybeSingle();
        if (lead.error) throw new Error('RECEIVABLES_UNAVAILABLE');
        if (!lead.data) return null;
        const person = lead.data as { contact_name: string | null; company: string | null };
        const { preview, partials, today } = await PatientReceivableService.load(organizationId, now);
        const patient = preview.patients.find((item) => item.patientId === patientId) ?? null;
        const from = localDay(preview.timeZone, now - months * 31 * 86_400_000);
        const [ledger, guardians, organization, proofs] = await Promise.all([
            PaymentLedgerService.report(organizationId, { from, to: today, patientId }, preview.timeZone),
            FinancialGuardianService.namesFor(organizationId, [patientId]),
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', 'organization').maybeSingle(),
            PixProofService.awaiting(organizationId, { patientIds: [patientId] }, now),
        ]);
        if (organization.error) throw new Error('RECEIVABLES_UNAVAILABLE');
        return {
            patientId,
            patientName: patient?.patientName ?? (person.contact_name?.trim() || person.company?.trim() || 'Paciente não identificado'),
            guardianName: guardians.get(patientId) ?? null,
            planName: patient?.planName ?? null,
            clinicName: resolveOrganizationBrand(organization.data?.value as Parameters<typeof resolveOrganizationBrand>[0]).displayName,
            today, timeZone: preview.timeZone, months,
            balance: patient ? patientBalance(patient, partials) : EMPTY_BALANCE,
            creditCents: patient?.creditCents ?? 0,
            inReview: patient?.status === 'review',
            complete: preview.complete,
            proofReceived: proofs.length > 0,
            paid: ledger.rows,
        };
    }
}
