import { beforeEach, describe, expect, it, vi } from 'vitest';
import { roleAllowsPermission } from '../src/lib/permission-matrix';

const fixture = vi.hoisted(() => ({
    organizationId: 'org-a', authorized: true, confirmAuthorized: true, failRows: false, failSettings: false,
    rows: [] as Array<Record<string, unknown>>, calls: [] as Array<Record<string, unknown>>,
    credits: [] as Array<Record<string, unknown>>, refunds: [] as Array<Record<string, unknown>>, installments: [] as Array<Record<string, unknown>>, refunded: [] as Array<Record<string, unknown>>, reviewed: [] as Array<Record<string, unknown>>,
}));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: async (permission: string) => {
    if (!fixture.authorized || (permission === 'billing:confirm' && !fixture.confirmAuthorized)
        || !['billing:view', 'billing:confirm'].includes(permission)) throw new Error('Forbidden');
    return { organizationId: fixture.organizationId, userId: 'actor-a' };
} }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
// The audit log is covered in financial-hardening.test.ts; here it must not stand in the way.
vi.mock('@/lib/financial-audit', () => ({ financialAuditBlock: async () => null, requireFinancialAudit: async () => undefined, recordFinancialAudit: async () => undefined }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === 'review_patient_credit') { fixture.reviewed.push(args); return { data: true, error: null }; }
        if (name === 'record_refund_installment') { fixture.refunded.push(args); return { data: 3000, error: null }; }
        if (name !== 'list_billing_review') throw new Error('Unexpected function');
        fixture.calls.push(args);
        return fixture.failRows ? { data: null, error: new Error('database') } : { data: fixture.rows, error: null };
    },
    from: (table: string) => {
        if (table === 'patient_credit_lots') {
            const query = { select: () => query, eq: () => query,
                in: async () => ({ data: fixture.credits, error: null }) };
            return query;
        }
        if (table === 'appointment_refunds') {
            const query = { select: () => query, eq: () => query, in: async () => ({ data: fixture.refunds, error: null }) };
            return query;
        }
        if (table === 'appointment_refund_installments') {
            const query = { select: () => query, eq: () => query, in: () => query, order: () => query,
                then: (resolve: (value: unknown) => void) => resolve({ data: fixture.installments, error: null }) };
            return query;
        }
        if (table !== 'app_settings') throw new Error('Unexpected table');
        const query = { select: () => query, eq: () => query,
            maybeSingle: async () => fixture.failSettings ? { data: null, error: new Error('database') } : { data: { value: { timeZone: 'America/Sao_Paulo' } }, error: null } };
        return query;
    },
}) }));

import { getBillingReview, recordAppointmentRefund, reviewPatientCredit } from '../src/app/(dashboard)/financeiro/revisao/actions';
import { parseBillingReviewCursor } from '../src/services/BillingReviewService';

const id = (n: number) => `aaaaaaaa-aaaa-aaaa-aaaa-${String(n).padStart(12, '0')}`;
const row = (n: number, overrides: Record<string, unknown> = {}) => ({
    appointment_id: id(n), starts_at: '2026-12-01T10:00:00.123456+00:00', lead_id: id(100), patient_name: 'Paciente de teste',
    service_name: 'Consulta', professional_name: 'Profissional', payment_status: null, price_revision: 1,
    amount_cents: 9000, coverage_kind: 'plan', plan_name: 'Plano A', price_mismatch: false, ...overrides,
});

beforeEach(() => { fixture.organizationId = 'org-a'; fixture.authorized = true; fixture.confirmAuthorized = true; fixture.failRows = false; fixture.failSettings = false; fixture.calls = []; fixture.rows = []; fixture.credits = []; fixture.refunds = []; fixture.refunded = []; fixture.reviewed = []; });

describe('financial review queue', () => {
    it('limits access to the designated management roles', () => {
        expect(roleAllowsPermission('admin', 'billing:view')).toBe(true);
        expect(roleAllowsPermission('manager', 'billing:view')).toBe(true);
        expect(roleAllowsPermission('finance', 'billing:view')).toBe(true);
        expect(roleAllowsPermission('finance', 'billing:confirm')).toBe(true);
        expect(roleAllowsPermission('admin', 'billing:confirm')).toBe(true);
        expect(roleAllowsPermission('manager', 'billing:confirm')).toBe(false);
        expect(roleAllowsPermission('vendedor', 'billing:view')).toBe(false);
        expect(roleAllowsPermission('therapist', 'billing:view')).toBe(false);
    });

    it('loads only the authenticated organization and does not infer unpaid status', async () => {
        fixture.rows = [row(1), row(2, { price_revision: null, amount_cents: null, coverage_kind: null, plan_name: null })];
        const result = await getBillingReview();
        expect(fixture.calls[0]).toEqual({ p_organization_id: 'org-a', p_before_at: null, p_before_id: null, p_limit: 51 });
        expect(result.items[0]).toMatchObject({ price: { amountCents: 9000, coverageLabel: 'Plano A' }, paymentStatus: null });
        expect(result.items[1]).toMatchObject({ price: null, paymentStatus: null });
        expect(result.next).toBeNull();
    });

    it('filters credits and refunds server-side and rejects incomplete payment records', async () => {
        fixture.rows = [row(1, { payment_status: 'paid', paid_resolution: 'credit', resolution_cents: 8000,
            decided_at: '2026-12-17T12:00:00Z', decided_by: id(5), outcome: 'cancel' })];
        fixture.credits = [{ id: id(9), source_appointment_id: id(1), status: 'review', available_cents: 0 }];
        const page = await getBillingReview(null, null, true);
        expect(fixture.calls[0]).toMatchObject({ p_organization_id: 'org-a', p_resolutions: true });
        expect(page.items[0].resolution).toMatchObject({ kind: 'credit', amountCents: 8000, decidedBy: id(5) });
        expect(page.items[0].credit).toEqual({ id: id(9), status: 'review', availableCents: 0 });
        fixture.rows[0].resolution_cents = null;
        await expect(getBillingReview(null, null, true)).rejects.toThrow('INVALID_RESOLUTION');
    });

    it('requires confirmation permission and passes a bounded balance for the authenticated tenant', async () => {
        fixture.confirmAuthorized = false;
        await expect(reviewPatientCredit(id(9), 4500)).rejects.toThrow('Forbidden');
        expect(fixture.reviewed).toHaveLength(0);
        fixture.confirmAuthorized = true;
        expect((await reviewPatientCredit(id(9), -1)).success).toBe(false);
        expect((await reviewPatientCredit(id(9), 0)).success).toBe(true);
        expect(fixture.reviewed).toEqual([{ p_org: 'org-a', p_credit: id(9), p_actor: 'actor-a', p_remaining: 0 }]);
    });

    it('records a refund settlement only with billing:confirm and a bounded amount', async () => {
        fixture.rows = [row(1, { payment_status: 'paid', paid_resolution: 'refund', resolution_cents: 8000, decided_at: '2026-12-17T12:00:00Z', decided_by: id(5) })];
        expect((await getBillingReview(null, null, true)).items[0].refund).toBeUndefined();
        fixture.refunds = [{ appointment_id: id(1), refunded_at: '2026-12-18T12:00:00Z', reference: 'TED 123' }];
        expect((await getBillingReview(null, null, true)).items[0].refund).toEqual({ refundedAt: '2026-12-18T12:00:00Z', reference: 'TED 123' });
        fixture.installments = [{ id: id(9), appointment_id: id(1), amount_cents: 3000, refunded_at: '2026-12-18T12:00:00Z', reference: 'TED 1', receipt_path: 'refunds/org-a/x.pdf' }];
        expect((await getBillingReview(null, null, true)).items[0].refundInstallments).toEqual([{ id: id(9), amountCents: 3000, refundedAt: '2026-12-18T12:00:00Z', reference: 'TED 1', hasReceipt: true }]);
        const form = (fields: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.set(key, value); return data; };
        const base = { appointmentId: id(1), amountCents: '3000', totalCents: '8000', reference: '' };
        fixture.confirmAuthorized = false;
        await expect(recordAppointmentRefund(form(base))).rejects.toThrow('Forbidden');
        expect(fixture.refunded).toHaveLength(0);
        fixture.confirmAuthorized = true;
        expect((await recordAppointmentRefund(form({ ...base, appointmentId: 'x' }))).success).toBe(false);
        expect((await recordAppointmentRefund(form({ ...base, amountCents: '0' }))).success).toBe(false);
        expect((await recordAppointmentRefund(form({ ...base, amountCents: '9000' }))).success).toBe(false);
        expect((await recordAppointmentRefund(form({ ...base, reference: 'a'.repeat(121) }))).success).toBe(false);
        expect(await recordAppointmentRefund(form({ ...base, reference: '  TED 123 ' }))).toEqual({ success: true, remainingCents: 3000 });
        expect(fixture.refunded).toEqual([{ p_org: 'org-a', p_appointment: id(1), p_actor: 'actor-a', p_amount: 3000, p_total: 8000, p_reference: 'TED 123', p_receipt_path: null, p_receipt_mime: null }]);
    });

    it('keeps an exact microsecond cursor and exposes a next page only when necessary', async () => {
        fixture.rows = Array.from({ length: 51 }, (_, index) => row(index + 1));
        const result = await getBillingReview();
        expect(result.items).toHaveLength(50);
        expect(result.next).toEqual({ before: '2026-12-01T10:00:00.123456+00:00', id: id(50) });
        await getBillingReview(result.next!.before, result.next!.id);
        expect(fixture.calls[1]).toMatchObject({ p_before_at: result.next!.before, p_before_id: id(50) });
        expect(() => parseBillingReviewCursor('2026-12-01T10:00:00Z', null)).toThrow();
        expect(() => parseBillingReviewCursor('invalid', id(1))).toThrow();
    });

    it('does not hide errors, malformed records or unauthorized access', async () => {
        fixture.authorized = false;
        await expect(getBillingReview()).rejects.toThrow('Forbidden');
        expect(fixture.calls).toHaveLength(0);
        fixture.authorized = true; fixture.failRows = true;
        await expect(getBillingReview()).rejects.toThrow('BILLING_REVIEW_UNAVAILABLE');
        fixture.failRows = false; fixture.failSettings = true;
        await expect(getBillingReview()).rejects.toThrow('BILLING_REVIEW_UNAVAILABLE');
        fixture.failSettings = false; fixture.rows = [row(1, { amount_cents: 0.5 })];
        await expect(getBillingReview()).rejects.toThrow('BILLING_REVIEW_INVALID_DATA');
    });

    it('represents a changed patient or service without a previous value', async () => {
        fixture.rows = [row(1, { price_revision: null, amount_cents: null, coverage_kind: null, plan_name: null, price_mismatch: true })];
        expect((await getBillingReview()).items[0]).toMatchObject({ price: null, priceMismatch: true });
    });
});
