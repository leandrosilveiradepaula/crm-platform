import { createAdminClient } from '@/lib/supabase/admin';
import { PLAN_PENDENCY_LABELS, evaluatePlanRules, isParticularDecision, isParticularReason, type ParticularReason } from '@/config/health-plan-rules';
import { PATIENT_PLAN_LIMITS, type AppointmentPlanView } from '@/config/patient-health-plan';
import { zonedParts, zonedTimeToUtc } from '@/config/scheduling';
import { PatientHealthPlanService } from './PatientHealthPlanService';
import { PatientReferralService } from './PatientReferralService';
import { SchedulingService } from './SchedulingService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pad = (value: number) => String(value).padStart(2, '0');

type AppointmentRow = { id: string; lead_id: string | null; service_id: string; starts_at: string; status: string; attendance: string | null; provider: string };

/**
 * The plan rules of one appointment: what is missing (card, password, token, referral, plan start date)
 * and what the Recepção must decide (monthly limit reached, waiting period). Server-only; callers check `leads:edit`.
 */
export class AppointmentPlanService {
    private static async appointment(organizationId: string, appointmentId: string): Promise<AppointmentRow> {
        if (!UUID.test(appointmentId)) throw new Error('Consulta inválida.');
        const { data, error } = await createAdminClient().from('appointments').select('id,lead_id,service_id,starts_at,status,attendance,provider')
            .eq('organization_id', organizationId).eq('id', appointmentId).maybeSingle();
        const row = data as AppointmentRow | null;
        if (error || !row || row.provider !== 'crm' || !row.lead_id || row.status !== 'confirmed') throw new Error('Esta consulta não usa as regras do plano.');
        return row;
    }

    /** Where this session falls among the plan sessions the patient has in the month (cancelled, missed and particular ones do not count). */
    private static async sessionNumber(organizationId: string, appointment: AppointmentRow, timeZone: string): Promise<number> {
        const at = Date.parse(appointment.starts_at);
        const local = zonedParts(at, timeZone);
        const from = new Date(zonedTimeToUtc(local.year, local.month, 1, 0, 0, timeZone)).toISOString();
        const nextYear = local.month === 12 ? local.year + 1 : local.year;
        const to = new Date(zonedTimeToUtc(nextYear, local.month === 12 ? 1 : local.month + 1, 1, 0, 0, timeZone)).toISOString();
        const db = createAdminClient();
        const { data, error } = await db.from('appointments').select('id,starts_at,attendance').eq('organization_id', organizationId).eq('lead_id', appointment.lead_id!)
            .eq('provider', 'crm').eq('status', 'confirmed').gte('starts_at', from).lt('starts_at', to).limit(500);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível contar as sessões do mês.');
        const sessions = (data as Array<{ id: string; starts_at: string; attendance: string | null }>).filter((row) => row.attendance !== 'no_show');
        const ids = sessions.map((row) => row.id);
        const { data: overrides, error: overrideError } = ids.length
            ? await db.from('appointment_plan_authorizations').select('appointment_id,particular_reason').eq('organization_id', organizationId).in('appointment_id', ids)
            : { data: [], error: null };
        if (overrideError || !Array.isArray(overrides)) throw new Error('Não foi possível contar as sessões do mês.');
        const particular = new Set((overrides as Array<{ appointment_id: string; particular_reason: string | null }>).filter((row) => row.particular_reason).map((row) => row.appointment_id));
        const counted = sessions.filter((row) => !particular.has(row.id) || row.id === appointment.id)
            .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
        const index = counted.findIndex((row) => row.id === appointment.id);
        return index < 0 ? counted.length + 1 : index + 1;
    }

    /** Null when the patient has no plan registered (the appointment is particular). */
    static async view(organizationId: string, appointmentId: string): Promise<AppointmentPlanView | null> {
        const appointment = await AppointmentPlanService.appointment(organizationId, appointmentId);
        const leadId = appointment.lead_id!;
        const [patientPlan, settings] = await Promise.all([PatientHealthPlanService.facts(organizationId, leadId), SchedulingService.settings(organizationId)]);
        if (!patientPlan) return null;
        const plan = settings.healthPlans.find((item) => item.id === patientPlan.planId);
        if (!plan) return null;
        const db = createAdminClient();
        const [{ data: auth }, hasReferral, sessionNumber] = await Promise.all([
            db.from('appointment_plan_authorizations').select('token,particular_reason').eq('organization_id', organizationId).eq('appointment_id', appointmentId).maybeSingle(),
            plan.requiresReferral ? PatientReferralService.hasConfirmed(organizationId, leadId) : Promise.resolve(true),
            AppointmentPlanService.sessionNumber(organizationId, appointment, settings.timeZone),
        ]);
        const row = auth as { token: string | null; particular_reason: string | null } | null;
        const local = zonedParts(Date.parse(appointment.starts_at), settings.timeZone);
        const result = evaluatePlanRules({
            plan, serviceId: appointment.service_id, date: `${local.year}-${pad(local.month)}-${pad(local.day)}`, patient: patientPlan.facts,
            hasReferral, hasToken: Boolean(row?.token), sessionNumber, particularReason: isParticularReason(row?.particular_reason) ? row!.particular_reason as ParticularReason : null,
        });
        return {
            appointmentId, leadId, planName: plan.name,
            pendencies: result.pendencies.map((key) => ({ key, label: PLAN_PENDENCY_LABELS[key], decision: isParticularDecision(key) })),
            particular: result.particular && isParticularReason(row?.particular_reason) ? row!.particular_reason as ParticularReason : null,
            token: row?.token ?? null, requiresToken: plan.requiresToken === true, sessionNumber, monthlyLimit: plan.monthlySessionLimit ?? null, waitingUntil: result.waitingUntil,
        };
    }

    static async recordToken(organizationId: string, userId: string, appointmentId: string, token: unknown): Promise<void> {
        const appointment = await AppointmentPlanService.appointment(organizationId, appointmentId);
        const clean = typeof token === 'string' ? token.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, PATIENT_PLAN_LIMITS.token) : '';
        const now = new Date().toISOString();
        const { error } = await createAdminClient().from('appointment_plan_authorizations').upsert({
            organization_id: organizationId, appointment_id: appointment.id, token: clean || null,
            token_recorded_by: clean ? userId : null, token_recorded_at: clean ? now : null, updated_at: now,
        }, { onConflict: 'organization_id,appointment_id' });
        if (error) throw new Error('Não foi possível registrar o token.');
    }

    /** The Recepção confirms that this session is attended as particular because the limit was reached or the patient is in carência. */
    static async confirmParticular(organizationId: string, userId: string, appointmentId: string, reason: unknown): Promise<void> {
        if (!isParticularReason(reason)) throw new Error('Motivo inválido.');
        const view = await AppointmentPlanService.view(organizationId, appointmentId);
        if (!view || !view.pendencies.some((item) => item.key === reason)) throw new Error('Esta consulta não está nessa situação. Atualize a tela.');
        const now = new Date().toISOString();
        const { error } = await createAdminClient().from('appointment_plan_authorizations').upsert({
            organization_id: organizationId, appointment_id: appointmentId, particular_reason: reason,
            particular_confirmed_by: userId, particular_confirmed_at: now, updated_at: now,
        }, { onConflict: 'organization_id,appointment_id' });
        if (error) throw new Error('Não foi possível confirmar o atendimento particular.');
    }

    static async clearParticular(organizationId: string, appointmentId: string): Promise<void> {
        await AppointmentPlanService.appointment(organizationId, appointmentId);
        const { error } = await createAdminClient().from('appointment_plan_authorizations').update({
            particular_reason: null, particular_confirmed_by: null, particular_confirmed_at: null, updated_at: new Date().toISOString(),
        }).eq('organization_id', organizationId).eq('appointment_id', appointmentId);
        if (error) throw new Error('Não foi possível desfazer a confirmação.');
    }
}
