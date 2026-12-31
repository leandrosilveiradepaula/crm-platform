import { createAdminClient } from '@/lib/supabase/admin';
import { PaymentLedgerService, type LedgerRow, type LedgerTotals } from '@/services/PaymentLedgerService';

export type PatientAgendaItem = {
    id: string; startsAt: string; serviceName: string; professionalName: string; status: string;
    attendance: string | null; modality: string | null; unit: string | null; paymentStatus: string | null;
};
export type PatientFinance = {
    ledger: LedgerRow[]; totals: LedgerTotals;
    openCharges: { id: string; dueOn: string; amountCents: number }[];
    credit: { availableCents: number; inReviewCount: number };
};

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day = (date: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/** Server-only, tenant-scoped. Callers decide which parts a profile may read. */
export class PatientRecordService {
    static async agenda(organizationId: string, leadId: string): Promise<PatientAgendaItem[]> {
        if (!ID.test(leadId)) throw new Error('PATIENT_RECORD_INVALID_PATIENT');
        const { data, error } = await createAdminClient().from('appointments')
            .select('id,starts_at,service_name,professional_name,status,attendance,modality,unit,payment_status')
            .eq('organization_id', organizationId).eq('lead_id', leadId).order('starts_at', { ascending: false }).limit(200);
        if (error || !Array.isArray(data)) throw new Error('PATIENT_RECORD_UNAVAILABLE');
        return data.map((row) => ({
            id: String(row.id), startsAt: String(row.starts_at), serviceName: String(row.service_name), professionalName: String(row.professional_name),
            status: String(row.status), attendance: row.attendance ?? null, modality: row.modality ?? null, unit: row.unit ?? null, paymentStatus: row.payment_status ?? null,
        }));
    }

    /** Payments and refunds of the last 12 months, open charges and credit balance. */
    static async finance(organizationId: string, leadId: string): Promise<PatientFinance> {
        if (!ID.test(leadId)) throw new Error('PATIENT_RECORD_INVALID_PATIENT');
        const db = createAdminClient();
        const timeZone = await PaymentLedgerService.timeZone(organizationId);
        const now = new Date();
        const ledger = await PaymentLedgerService.report(organizationId, {
            from: day(new Date(now.getTime() - 365 * 86_400_000), timeZone), to: day(now, timeZone), patientId: leadId,
        }, timeZone);
        const [charges, credits] = await Promise.all([
            db.from('monthly_billing_charges').select('id,due_on,amount_cents').eq('organization_id', organizationId)
                .eq('patient_id', leadId).eq('status', 'open').order('due_on', { ascending: true }).limit(50),
            db.from('patient_credit_lots').select('status,available_cents').eq('organization_id', organizationId)
                .eq('patient_id', leadId).in('status', ['review', 'available']).limit(500),
        ]);
        if (charges.error || credits.error || !Array.isArray(charges.data) || !Array.isArray(credits.data)) throw new Error('PATIENT_RECORD_UNAVAILABLE');
        return {
            ledger: ledger.rows, totals: ledger.totals,
            openCharges: charges.data.map((row) => ({ id: String(row.id), dueOn: String(row.due_on), amountCents: Number(row.amount_cents) })),
            credit: {
                availableCents: credits.data.filter((row) => row.status === 'available').reduce((sum, row) => sum + Number(row.available_cents), 0),
                inReviewCount: credits.data.filter((row) => row.status === 'review').length,
            },
        };
    }

    /** Everything financial the CRM keeps about one patient, for a data-subject request. */
    static async exportFinancial(organizationId: string, leadId: string) {
        if (!ID.test(leadId)) throw new Error('PATIENT_RECORD_INVALID_PATIENT');
        const db = createAdminClient();
        const [charges, lots, settlements, policies, appointments, packages] = await Promise.all([
            db.from('monthly_billing_charges').select('id,due_on,amount_cents,status,created_at,paid_at').eq('organization_id', organizationId).eq('patient_id', leadId).order('created_at').limit(5000),
            db.from('patient_credit_lots').select('original_cents,available_cents,status,created_at').eq('organization_id', organizationId).eq('patient_id', leadId).order('created_at').limit(5000),
            db.from('patient_credit_settlements').select('amount_cents,settled_at').eq('organization_id', organizationId).eq('patient_id', leadId).order('settled_at').limit(5000),
            db.from('patient_payment_policies').select('*').eq('organization_id', organizationId).eq('lead_id', leadId).limit(50),
            db.from('appointments').select('id,paid_resolution').eq('organization_id', organizationId).eq('lead_id', leadId).not('paid_resolution', 'is', null).limit(5000),
            db.from('patient_package_sales').select('label,amount_cents,status,created_at,paid_at,canceled_at').eq('organization_id', organizationId).eq('patient_id', leadId).order('created_at').limit(500),
        ]);
        for (const result of [charges, lots, settlements, policies, appointments, packages]) {
            if (result.error || !Array.isArray(result.data)) throw new Error('Não foi possível reunir os dados financeiros do paciente.');
        }
        const chargeIds = charges.data!.map((row) => String(row.id));
        const refundIds = appointments.data!.map((row) => String(row.id));
        const [partials, refunds] = await Promise.all([
            chargeIds.length ? db.from('monthly_billing_charge_partials').select('charge_id,amount_cents,confirmed_at').eq('organization_id', organizationId).in('charge_id', chargeIds) : Promise.resolve({ data: [], error: null }),
            refundIds.length ? db.from('appointment_refund_installments').select('appointment_id,amount_cents,reference,refunded_at').eq('organization_id', organizationId).in('appointment_id', refundIds) : Promise.resolve({ data: [], error: null }),
        ]);
        if (partials.error || refunds.error) throw new Error('Não foi possível reunir os dados financeiros do paciente.');
        const withoutTenant = (rows: Array<Record<string, unknown>>) => rows.map(({ organization_id: _tenant, ...rest }) => rest);
        return {
            charges: charges.data, creditLots: lots.data, creditSettlements: settlements.data, packageSales: packages.data,
            paymentPolicies: withoutTenant(policies.data as Array<Record<string, unknown>>),
            partialPayments: partials.data ?? [], refunds: refunds.data ?? [],
            resolutions: appointments.data,
        };
    }
}
