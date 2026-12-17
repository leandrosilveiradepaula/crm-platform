import { describe, expect, it } from 'vitest';
import { makeSessionPriceSnapshot, prepareMonthlyBalance, type MonthlyBillingItem } from '../src/config/monthly-billing';
import { sanitizeSchedulingSettings } from '../src/config/scheduling';

const settings = sanitizeSchedulingSettings({
    healthPlans: [{ id: 'a', name: 'Plano A', copayInPix: true }, { id: 'pending', name: 'Pendente', coveragePending: true }],
    services: [{ id: 'consult', name: 'Consulta', price: 150, planPrices: [{ planId: 'a', clinicSessionPrice: 65 }, { planId: 'pending', price: 80 }] }],
});
const service = settings.services[0];
const price = makeSessionPriceSnapshot(service, { kind: 'plan', planId: 'a' }, settings.healthPlans);
if (!price.ok) throw new Error('Fixture price must be valid');
const row = (id: string, overrides: Partial<MonthlyBillingItem> = {}): MonthlyBillingItem => ({
    appointmentId: id, organizationId: 'org', patientId: 'patient', serviceId: 'consult', source: 'crm', startsAtMs: 200,
    status: 'confirmed', attendance: 'attended', payment: 'open', paidCents: 0, previousPixPayable: false, snapshot: { ...price.snapshot, patientId: 'patient' },
    ...overrides,
});
const input = { organizationId: 'org', patientId: 'patient', activationAtMs: 100, cutoffAtMs: 500, sourceComplete: true };

describe('price of an individual consultation', () => {
    it('uses the particular price or only the configured service and plan price', () => {
        expect(makeSessionPriceSnapshot(service, { kind: 'particular' }, settings.healthPlans)).toEqual({
            ok: true, snapshot: { serviceId: 'consult', coverage: { kind: 'particular' }, amountCents: 15000, clinicSessionPriceCents: null },
        });
        expect(price.snapshot).toEqual({ serviceId: 'consult', coverage: { kind: 'plan', planId: 'a' }, amountCents: 6500, clinicSessionPriceCents: 6500 });
        const newSettings = sanitizeSchedulingSettings({ ...settings, services: [{ ...service, price: 200, planPrices: [{ planId: 'a', price: 130 }] }] });
        expect(price.snapshot.amountCents).toBe(6500);
        expect(makeSessionPriceSnapshot(newSettings.services[0], { kind: 'plan', planId: 'a' }, newSettings.healthPlans)).toMatchObject({ snapshot: { amountCents: 13000 } });
    });

    it('does not invent a value for missing, uncovered, uncertain or monthly prices', () => {
        expect(makeSessionPriceSnapshot(null, { kind: 'particular' }, [])).toMatchObject({ reason: 'unknown_service' });
        expect(makeSessionPriceSnapshot(service, null, settings.healthPlans)).toMatchObject({ reason: 'unknown_coverage' });
        expect(makeSessionPriceSnapshot(service, { kind: 'plan', planId: 'missing' }, settings.healthPlans)).toMatchObject({ reason: 'unknown_plan' });
        expect(makeSessionPriceSnapshot(service, { kind: 'plan', planId: 'pending' }, settings.healthPlans)).toMatchObject({ reason: 'coverage_pending' });
        expect(makeSessionPriceSnapshot({ ...service, planPrices: [] }, { kind: 'plan', planId: 'a' }, settings.healthPlans)).toMatchObject({ reason: 'not_covered' });
        expect(makeSessionPriceSnapshot({ ...service, price: null }, { kind: 'particular' }, settings.healthPlans)).toMatchObject({ reason: 'unknown_price' });
        expect(makeSessionPriceSnapshot({ ...service, pricePeriod: 'month' }, { kind: 'particular' }, settings.healthPlans)).toMatchObject({ reason: 'monthly_price' });
        expect(makeSessionPriceSnapshot({ ...service, price: 1.005 }, { kind: 'particular' }, settings.healthPlans)).toMatchObject({ reason: 'invalid_price' });
        expect(makeSessionPriceSnapshot({ ...service, price: 0 }, { kind: 'particular' }, settings.healthPlans)).toMatchObject({ snapshot: { amountCents: 0 } });
    });
});

describe('monthly balance preparation', () => {
    it('sums unpaid consultations across months including absences and late cancellations, excluding paid, future and old manual consultations', () => {
        const actual = prepareMonthlyBalance({ ...input, appointments: [
            row('older', { startsAtMs: 200 }), row('newer', { startsAtMs: 400 }), row('paid', { payment: 'paid' }),
            row('absent', { attendance: 'no_show' }), row('cancelled', { status: 'cancelled' }),
            row('late', { status: 'cancelled', attendance: null, cancelCharged: true, changeKind: 'cancel' }),
            // Stored before the rule, with no recorded decision: never converted into a charge.
            row('legacy', { status: 'cancelled', attendance: null, cancelCharged: true }),
            row('manual-before-activation', { startsAtMs: 99 }), row('after-cutoff', { startsAtMs: 500 }),
            row('simulated', { source: 'simulated' }),
        ] });
        expect(actual).toEqual({ status: 'ready', totalCents: 26000, items: [
            { appointmentId: 'older', amountCents: 6500 }, { appointmentId: 'newer', amountCents: 6500 },
            { appointmentId: 'absent', amountCents: 6500 }, { appointmentId: 'late', amountCents: 6500 },
        ] });
    });

    it('blocks the whole balance on missing prices for missed slots and honors zero copay', () => {
        const late = row('late', { attendance: null, status: 'cancelled', cancelCharged: true, changeKind: 'reschedule', snapshot: null });
        expect(prepareMonthlyBalance({ ...input, appointments: [row('good'), late, row('miss', { attendance: 'no_show', snapshot: null })] }))
            .toEqual({ status: 'review', issues: [{ appointmentId: 'late', reason: 'missing_price' }, { appointmentId: 'miss', reason: 'missing_price' }] });
        expect(prepareMonthlyBalance({ ...input, appointments: [{ ...late, snapshot: { ...price.snapshot, patientId: 'patient', amountCents: 0 } }] }))
            .toEqual({ status: 'empty', items: [] });
    });

    it('refuses a partial total when an eligible appointment has an unresolved state', () => {
        const result = prepareMonthlyBalance({ ...input, appointments: [row('good'), row('presence', { attendance: null }),
            row('paid-unknown', { payment: 'unknown' }), row('price-unknown', { snapshot: null }),
            row('pix-unknown', { previousPixPayable: null }), row('pix-active', { previousPixPayable: true }),
            row('partial', { paidCents: 500 }), row('paid-amount-unknown', { paidCents: null })] });
        expect(result).toEqual({ status: 'review', issues: [
            { appointmentId: 'presence', reason: 'attendance_unknown' }, { appointmentId: 'paid-unknown', reason: 'payment_unknown' },
            { appointmentId: 'price-unknown', reason: 'missing_price' }, { appointmentId: 'pix-unknown', reason: 'previous_pix_unknown' },
            { appointmentId: 'pix-active', reason: 'previous_pix_payable' }, { appointmentId: 'partial', reason: 'partial_payment' },
            { appointmentId: 'paid-amount-unknown', reason: 'payment_unknown' },
        ] });
    });

    it('does not prepare a zero-value charge when everything is paid, excluded or free', () => {
        expect(prepareMonthlyBalance({ ...input, appointments: [row('paid', { payment: 'paid' }), row('absent', { attendance: 'no_show', payment: 'paid' }),
            row('waived', { status: 'cancelled', cancelCharged: false, changeKind: 'cancel' }),
            row('free', { snapshot: { ...price.snapshot, patientId: 'patient', amountCents: 0 } })] }))
            .toEqual({ status: 'empty', items: [] });
    });

    it('blocks incomplete input, duplicate consultations and patients from another organization', () => {
        expect(prepareMonthlyBalance({ ...input, sourceComplete: false, appointments: [] })).toMatchObject({ status: 'review', issues: [{ reason: 'incomplete_source' }] });
        expect(prepareMonthlyBalance({ ...input, cutoffAtMs: 100, appointments: [] })).toMatchObject({ status: 'review', issues: [{ reason: 'invalid_scope' }] });
        expect(prepareMonthlyBalance({ ...input, appointments: [row('one'), row('one'), row('other', { organizationId: 'other' }), row('external', { source: 'clinica_total' })] }))
            .toEqual({ status: 'review', issues: [{ appointmentId: 'one', reason: 'duplicate' }, { appointmentId: 'other', reason: 'wrong_patient' }, { appointmentId: 'external', reason: 'unsupported_source' }] });
    });

    it('rejects invalid dates, corrupted financial snapshots and integer overflow', () => {
        const damaged = { ...price.snapshot, patientId: 'patient', amountCents: 1.5 };
        expect(prepareMonthlyBalance({ ...input, appointments: [row('invalid-date', { startsAtMs: NaN }), row('damaged', { snapshot: damaged }), row('wrong-service', { serviceId: 'other' }), row('wrong-snapshot-patient', { snapshot: { ...price.snapshot, patientId: 'other' } })] }))
            .toEqual({ status: 'review', issues: [{ appointmentId: 'invalid-date', reason: 'invalid_record' }, { appointmentId: 'damaged', reason: 'missing_price' }, { appointmentId: 'wrong-service', reason: 'missing_price' }, { appointmentId: 'wrong-snapshot-patient', reason: 'missing_price' }] });
        expect(prepareMonthlyBalance({ ...input, appointments: [row('large', { snapshot: { ...price.snapshot, patientId: 'patient', amountCents: Number.MAX_SAFE_INTEGER } }), row('overflow')] }))
            .toEqual({ status: 'review', issues: [{ appointmentId: 'overflow', reason: 'missing_price' }] });
    });
});
