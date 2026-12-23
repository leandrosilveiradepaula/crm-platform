import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';

export type BillingReviewCursor = { before: string; id: string };
export type BillingReviewRow = {
    outcome?: string;
    resolution?: { kind: 'credit' | 'refund'; amountCents: number; decidedAt: string; decidedBy: string | null };
    appointmentId: string; startsAt: string; patientName: string;
    serviceName: string; professionalName: string; paymentStatus: 'pending' | 'paid' | null;
    price: { amountCents: number; coverageLabel: string } | null; priceMismatch: boolean;
    credit?: { id: string; status: 'review' | 'available' | 'exhausted'; availableCents: number };
    refund?: { refundedAt: string; reference: string | null };
    /** Installments of a refund already returned, oldest first. */
    refundInstallments?: Array<{ id: string; amountCents: number; refundedAt: string; reference: string | null; hasReceipt: boolean }>;
};
export type BillingReviewPage = { items: BillingReviewRow[]; next: BillingReviewCursor | null; timeZone: string };
type RawRow = {
    outcome: unknown; paid_resolution: unknown; resolution_cents: unknown; decided_at: unknown; decided_by: unknown; decided_by_name: unknown;
    appointment_id: unknown; starts_at: unknown; lead_id: unknown; patient_name: unknown;
    service_name: unknown; professional_name: unknown; payment_status: unknown; price_revision: unknown;
    amount_cents: unknown; coverage_kind: unknown; plan_name: unknown; price_mismatch: unknown;
};

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Preserve the timestamp string, including microseconds, for exact cursor pagination.
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const validId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const validTime = (value: unknown): value is string => typeof value === 'string' && ISO.test(value) && Number.isFinite(Date.parse(value));

export function parseBillingReviewCursor(before: unknown, id: unknown): BillingReviewCursor | null {
    if ((before === null || before === undefined) && (id === null || id === undefined)) return null;
    if (!validTime(before) || !validId(id)) throw new Error('INVALID_BILLING_REVIEW_PAGE');
    return { before, id };
}

/** Read-only, tenant-scoped data. The caller must enforce billing:view. */
export class BillingReviewService {
    static async page(organizationId: string, cursor: BillingReviewCursor | null, resolutions = false): Promise<BillingReviewPage> {
        const db = createAdminClient();
        const [rowsResult, settingsResult] = await Promise.all([
            db.rpc('list_billing_review', { p_organization_id: organizationId, p_before_at: cursor?.before ?? null, p_before_id: cursor?.id ?? null, p_limit: 51, ...(resolutions ? { p_resolutions: true } : {}) }),
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle(),
        ]);
        if (rowsResult.error || !Array.isArray(rowsResult.data) || rowsResult.data.length > 51 || settingsResult.error) throw new Error('BILLING_REVIEW_UNAVAILABLE');
        const rows = rowsResult.data as RawRow[];
        const creditIds = resolutions ? rows.slice(0, 50).filter((row) => row.paid_resolution === 'credit').map((row) => row.appointment_id) : [];
        const credits = new Map<string, BillingReviewRow['credit']>();
        if (creditIds.length) {
            if (creditIds.some((id) => !validId(id))) throw new Error('BILLING_REVIEW_INVALID_DATA');
            const result = await db.from('patient_credit_lots').select('id,source_appointment_id,status,available_cents')
                .eq('organization_id', organizationId).in('source_appointment_id', creditIds);
            if (result.error || !Array.isArray(result.data)) throw new Error('BILLING_CREDITS_UNAVAILABLE');
            for (const row of result.data) {
                if (!validId(row.id) || !validId(row.source_appointment_id) || credits.has(row.source_appointment_id)
                    || !['review', 'available', 'exhausted'].includes(row.status)
                    || !Number.isSafeInteger(row.available_cents) || row.available_cents < 0) throw new Error('BILLING_CREDITS_INVALID');
                credits.set(row.source_appointment_id, { id: row.id, status: row.status, availableCents: row.available_cents });
            }
        }
        const refundIds = resolutions ? rows.slice(0, 50).filter((row) => row.paid_resolution === 'refund').map((row) => row.appointment_id) : [];
        const refunds = new Map<string, NonNullable<BillingReviewRow['refund']>>();
        if (refundIds.length) {
            if (refundIds.some((id) => !validId(id))) throw new Error('BILLING_REVIEW_INVALID_DATA');
            const result = await db.from('appointment_refunds').select('appointment_id,refunded_at,reference')
                .eq('organization_id', organizationId).in('appointment_id', refundIds);
            if (result.error || !Array.isArray(result.data)) throw new Error('BILLING_REFUNDS_UNAVAILABLE');
            for (const row of result.data) {
                if (!validId(row.appointment_id) || refunds.has(row.appointment_id) || !validTime(row.refunded_at)
                    || (row.reference !== null && typeof row.reference !== 'string')) throw new Error('BILLING_REFUNDS_INVALID');
                refunds.set(row.appointment_id, { refundedAt: row.refunded_at, reference: row.reference });
            }
        }
        const installments = new Map<string, NonNullable<BillingReviewRow['refundInstallments']>>();
        if (refundIds.length) {
            const result = await db.from('appointment_refund_installments').select('id,appointment_id,amount_cents,refunded_at,reference,receipt_path')
                .eq('organization_id', organizationId).in('appointment_id', refundIds).order('refunded_at').order('id');
            if (result.error || !Array.isArray(result.data)) throw new Error('BILLING_REFUNDS_UNAVAILABLE');
            for (const row of result.data) {
                if (!validId(row.id) || !validId(row.appointment_id) || !Number.isSafeInteger(row.amount_cents) || row.amount_cents <= 0 || !validTime(row.refunded_at)
                    || (row.reference !== null && typeof row.reference !== 'string')) throw new Error('BILLING_REFUNDS_INVALID');
                const list = installments.get(row.appointment_id) ?? [];
                list.push({ id: row.id, amountCents: row.amount_cents, refundedAt: row.refunded_at, reference: row.reference, hasReceipt: typeof row.receipt_path === 'string' });
                installments.set(row.appointment_id, list);
            }
        }
        const items = rows.slice(0, 50).map((row): BillingReviewRow => {
            if (!validId(row.appointment_id) || !validTime(row.starts_at) || (row.lead_id !== null && !validId(row.lead_id))
                || typeof row.patient_name !== 'string' || typeof row.service_name !== 'string' || typeof row.professional_name !== 'string'
                || ![null, 'pending', 'paid'].includes(row.payment_status as string | null) || typeof row.price_mismatch !== 'boolean') {
                throw new Error('BILLING_REVIEW_INVALID_DATA');
            }
            let price: BillingReviewRow['price'] = null;
            if (row.price_revision !== null) {
                if (row.price_mismatch || !Number.isSafeInteger(row.price_revision) || (row.price_revision as number) < 1
                    || !Number.isSafeInteger(row.amount_cents) || (row.amount_cents as number) < 0 || (row.amount_cents as number) > 10000000
                    || (row.coverage_kind !== 'particular' && (row.coverage_kind !== 'plan' || typeof row.plan_name !== 'string' || !row.plan_name))) {
                    throw new Error('BILLING_REVIEW_INVALID_DATA');
                }
                price = { amountCents: row.amount_cents as number, coverageLabel: row.coverage_kind === 'particular' ? 'Particular' : row.plan_name as string };
            } else if (row.amount_cents !== null || row.coverage_kind !== null || row.plan_name !== null) {
                throw new Error('BILLING_REVIEW_INVALID_DATA');
            }
            let resolution: BillingReviewRow['resolution'];
            if (resolutions) {
                if ((row.paid_resolution !== 'credit' && row.paid_resolution !== 'refund') || row.payment_status !== 'paid'
                    || !Number.isSafeInteger(row.resolution_cents) || (row.resolution_cents as number) <= 0
                    || !validTime(row.decided_at) || (row.decided_by !== null && !validId(row.decided_by))) {
                    throw new Error('BILLING_REVIEW_INVALID_RESOLUTION');
                }
                resolution = { kind: row.paid_resolution, amountCents: row.resolution_cents as number,
                    decidedAt: row.decided_at, decidedBy: typeof row.decided_by_name === 'string' && row.decided_by_name.trim() || row.decided_by };
            }
            return {
                resolution, credit: validId(row.appointment_id) ? credits.get(row.appointment_id) : undefined,
                refund: validId(row.appointment_id) ? refunds.get(row.appointment_id) : undefined,
                refundInstallments: validId(row.appointment_id) ? installments.get(row.appointment_id) : undefined,
                outcome: row.outcome === 'cancel' ? 'Cancelamento' : row.outcome === 'reschedule' ? 'Remarcação'
                    : row.outcome === 'no_show' ? 'Falta sem aviso' : row.outcome === 'attended' ? 'Presença' : undefined,
                appointmentId: row.appointment_id, startsAt: row.starts_at,
                patientName: row.patient_name, serviceName: row.service_name, professionalName: row.professional_name,
                paymentStatus: row.payment_status as BillingReviewRow['paymentStatus'], price, priceMismatch: row.price_mismatch,
            };
        });
        const last = items.at(-1);
        return { items, next: rows.length > 50 && last ? { before: last.startsAt, id: last.appointmentId } : null,
            timeZone: sanitizeSchedulingSettings(settingsResult.data?.value).timeZone };
    }
}
