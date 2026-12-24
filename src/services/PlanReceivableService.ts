import { createAdminClient } from '@/lib/supabase/admin';
import { receivableStatus, totalsByPlan, type PlanReceivableRow, type PlanReceivableTotals } from '@/config/plan-receivables';
import { zonedParts, zonedTimeToUtc } from '@/config/scheduling';
import { SchedulingService } from './SchedulingService';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SESSIONS = 2000;
const pad = (value: number) => String(value).padStart(2, '0');
const chunks = <T,>(items: T[], size = 150): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
const validDate = (value: unknown): string | null => {
    if (typeof value !== 'string' || !DATE.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
};

export interface PlanReceivableReport {
    from: string; to: string; planId: string | null; timeZone: string;
    plans: Array<{ id: string; name: string }>;
    rows: PlanReceivableRow[];
    totals: PlanReceivableTotals[];
}

/** What the health plans owe the clinic for performed sessions, from the recorded session prices. Server-only; callers check `billing:view`. */
export class PlanReceivableService {
    static async report(organizationId: string, input: { from: string; to: string; planId?: string | null }): Promise<PlanReceivableReport> {
        const from = validDate(input.from);
        const to = validDate(input.to);
        if (!from || !to || from > to || (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > 400) throw new Error('PLAN_RECEIVABLES_INVALID_RANGE');
        const settings = await SchedulingService.settings(organizationId);
        const timeZone = settings.timeZone;
        const start = (date: string) => zonedTimeToUtc(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)), 0, 0, timeZone);
        const after = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
        const db = createAdminClient();
        const { data, error } = await db.from('appointments').select('id,lead_id,service_name,starts_at,attendance,no_show_chargeable')
            .eq('organization_id', organizationId).eq('provider', 'crm').eq('status', 'confirmed').not('lead_id', 'is', null).in('attendance', ['attended', 'no_show'])
            .gte('starts_at', new Date(start(from)).toISOString()).lt('starts_at', new Date(start(after)).toISOString()).order('starts_at', { ascending: true }).limit(MAX_SESSIONS + 1);
        if (error || !Array.isArray(data)) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
        type Appointment = { id: string; lead_id: string; service_name: string; starts_at: string; attendance: string; no_show_chargeable: boolean | null };
        const appointments = (data as Appointment[]).filter((row) => row.attendance === 'attended' || row.no_show_chargeable === true);
        if (appointments.length > MAX_SESSIONS) throw new Error('PLAN_RECEIVABLES_TOO_LARGE');

        const read = async <T,>(table: string, columns: string, key: string, ids: string[], order?: { column: string; ascending: boolean }): Promise<T[]> => {
            const out: T[] = [];
            for (const part of chunks(ids)) {
                let query = db.from(table).select(columns).eq('organization_id', organizationId).in(key, part);
                if (order) query = query.order(order.column, { ascending: order.ascending });
                const { data: rows, error: readError } = await query;
                if (readError || !Array.isArray(rows)) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
                out.push(...(rows as T[]));
            }
            return out;
        };
        const appointmentIds = appointments.map((row) => row.id);
        const leadIds = [...new Set(appointments.map((row) => row.lead_id))];
        const [snapshots, settlements, auths, patientPlans, leads] = await Promise.all([
            read<{ appointment_id: string; revision: number; coverage_kind: string; plan_id: string | null; plan_name: string | null; clinic_session_price_cents: number | string | null }>(
                'appointment_price_snapshots', 'appointment_id,revision,coverage_kind,plan_id,plan_name,clinic_session_price_cents', 'appointment_id', appointmentIds, { column: 'revision', ascending: false }),
            read<{ appointment_id: string; status: 'paid' | 'denied'; received_cents: number | null; reason: string | null; settled_on: string }>(
                'appointment_plan_settlements', 'appointment_id,status,received_cents,reason,settled_on', 'appointment_id', appointmentIds),
            read<{ appointment_id: string; token: string | null; particular_reason: string | null }>('appointment_plan_authorizations', 'appointment_id,token,particular_reason', 'appointment_id', appointmentIds),
            read<{ lead_id: string; plan_id: string; plan_name: string }>('patient_health_plans', 'lead_id,plan_id,plan_name', 'lead_id', leadIds),
            read<{ id: string; contact_name: string | null; company: string | null }>('leads', 'id,contact_name,company', 'id', leadIds),
        ]);
        const latest = new Map<string, (typeof snapshots)[number]>();
        for (const snapshot of snapshots) if (!latest.has(snapshot.appointment_id)) latest.set(snapshot.appointment_id, snapshot);
        const settlementOf = new Map(settlements.map((row) => [row.appointment_id, row]));
        const authOf = new Map(auths.map((row) => [row.appointment_id, row]));
        const planOf = new Map(patientPlans.map((row) => [row.lead_id, row]));
        const names = new Map(leads.map((row) => [row.id, row.contact_name?.trim() || row.company?.trim() || 'Paciente']));
        const rulesOf = new Map(settings.healthPlans.map((plan) => [plan.id, plan]));
        const now = zonedParts(Date.now(), timeZone);
        const today = `${now.year}-${pad(now.month)}-${pad(now.day)}`;

        const rows: PlanReceivableRow[] = [];
        for (const appointment of appointments) {
            const auth = authOf.get(appointment.id);
            const snapshot = latest.get(appointment.id);
            let planId: string | null;
            let planName: string;
            let expectedCents: number | null;
            if (snapshot) {
                if (snapshot.coverage_kind !== 'plan') continue;
                planId = snapshot.plan_id;
                planName = rulesOf.get(snapshot.plan_id ?? '')?.name ?? snapshot.plan_name ?? 'Plano';
                const value = snapshot.clinic_session_price_cents;
                expectedCents = value === null || value === undefined ? null : Number(value);
            } else {
                const patientPlan = planOf.get(appointment.lead_id);
                if (!patientPlan || auth?.particular_reason) continue;
                planId = patientPlan.plan_id;
                planName = rulesOf.get(patientPlan.plan_id)?.name ?? patientPlan.plan_name;
                expectedCents = null;
            }
            if (input.planId && planId !== input.planId) continue;
            const rule = rulesOf.get(planId ?? '');
            const local = zonedParts(Date.parse(appointment.starts_at), timeZone);
            const date = `${local.year}-${pad(local.month)}-${pad(local.day)}`;
            const settlement = settlementOf.get(appointment.id) ?? null;
            rows.push({
                appointmentId: appointment.id, patientId: appointment.lead_id, patientName: names.get(appointment.lead_id) ?? 'Paciente', date, serviceName: appointment.service_name,
                planId, planName, expectedCents: expectedCents !== null && Number.isSafeInteger(expectedCents) ? expectedCents : null,
                receivedCents: settlement?.status === 'paid' ? settlement.received_cents : null,
                status: receivableStatus({ settlement, expectedCents: expectedCents !== null && Number.isSafeInteger(expectedCents) ? expectedCents : null, date, today, deadlineDays: rule?.paymentDeadlineDays ?? null }),
                reason: settlement?.reason ?? null, settledOn: settlement?.settled_on ?? null,
                tokenMissing: Boolean(rule?.requiresToken && !auth?.token && !auth?.particular_reason),
            });
        }
        return { from, to, planId: input.planId ?? null, timeZone, plans: settings.healthPlans.map((plan) => ({ id: plan.id, name: plan.name })), rows, totals: totalsByPlan(rows) };
    }

    static async settle(organizationId: string, userId: string, appointmentId: string, input: { status: unknown; receivedCents: unknown; reason: unknown; settledOn: unknown }): Promise<void> {
        const settledOn = validDate(input.settledOn);
        const received = input.receivedCents;
        if (!UUID.test(appointmentId) || !settledOn || (input.status !== 'paid' && input.status !== 'denied')
            || (input.status === 'paid' && (!Number.isSafeInteger(received) || (received as number) < 0 || (received as number) > 10_000_000))
            || (input.status === 'denied' && (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 200))) {
            throw new Error('Confira o valor, a data e o motivo da glosa.');
        }
        const { error } = await createAdminClient().rpc('record_plan_settlement', {
            p_org: organizationId, p_appointment: appointmentId, p_actor: userId, p_status: input.status,
            p_received_cents: input.status === 'paid' ? received : null, p_reason: input.status === 'denied' ? (input.reason as string).trim() : null, p_settled_on: settledOn,
        });
        if (error) throw new Error(/PLAN_SETTLEMENT_NOT_PLAN_SESSION/.test(error.message) ? 'Só dá para baixar sessões com o valor do plano registrado.' : 'Não foi possível registrar. Atualize a página e tente de novo.');
    }

    static async clear(organizationId: string, userId: string, appointmentId: string): Promise<void> {
        if (!UUID.test(appointmentId)) throw new Error('Consulta inválida.');
        const { error } = await createAdminClient().rpc('clear_plan_settlement', { p_org: organizationId, p_appointment: appointmentId, p_actor: userId });
        if (error) throw new Error('Não foi possível desfazer. Atualize a página e tente de novo.');
    }
}
