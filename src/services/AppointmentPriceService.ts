import { appointmentChargeable } from '@/config/payment';
import { makeSessionPriceSnapshot, type BillingCoverage } from '@/config/monthly-billing';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';
import { AppointmentPlanService } from './AppointmentPlanService';
import { PatientHealthPlanService } from './PatientHealthPlanService';

export type AppointmentPriceOption = { key: string; label: string; amountCents: number; clinicSessionPriceCents: number | null };
export type AppointmentPriceSaved = { revision: number; label: string; amountCents: number; clinicSessionPriceCents: number | null };
export type AppointmentPriceView = { serviceId: string; patientId: string; options: AppointmentPriceOption[]; saved: AppointmentPriceSaved | null; latestRevision: number | null; needsReview: boolean;
    /** Option the patient's registered plan points to: the plan, or particular when the Recepção confirmed it. */
    suggestedKey: string | null };

type AppointmentRow = { id: string; lead_id: string | null; service_id: string; status: string; attendance: string | null; no_show_chargeable: boolean | null; cancel_charged: boolean | null; change_kind: string | null; provider: string };
type PriceRow = { revision: number; lead_id: string; service_id: string; coverage_kind: string; plan_name: string | null; amount_cents: number; clinic_session_price_cents: number | null };

/** A plan charged at booking needs the price before the session happens. */
async function chargedAtBooking(organizationId: string, leadId: string): Promise<boolean> {
    const db = createAdminClient();
    const assigned = await db.from('patient_payment_policies').select('policy_id').eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle();
    if (assigned.error || !assigned.data) return false;
    const plan = await db.from('payment_policies').select('trigger_kind,active').eq('organization_id', organizationId).eq('id', assigned.data.policy_id).maybeSingle();
    return !plan.error && plan.data?.active === true && plan.data.trigger_kind === 'booking';
}

/** Server-only access: caller must verify permission, and every query is tenant-scoped. */
export class AppointmentPriceService {
    /** Complete, tenant-scoped data for an authorized patient data export. */
    static async exportForLead(organizationId: string, leadId: string): Promise<unknown[]> {
        const db = createAdminClient();
        const rows: unknown[] = [];
        for (let from = 0; from < 50_000; from += 1000) {
            const { data, error } = await db.from('appointment_price_snapshots')
                .select('appointment_id,service_id,service_name,coverage_kind,plan_name,amount_cents,clinic_session_price_cents,recorded_at')
                .eq('organization_id', organizationId).eq('lead_id', leadId).order('revision', { ascending: true }).range(from, from + 999);
            if (error || !data) throw new Error('PRICE_EXPORT_FAILED');
            rows.push(...data);
            if (data.length < 1000) return rows;
        }
        throw new Error('PRICE_EXPORT_TOO_LARGE');
    }

    private static async load(organizationId: string, appointmentId: string): Promise<{ view: AppointmentPriceView; rawSettings: unknown }> {
        const db = createAdminClient();
        const { data, error } = await db.from('appointments').select('id,lead_id,service_id,status,attendance,no_show_chargeable,cancel_charged,change_kind,provider')
            .eq('organization_id', organizationId).eq('id', appointmentId).maybeSingle();
        const appointment = data as AppointmentRow | null;
        if (error || !appointment || appointment.provider !== 'crm' || !appointment.lead_id) throw new Error('APPOINTMENT_NOT_ELIGIBLE');
        if (!appointmentChargeable(appointment.status, appointment.attendance === 'no_show' && appointment.no_show_chargeable !== true ? null : appointment.attendance, appointment.cancel_charged, appointment.change_kind)
            && !(appointment.status === 'confirmed' && appointment.attendance === null && await chargedAtBooking(organizationId, appointment.lead_id))) {
            throw new Error('APPOINTMENT_NOT_ELIGIBLE');
        }
        const [settingsResult, latestResult] = await Promise.all([
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle(),
            db.from('appointment_price_snapshots').select('revision,lead_id,service_id,coverage_kind,plan_name,amount_cents,clinic_session_price_cents')
                .eq('organization_id', organizationId).eq('appointment_id', appointmentId).order('revision', { ascending: false }).limit(1).maybeSingle(),
        ]);
        if (settingsResult.error || latestResult.error) throw new Error('PRICE_UNAVAILABLE');
        const settings = sanitizeSchedulingSettings(settingsResult.data?.value);
        const service = settings.services.find((item) => item.id === appointment.service_id) ?? null;
        const options: AppointmentPriceOption[] = [];
        const append = (key: string, label: string, coverage: BillingCoverage) => {
            const result = makeSessionPriceSnapshot(service, coverage, settings.healthPlans);
            if (result.ok) options.push({ key, label, amountCents: result.snapshot.amountCents, clinicSessionPriceCents: result.snapshot.clinicSessionPriceCents });
        };
        append('particular', 'Particular', { kind: 'particular' });
        for (const plan of settings.healthPlans) append(`plan:${plan.id}`, plan.name, { kind: 'plan', planId: plan.id });
        const latest = latestResult.data as PriceRow | null;
        const clinicSessionPriceCents = latest?.clinic_session_price_cents == null ? null : Number(latest.clinic_session_price_cents);
        if (latest && (!Number.isSafeInteger(latest.revision) || !Number.isSafeInteger(latest.amount_cents)
            || (clinicSessionPriceCents !== null && !Number.isSafeInteger(clinicSessionPriceCents))
            || latest.amount_cents < 0 || (latest.coverage_kind !== 'particular' && (latest.coverage_kind !== 'plan' || !latest.plan_name)))) {
            throw new Error('PRICE_UNAVAILABLE');
        }
        const needsReview = Boolean(latest && (latest.lead_id !== appointment.lead_id || latest.service_id !== appointment.service_id));
        const suggestedKey = await AppointmentPriceService.suggestedKey(organizationId, appointmentId, appointment.lead_id, options.map((item) => item.key));
        return { rawSettings: settingsResult.data?.value ?? null, view: {
            serviceId: appointment.service_id, patientId: appointment.lead_id, options, latestRevision: latest?.revision ?? null, needsReview, suggestedKey,
            saved: latest && !needsReview ? { revision: latest.revision, label: latest.coverage_kind === 'particular' ? 'Particular' : latest.plan_name!, amountCents: latest.amount_cents, clinicSessionPriceCents } : null,
        } };
    }

    /** The registered plan of the patient (or particular, once confirmed) as the starting choice; null when there is none. */
    private static async suggestedKey(organizationId: string, appointmentId: string, leadId: string, keys: string[]): Promise<string | null> {
        try {
            const patientPlan = await PatientHealthPlanService.facts(organizationId, leadId);
            if (!patientPlan) return null;
            const planView = await AppointmentPlanService.view(organizationId, appointmentId).catch(() => null);
            const key = planView?.particular ? 'particular' : `plan:${patientPlan.planId}`;
            return keys.includes(key) ? key : null;
        } catch {
            return null;
        }
    }

    static async view(organizationId: string, appointmentId: string): Promise<AppointmentPriceView> {
        return (await AppointmentPriceService.load(organizationId, appointmentId)).view;
    }

    static async record(organizationId: string, appointmentId: string, userId: string, key: unknown, amountCents: unknown, clinicSessionPriceCents: unknown, expectedRevision: unknown, expectedServiceId: unknown, expectedPatientId: unknown): Promise<void> {
        if (typeof key !== 'string' || typeof expectedServiceId !== 'string' || typeof expectedPatientId !== 'string' || !Number.isSafeInteger(amountCents)
            || (clinicSessionPriceCents !== null && !Number.isSafeInteger(clinicSessionPriceCents))
            || (expectedRevision !== null && (!Number.isSafeInteger(expectedRevision) || (expectedRevision as number) < 1))) {
            throw new Error('INVALID_PRICE');
        }
        const { view, rawSettings } = await AppointmentPriceService.load(organizationId, appointmentId);
        if (view.serviceId !== expectedServiceId || view.patientId !== expectedPatientId) throw new Error('STALE_APPOINTMENT_PRICE');
        const option = view.options.find((item) => item.key === key);
        if (!option || option.amountCents !== amountCents || option.clinicSessionPriceCents !== clinicSessionPriceCents) throw new Error('PRICE_CHANGED');
        // Also check early for a helpful error; the RPC repeats it under a row lock.
        if (view.latestRevision !== expectedRevision) throw new Error('STALE_APPOINTMENT_PRICE');
        const db = createAdminClient();
        const planId = key.startsWith('plan:') ? key.slice(5) : null;
        const { error } = await db.rpc('record_appointment_price_snapshot', {
            p_organization_id: organizationId, p_appointment_id: appointmentId, p_lead_id: view.patientId, p_expected_revision: expectedRevision,
            p_service_id: view.serviceId, p_coverage_kind: planId ? 'plan' : 'particular',
            p_plan_id: planId, p_plan_name: planId ? option.label : null, p_amount_cents: amountCents,
            p_clinic_session_price_cents: clinicSessionPriceCents, p_recorded_by: userId,
            p_expected_settings: rawSettings,
        });
        if (error) throw new Error(error.message?.includes('STALE_APPOINTMENT_PRICE') || error.message?.includes('PRICE_SETTINGS_CHANGED') ? 'STALE_APPOINTMENT_PRICE' : 'PRICE_SAVE_FAILED');
    }
}
