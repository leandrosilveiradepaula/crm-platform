import { appointmentChargeable } from './payment';
import { servicePriceFor, type HealthPlan, type SchedulingServiceItem } from './scheduling';

/** The coverage must be explicitly identified; an unknown plan is not particular. */
export type BillingCoverage = { kind: 'particular' } | { kind: 'plan'; planId: string };
export type PriceSnapshot = {
    serviceId: string;
    coverage: BillingCoverage;
    /** Amount the patient owes the clinic; for a plan, this is copay only when enabled. */
    amountCents: number;
    /** Insurer's per-session payment to the clinic, kept separate from the patient's Pix. */
    clinicSessionPriceCents: number | null;
};
export type PriceSnapshotResult =
    | { ok: true; snapshot: PriceSnapshot }
    | { ok: false; reason: 'unknown_service' | 'unknown_coverage' | 'unknown_plan' | 'coverage_pending' | 'not_covered' | 'unknown_price' | 'monthly_price' | 'invalid_price' };

/** Prepare a per-session price snapshot. The caller must persist it at the appropriate time. */
export function makeSessionPriceSnapshot(
    service: SchedulingServiceItem | null,
    coverage: BillingCoverage | null,
    plans: readonly HealthPlan[],
): PriceSnapshotResult {
    if (!service?.id) return { ok: false, reason: 'unknown_service' };
    if (!coverage || (coverage.kind !== 'particular' && coverage.kind !== 'plan')) return { ok: false, reason: 'unknown_coverage' };
    if (service.pricePeriod === 'month') return { ok: false, reason: 'monthly_price' };
    const planId = coverage.kind === 'plan' ? coverage.planId : null;
    if (coverage.kind === 'plan') {
        if (!planId) return { ok: false, reason: 'unknown_plan' };
        const plan = plans.find((item) => item.id === planId);
        if (!plan) return { ok: false, reason: 'unknown_plan' };
        if (plan.coveragePending) return { ok: false, reason: 'coverage_pending' };
    }
    const value = servicePriceFor(service, planId);
    if (value === undefined) return { ok: false, reason: 'not_covered' };
    const planPrice = planId ? (service.planPrices ?? []).find((item) => item.planId === planId) : null;
    const patientOwesCopay = Boolean(planId && plans.find((item) => item.id === planId)?.copayInPix === true);
    const patientAmount = planId && !patientOwesCopay ? 0 : value;
    if (patientAmount === null) return { ok: false, reason: 'unknown_price' };
    const toCents = (amount: number) => {
        const cents = Math.round(amount * 100);
        return Number.isFinite(amount) && amount >= 0 && Number.isSafeInteger(cents) && Math.abs(amount * 100 - cents) <= 1e-7 ? cents : null;
    };
    const cents = toCents(patientAmount);
    const clinicSessionPriceCents = planPrice?.clinicSessionPrice == null ? null : toCents(planPrice.clinicSessionPrice);
    if (cents === null || (planPrice?.clinicSessionPrice != null && clinicSessionPriceCents === null)) return { ok: false, reason: 'invalid_price' };
    return {
        ok: true,
        snapshot: {
            serviceId: service.id,
            coverage: planId ? { kind: 'plan', planId } : { kind: 'particular' },
            amountCents: cents,
            clinicSessionPriceCents,
        },
    };
}

export interface MonthlyBillingItem {
    appointmentId: string;
    organizationId: string;
    patientId: string | null;
    serviceId: string | null;
    source: 'crm' | 'simulated' | 'clinica_total';
    startsAtMs: number;
    status: 'confirmed' | 'cancelled';
    changeKind?: string | null;
    cancelCharged?: boolean | null;
    attendance: 'attended' | 'no_show' | null;
    /** Confirmed financial state, not inferred from an absent payment record. */
    payment: 'open' | 'paid' | 'unknown';
    /** Confirmed amount already paid; partial-payment allocation is not yet defined. */
    paidCents: number | null;
    snapshot: (Pick<PriceSnapshot, 'serviceId' | 'coverage' | 'amountCents'> & { patientId: string }) | null;
    /** True means a previous Pix for this item may still be paid. */
    previousPixPayable: boolean | null;
}

export type BillingIssue = {
    appointmentId: string | null;
    reason: 'invalid_scope' | 'incomplete_source' | 'invalid_record' | 'wrong_patient' | 'duplicate' | 'unsupported_source' | 'attendance_unknown' | 'payment_unknown' | 'partial_payment' | 'previous_pix_unknown' | 'previous_pix_payable' | 'missing_price';
};
export const BILLING_ISSUE_LABELS: Readonly<Record<BillingIssue['reason'], string>> = Object.freeze({
    invalid_scope: 'Período de cobrança inválido',
    incomplete_source: 'A leitura das consultas está incompleta',
    invalid_record: 'Dados da consulta precisam de conferência',
    wrong_patient: 'A consulta não está vinculada ao paciente correto',
    duplicate: 'A consulta aparece mais de uma vez',
    unsupported_source: 'A origem da consulta não pode ser cobrada aqui',
    attendance_unknown: 'A presença ainda não foi confirmada',
    payment_unknown: 'A situação do pagamento precisa de conferência',
    partial_payment: 'Pagamento parcial precisa de análise manual',
    previous_pix_unknown: 'Não foi possível verificar um Pix anterior',
    previous_pix_payable: 'Há um Pix anterior que ainda pode ser pago',
    missing_price: 'Falta confirmar o valor do serviço ou plano',
});
export type MonthlyBalance =
    | { status: 'ready'; totalCents: number; items: Array<{ appointmentId: string; amountCents: number }> }
    | { status: 'empty'; items: [] }
    | { status: 'review'; issues: BillingIssue[] };

/**
 * Calculate only from complete, verified inputs. No partial total is returned
 * when any item needs review. This function never creates or sends a charge.
 */
export function prepareMonthlyBalance(input: {
    organizationId: string;
    patientId: string;
    activationAtMs: number;
    cutoffAtMs: number;
    sourceComplete: boolean;
    appointments: readonly MonthlyBillingItem[];
}): MonthlyBalance {
    if (!input.organizationId || !input.patientId || !Number.isSafeInteger(input.activationAtMs) || !Number.isSafeInteger(input.cutoffAtMs) || input.activationAtMs >= input.cutoffAtMs) {
        return { status: 'review', issues: [{ appointmentId: null, reason: 'invalid_scope' }] };
    }
    if (input.sourceComplete !== true) return { status: 'review', issues: [{ appointmentId: null, reason: 'incomplete_source' }] };

    const issues: BillingIssue[] = [];
    const items: Array<{ appointmentId: string; amountCents: number }> = [];
    const seen = new Set<string>();
    let totalCents = 0;
    for (const entry of input.appointments) {
        if (!Number.isSafeInteger(entry.startsAtMs)) {
            issues.push({ appointmentId: entry.appointmentId || null, reason: 'invalid_record' });
            continue;
        }
        // The activation cutoff keeps consultations charged manually out of the automation.
        if (entry.startsAtMs < input.activationAtMs || entry.startsAtMs >= input.cutoffAtMs) continue;
        const id = entry.appointmentId;
        if (!id || !['confirmed', 'cancelled'].includes(entry.status) || !['attended', 'no_show', null].includes(entry.attendance)) {
            issues.push({ appointmentId: id || null, reason: 'invalid_record' });
            continue;
        }
        if (seen.has(id)) { issues.push({ appointmentId: id, reason: 'duplicate' }); continue; }
        seen.add(id);
        if (entry.organizationId !== input.organizationId || entry.patientId !== input.patientId) {
            issues.push({ appointmentId: id, reason: 'wrong_patient' });
            continue;
        }
        if (entry.source === 'simulated') continue;
        if (entry.source !== 'crm') { issues.push({ appointmentId: id, reason: 'unsupported_source' }); continue; }
        if (entry.payment === 'paid') continue;
        if (!appointmentChargeable(entry.status, entry.attendance, entry.cancelCharged, entry.changeKind)) {
            if (entry.status === 'confirmed') issues.push({ appointmentId: id, reason: 'attendance_unknown' });
            continue;
        }
        if (entry.payment !== 'open') { issues.push({ appointmentId: id, reason: 'payment_unknown' }); continue; }
        if (!Number.isSafeInteger(entry.paidCents) || entry.paidCents === null || entry.paidCents < 0) {
            issues.push({ appointmentId: id, reason: 'payment_unknown' }); continue;
        }
        if (entry.paidCents > 0) { issues.push({ appointmentId: id, reason: 'partial_payment' }); continue; }
        if (entry.previousPixPayable === null || typeof entry.previousPixPayable !== 'boolean') {
            issues.push({ appointmentId: id, reason: 'previous_pix_unknown' }); continue;
        }
        if (entry.previousPixPayable) { issues.push({ appointmentId: id, reason: 'previous_pix_payable' }); continue; }
        const amount = entry.snapshot?.amountCents;
        const coverage = entry.snapshot?.coverage;
        const coverageValid = coverage && (coverage.kind === 'particular' || (coverage.kind === 'plan' && typeof coverage.planId === 'string' && coverage.planId.length > 0));
        if (!coverageValid || !entry.serviceId || entry.snapshot?.serviceId !== entry.serviceId || entry.snapshot?.patientId !== entry.patientId
            || !Number.isSafeInteger(amount) || amount === undefined || amount < 0 || !Number.isSafeInteger(totalCents + amount)) {
            issues.push({ appointmentId: id, reason: 'missing_price' }); continue;
        }
        if (amount === 0) continue;
        totalCents += amount;
        items.push({ appointmentId: id, amountCents: amount });
    }
    if (issues.length) return { status: 'review', issues };
    if (!items.length) return { status: 'empty', items: [] };
    return { status: 'ready', totalCents, items };
}
