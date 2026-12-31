import { createAdminClient } from '@/lib/supabase/admin';
import { PLAN_PENDENCY_LABELS, currentReferral, evaluatePlanRules, isParticularDecision, isParticularReason, referralCountsFrom, referralUsedUp, sessionNumbers, type ParticularReason, type ReferralFact } from '@/config/health-plan-rules';
import { PATIENT_PLAN_LIMITS, type AppointmentPlanView, type PlanPendingItem } from '@/config/patient-health-plan';
import { zonedParts, zonedTimeToUtc } from '@/config/scheduling';
import { PatientHealthPlanService } from './PatientHealthPlanService';
import { PatientReferralService } from './PatientReferralService';
import { SchedulingService } from './SchedulingService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pad = (value: number) => String(value).padStart(2, '0');

const chunks = <T,>(items: T[], size = 150): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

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
        return AppointmentPlanService.positionBetween(organizationId, appointment, from, to);
    }

    /** Where this session falls among the patient's plan sessions since the referral began (cancelled, missed and particular ones do not count). */
    private static async positionSince(organizationId: string, appointment: AppointmentRow, countsFrom: string, timeZone: string): Promise<number> {
        const [year, month, day] = countsFrom.split('-').map(Number);
        const from = new Date(zonedTimeToUtc(year, month, day, 0, 0, timeZone)).toISOString();
        return AppointmentPlanService.positionBetween(organizationId, appointment, from, new Date(Date.parse(appointment.starts_at) + 1000).toISOString());
    }

    private static async positionBetween(organizationId: string, appointment: AppointmentRow, from: string, to: string): Promise<number> {
        const db = createAdminClient();
        const { data, error } = await db.from('appointments').select('id,starts_at,attendance').eq('organization_id', organizationId).eq('lead_id', appointment.lead_id!)
            .eq('provider', 'crm').eq('status', 'confirmed').gte('starts_at', from).lt('starts_at', to).order('starts_at', { ascending: true }).limit(1000);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível contar as sessões do mês.');
        const sessions = (data as Array<{ id: string; starts_at: string; attendance: string | null }>).filter((row) => row.attendance !== 'no_show');
        const ids = sessions.map((row) => row.id);
        const { data: overrides, error: overrideError } = ids.length
            ? await db.from('appointment_plan_authorizations').select('appointment_id,particular_reason').eq('organization_id', organizationId).in('appointment_id', ids)
            : { data: [], error: null };
        if (overrideError || !Array.isArray(overrides)) throw new Error('Não foi possível contar as sessões do mês.');
        const particular = new Set((overrides as Array<{ appointment_id: string; particular_reason: string | null }>).filter((row) => row.particular_reason).map((row) => row.appointment_id));
        const withThis = sessions.some((row) => row.id === appointment.id) ? sessions : [...sessions, { id: appointment.id, starts_at: appointment.starts_at, attendance: null }];
        return sessionNumbers(withThis.map((row) => ({ id: row.id, startsAt: row.starts_at })), particular).get(appointment.id) ?? 1;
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
        const [{ data: auth }, referrals, sessionNumber] = await Promise.all([
            db.from('appointment_plan_authorizations').select('token,particular_reason').eq('organization_id', organizationId).eq('appointment_id', appointmentId).maybeSingle(),
            plan.requiresReferral ? PatientReferralService.confirmedFacts(organizationId, leadId) : Promise.resolve([] as ReferralFact[]),
            AppointmentPlanService.sessionNumber(organizationId, appointment, settings.timeZone),
        ]);
        const row = auth as { token: string | null; particular_reason: string | null } | null;
        const local = zonedParts(Date.parse(appointment.starts_at), settings.timeZone);
        const date = `${local.year}-${pad(local.month)}-${pad(local.day)}`;
        const { current, expired } = currentReferral(referrals, date);
        const usedUp = current && current.sessionsAuthorized !== null
            ? referralUsedUp(current, await AppointmentPlanService.positionSince(organizationId, appointment, referralCountsFrom(current), settings.timeZone)) : false;
        const result = evaluatePlanRules({
            plan, serviceId: appointment.service_id, date, patient: patientPlan.facts,
            hasReferral: !plan.requiresReferral || referrals.length > 0, referralExpired: expired, referralUsedUp: usedUp, hasToken: Boolean(row?.token), sessionNumber, particularReason: isParticularReason(row?.particular_reason) ? row!.particular_reason as ParticularReason : null,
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

    /**
     * The sessions that would be past the quantity their referral authorizes. One extra read of the sessions of the
     * patients whose referral states a quantity, only when there is one.
     */
    private static async referralsUsedUp(
        organizationId: string, planned: Array<{ id: string; lead_id: string; starts_at: string }>, referralsByLead: Map<string, ReferralFact[]>, timeZone: string,
        read: <T,>(table: string, columns: string, key: string, ids: string[], extra?: (query: any) => any) => Promise<T[]>, // eslint-disable-line @typescript-eslint/no-explicit-any
    ): Promise<Set<string>> {
        const dateOf = (at: number) => { const p = zonedParts(at, timeZone); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
        const limited = new Map<string, string>(); // patient -> earliest day any quantity-limited referral starts counting
        for (const [leadId, items] of referralsByLead) {
            for (const item of items) if (item.sessionsAuthorized !== null) limited.set(leadId, [limited.get(leadId), referralCountsFrom(item)].filter(Boolean).sort()[0]!);
        }
        const leadIds = planned.map((row) => row.lead_id).filter((id, index, all) => limited.has(id) && all.indexOf(id) === index);
        if (!leadIds.length) return new Set();
        const earliest = [...limited.values()].sort()[0];
        const [year, month, day] = earliest.split('-').map(Number);
        const sessions = await read<{ id: string; lead_id: string; starts_at: string; attendance: string | null }>(
            'appointments', 'id,lead_id,starts_at,attendance', 'lead_id', leadIds,
            (query) => query.eq('provider', 'crm').eq('status', 'confirmed').gte('starts_at', new Date(zonedTimeToUtc(year, month, day, 0, 0, timeZone)).toISOString()).order('starts_at', { ascending: true }));
        const counted = sessions.filter((row) => row.attendance !== 'no_show');
        const overrides = await read<{ appointment_id: string; particular_reason: string | null }>('appointment_plan_authorizations', 'appointment_id,particular_reason', 'appointment_id', counted.map((row) => row.id));
        const particular = new Set(overrides.filter((row) => row.particular_reason).map((row) => row.appointment_id));
        const used = new Set<string>();
        for (const row of planned) {
            const { current } = currentReferral(referralsByLead.get(row.lead_id) ?? [], dateOf(Date.parse(row.starts_at)));
            if (!current || current.sessionsAuthorized === null) continue;
            const from = referralCountsFrom(current);
            const since = counted.filter((item) => item.lead_id === row.lead_id && dateOf(Date.parse(item.starts_at)) >= from && item.starts_at <= row.starts_at);
            const withThis = since.some((item) => item.id === row.id) ? since : [...since, { id: row.id, lead_id: row.lead_id, starts_at: row.starts_at, attendance: null }];
            const position = sessionNumbers(withThis.map((item) => ({ id: item.id, startsAt: item.starts_at })), particular).get(row.id) ?? 1;
            if (referralUsedUp(current, position)) used.add(row.id);
        }
        return used;
    }

    /**
     * Consultations from two weeks ago to thirty days ahead, of patients with a registered plan, that still have something to
     * settle (token, limit, carência, missing card or referral). One batch of queries, not one per consultation.
     */
    static async pendingList(organizationId: string): Promise<PlanPendingItem[]> {
        const settings = await SchedulingService.settings(organizationId);
        const timeZone = settings.timeZone;
        const now = Date.now();
        const day = 86_400_000;
        const windowFrom = now - 14 * day;
        const windowTo = now + 30 * day;
        const monthStart = (at: number) => { const p = zonedParts(at, timeZone); return zonedTimeToUtc(p.year, p.month, 1, 0, 0, timeZone); };
        const monthEnd = (at: number) => { const p = zonedParts(at, timeZone); return p.month === 12 ? zonedTimeToUtc(p.year + 1, 1, 1, 0, 0, timeZone) : zonedTimeToUtc(p.year, p.month + 1, 1, 0, 0, timeZone); };
        const db = createAdminClient();
        const { data: rows, error } = await db.from('appointments').select('id,lead_id,service_id,service_name,starts_at,attendance')
            .eq('organization_id', organizationId).eq('provider', 'crm').eq('status', 'confirmed').not('lead_id', 'is', null)
            .gte('starts_at', new Date(monthStart(windowFrom)).toISOString()).lt('starts_at', new Date(monthEnd(windowTo)).toISOString()).limit(3000);
        if (error || !Array.isArray(rows)) throw new Error('Não foi possível carregar as consultas.');
        type Row = { id: string; lead_id: string; service_id: string; service_name: string; starts_at: string; attendance: string | null };
        const appointments = (rows as Row[]).filter((row) => row.attendance !== 'no_show');
        const leadIds = [...new Set(appointments.map((row) => row.lead_id))];
        if (!leadIds.length) return [];

        const read = async <T,>(table: string, columns: string, key: string, ids: string[], extra?: (query: any) => any): Promise<T[]> => { // eslint-disable-line @typescript-eslint/no-explicit-any
            const out: T[] = [];
            for (const part of chunks(ids)) {
                let query = db.from(table).select(columns).eq('organization_id', organizationId).in(key, part);
                if (extra) query = extra(query);
                const { data, error: readError } = await query;
                if (readError || !Array.isArray(data)) throw new Error('Não foi possível carregar as pendências do plano.');
                out.push(...(data as T[]));
            }
            return out;
        };
        const plans = await read<{ lead_id: string; plan_id: string; card_number: string | null; plan_password: string | null; card_valid_until: string | null; started_on: string | null }>(
            'patient_health_plans', 'lead_id,plan_id,card_number,plan_password,card_valid_until,started_on', 'lead_id', leadIds);
        const planByLead = new Map(plans.map((row) => [row.lead_id, row]));
        const planned = appointments.filter((row) => planByLead.has(row.lead_id));
        if (!planned.length) return [];
        const plannedLeads = [...new Set(planned.map((row) => row.lead_id))];
        const [auths, referralsByLead, leads] = await Promise.all([
            read<{ appointment_id: string; token: string | null; particular_reason: string | null }>('appointment_plan_authorizations', 'appointment_id,token,particular_reason', 'appointment_id', planned.map((row) => row.id)),
            PatientReferralService.confirmedFactsForLeads(organizationId, plannedLeads),
            read<{ id: string; contact_name: string | null; company: string | null }>('leads', 'id,contact_name,company', 'id', plannedLeads),
        ]);
        const authByAppointment = new Map(auths.map((row) => [row.appointment_id, row]));
        const usedUpAt = await AppointmentPlanService.referralsUsedUp(organizationId, planned, referralsByLead, timeZone, read);
        const names = new Map(leads.map((row) => [row.id, row.contact_name?.trim() || row.company?.trim() || 'Paciente']));

        const groups = new Map<string, Row[]>();
        for (const row of planned) {
            const local = zonedParts(Date.parse(row.starts_at), timeZone);
            const key = `${row.lead_id}|${local.year}-${pad(local.month)}`;
            groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        const numbers = new Map<string, number>();
        for (const group of groups.values()) {
            const particular = new Set(group.filter((row) => authByAppointment.get(row.id)?.particular_reason).map((row) => row.id));
            for (const [appointmentId, number] of sessionNumbers(group.map((row) => ({ id: row.id, startsAt: row.starts_at })), particular)) numbers.set(appointmentId, number);
        }

        const items: PlanPendingItem[] = [];
        for (const row of planned) {
            const at = Date.parse(row.starts_at);
            if (at < windowFrom || at > windowTo) continue;
            const patient = planByLead.get(row.lead_id)!;
            const plan = settings.healthPlans.find((item) => item.id === patient.plan_id);
            if (!plan) continue;
            const auth = authByAppointment.get(row.id);
            const local = zonedParts(at, timeZone);
            const result = evaluatePlanRules({
                plan, serviceId: row.service_id, date: `${local.year}-${pad(local.month)}-${pad(local.day)}`,
                patient: { hasCard: Boolean(patient.card_number), hasPassword: Boolean(patient.plan_password), cardValidUntil: patient.card_valid_until, startedOn: patient.started_on },
                hasReferral: !plan.requiresReferral || (referralsByLead.get(row.lead_id)?.length ?? 0) > 0,
                referralExpired: currentReferral(referralsByLead.get(row.lead_id) ?? [], `${local.year}-${pad(local.month)}-${pad(local.day)}`).expired,
                referralUsedUp: usedUpAt.has(row.id), hasToken: Boolean(auth?.token), sessionNumber: numbers.get(row.id) ?? 1,
                particularReason: isParticularReason(auth?.particular_reason) ? auth!.particular_reason as ParticularReason : null,
            });
            if (!result.pendencies.length) continue;
            items.push({
                appointmentId: row.id, patientId: row.lead_id, patientName: names.get(row.lead_id) ?? 'Paciente', start: row.starts_at, serviceName: row.service_name, planName: plan.name,
                pendencies: result.pendencies.map((key) => ({ key, label: PLAN_PENDENCY_LABELS[key], decision: isParticularDecision(key) })),
            });
        }
        return items.sort((a, b) => a.start.localeCompare(b.start)).slice(0, 300);
    }
}
