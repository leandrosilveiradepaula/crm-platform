import { createAdminClient } from '@/lib/supabase/admin';
import { batchTotals, receivableStatus, totalsByPlan, type PlanBatch, type PlanReceivableRow, type PlanReceivableTotals } from '@/config/plan-receivables';
import { zonedParts, zonedTimeToUtc } from '@/config/scheduling';
import { SchedulingService } from './SchedulingService';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SESSIONS = 2000;
const MAX_BATCHES = 30;
const BATCH_ERRORS: Array<[RegExp, string]> = [
    [/PLAN_BATCH_SESSION_ALREADY_SENT/, 'Uma das sessões já foi enviada ou respondida. Atualize a página.'],
    [/PLAN_BATCH_SESSION_NOT_ELIGIBLE/, 'Só entram no malote sessões realizadas deste plano, com o valor registrado. Atualize a página.'],
    [/PLAN_BATCH_HAS_SETTLEMENTS/, 'Desfaça as baixas das sessões antes de excluir o malote.'],
    [/PLAN_SETTLEMENT_NOT_IN_BATCH/, 'Envie a sessão em um malote antes de registrar o retorno do plano.'],
    [/PLAN_SETTLEMENT_BEFORE_SENT/, 'A data do retorno não pode ser anterior ao envio do malote.'],
    [/PLAN_SETTLEMENT_NOT_PLAN_SESSION/, 'Só dá para baixar sessões com o valor do plano registrado.'],
];
const databaseError = (message: string, fallback: string) => new Error(BATCH_ERRORS.find(([code]) => code.test(message))?.[1] ?? fallback);
const csvCell = (value: string) => `"${(/^[\u0000-\u0020]*[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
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
        const [snapshots, settlements, auths, patientPlans, leads, batchItems] = await Promise.all([
            read<{ appointment_id: string; revision: number; coverage_kind: string; plan_id: string | null; plan_name: string | null; clinic_session_price_cents: number | string | null }>(
                'appointment_price_snapshots', 'appointment_id,revision,coverage_kind,plan_id,plan_name,clinic_session_price_cents', 'appointment_id', appointmentIds, { column: 'revision', ascending: false }),
            read<{ appointment_id: string; status: 'paid' | 'denied'; received_cents: number | null; reason: string | null; settled_on: string }>(
                'appointment_plan_settlements', 'appointment_id,status,received_cents,reason,settled_on', 'appointment_id', appointmentIds),
            read<{ appointment_id: string; token: string | null; particular_reason: string | null }>('appointment_plan_authorizations', 'appointment_id,token,particular_reason', 'appointment_id', appointmentIds),
            read<{ lead_id: string; plan_id: string; plan_name: string }>('patient_health_plans', 'lead_id,plan_id,plan_name', 'lead_id', leadIds),
            read<{ id: string; contact_name: string | null; company: string | null }>('leads', 'id,contact_name,company', 'id', leadIds),
            read<{ appointment_id: string; batch_id: string }>('health_plan_batch_items', 'appointment_id,batch_id', 'appointment_id', appointmentIds),
        ]);
        const batches = await read<{ id: string; number: number; sent_on: string; protocol: string | null }>(
            'health_plan_batches', 'id,number,sent_on,protocol', 'id', [...new Set(batchItems.map((item) => item.batch_id))]);
        const batchById = new Map(batches.map((batch) => [batch.id, { id: batch.id, number: batch.number, sentOn: batch.sent_on, protocol: batch.protocol }]));
        const batchOf = new Map(batchItems.map((item) => [item.appointment_id, batchById.get(item.batch_id) ?? null]));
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
                batch: batchOf.get(appointment.id) ?? null,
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
        if (error) throw databaseError(error.message, 'Não foi possível registrar. Atualize a página e tente de novo.');
    }

    /** The latest batches, whatever the period on screen, with what was sent, paid and refused. */
    static async batches(organizationId: string, planId: string | null = null): Promise<PlanBatch[]> {
        const db = createAdminClient();
        let query = db.from('health_plan_batches').select('id,number,plan_name,sent_on,protocol').eq('organization_id', organizationId);
        if (planId) query = query.eq('plan_id', planId);
        const { data, error } = await query.order('number', { ascending: false }).limit(MAX_BATCHES);
        if (error || !Array.isArray(data)) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
        const list = data as Array<{ id: string; number: number; plan_name: string; sent_on: string; protocol: string | null }>;
        const items: Array<{ batch_id: string; appointment_id: string; expected_cents: number }> = [];
        // One batch holds at most 500 sessions, so each read stays under the response cap.
        for (const batch of list) {
            const read = await db.from('health_plan_batch_items').select('batch_id,appointment_id,expected_cents')
                .eq('organization_id', organizationId).eq('batch_id', batch.id);
            if (read.error || !Array.isArray(read.data)) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
            items.push(...(read.data as typeof items));
        }
        const settlements = new Map<string, { status: 'paid' | 'denied'; receivedCents: number | null }>();
        for (const part of chunks(items.map((item) => item.appointment_id))) {
            const read = await db.from('appointment_plan_settlements').select('appointment_id,status,received_cents')
                .eq('organization_id', organizationId).in('appointment_id', part);
            if (read.error || !Array.isArray(read.data)) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
            for (const row of read.data as Array<{ appointment_id: string; status: 'paid' | 'denied'; received_cents: number | null }>) {
                settlements.set(row.appointment_id, { status: row.status, receivedCents: row.received_cents });
            }
        }
        return list.map((batch) => ({
            id: batch.id, number: batch.number, planName: batch.plan_name, sentOn: batch.sent_on, protocol: batch.protocol,
            ...batchTotals(items.filter((item) => item.batch_id === batch.id)
                .map((item) => ({ expectedCents: item.expected_cents, settlement: settlements.get(item.appointment_id) ?? null }))),
        }));
    }

    static async createBatch(organizationId: string, userId: string, input: {
        planId: unknown; sentOn: unknown; protocol: unknown; appointmentIds: unknown;
    }): Promise<string> {
        const sentOn = validDate(input.sentOn);
        const ids = input.appointmentIds;
        const protocol = typeof input.protocol === 'string' ? input.protocol.replace(/\s+/g, ' ').trim() : '';
        const plan = typeof input.planId === 'string'
            ? (await SchedulingService.settings(organizationId)).healthPlans.find((item) => item.id === input.planId) : undefined;
        if (!plan || !sentOn || protocol.length > 80 || !Array.isArray(ids) || !ids.length || ids.length > 500
            || ids.some((id) => typeof id !== 'string' || !UUID.test(id))) {
            throw new Error('Escolha as sessões de um plano cadastrado e informe a data de envio.');
        }
        const { data, error } = await createAdminClient().rpc('create_health_plan_batch', {
            p_org: organizationId, p_actor: userId, p_plan_id: plan.id, p_plan_name: plan.name.slice(0, 80),
            p_sent_on: sentOn, p_protocol: protocol || null, p_appointments: ids,
        });
        if (error || typeof data !== 'string') throw databaseError(error?.message ?? '', 'Não foi possível montar o malote. Atualize a página e tente de novo.');
        return data;
    }

    static async deleteBatch(organizationId: string, userId: string, batchId: string): Promise<void> {
        if (!UUID.test(batchId)) throw new Error('Malote inválido.');
        const { error } = await createAdminClient().rpc('delete_health_plan_batch', { p_org: organizationId, p_actor: userId, p_batch: batchId });
        if (error) throw databaseError(error.message, 'Não foi possível excluir o malote. Atualize a página e tente de novo.');
    }

    /**
     * What goes to the plan: date, patient, card number, service, value and the session token.
     * The patient's plan password is never exported. Null when the batch is not of this organization.
     */
    static async batchCsv(organizationId: string, batchId: string): Promise<{ filename: string; csv: string } | null> {
        if (!UUID.test(batchId)) return null;
        const db = createAdminClient();
        const batch = await db.from('health_plan_batches').select('number,plan_id,sent_on').eq('organization_id', organizationId).eq('id', batchId).maybeSingle();
        if (batch.error) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
        if (!batch.data) return null;
        const { number, plan_id: planId, sent_on: sentOn } = batch.data as { number: number; plan_id: string; sent_on: string };
        const items = await db.from('health_plan_batch_items').select('appointment_id,expected_cents').eq('organization_id', organizationId).eq('batch_id', batchId);
        if (items.error || !Array.isArray(items.data)) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
        const sessions = items.data as Array<{ appointment_id: string; expected_cents: number }>;
        const read = async <T,>(table: string, columns: string, key: string, ids: string[]): Promise<T[]> => {
            const out: T[] = [];
            for (const part of chunks(ids)) {
                const { data, error } = await db.from(table).select(columns).eq('organization_id', organizationId).in(key, part);
                if (error || !Array.isArray(data)) throw new Error('PLAN_RECEIVABLES_UNAVAILABLE');
                out.push(...(data as T[]));
            }
            return out;
        };
        const ids = sessions.map((item) => item.appointment_id);
        const appointments = await read<{ id: string; lead_id: string; service_name: string; starts_at: string }>('appointments', 'id,lead_id,service_name,starts_at', 'id', ids);
        const leadIds = [...new Set(appointments.map((row) => row.lead_id))];
        const [auths, cards, leads, settings] = await Promise.all([
            read<{ appointment_id: string; token: string | null }>('appointment_plan_authorizations', 'appointment_id,token', 'appointment_id', ids),
            read<{ lead_id: string; plan_id: string; card_number: string | null }>('patient_health_plans', 'lead_id,plan_id,card_number', 'lead_id', leadIds),
            read<{ id: string; contact_name: string | null; company: string | null }>('leads', 'id,contact_name,company', 'id', leadIds),
            SchedulingService.settings(organizationId),
        ]);
        const value = new Map(sessions.map((item) => [item.appointment_id, item.expected_cents]));
        const token = new Map(auths.map((row) => [row.appointment_id, row.token]));
        const card = new Map(cards.filter((row) => row.plan_id === planId).map((row) => [row.lead_id, row.card_number]));
        const names = new Map(leads.map((row) => [row.id, row.contact_name?.trim() || row.company?.trim() || 'Paciente']));
        const date = new Intl.DateTimeFormat('pt-BR', { timeZone: settings.timeZone, dateStyle: 'short' });
        const lines = [['Data', 'Paciente', 'Carteirinha', 'Serviço', 'Valor (R$)', 'Token'].map(csvCell).join(';')];
        for (const row of appointments.sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
            lines.push([
                date.format(new Date(row.starts_at)), names.get(row.lead_id) ?? 'Paciente', card.get(row.lead_id) ?? '', row.service_name,
                ((value.get(row.id) ?? 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), token.get(row.id) ?? '',
            ].map(csvCell).join(';'));
        }
        return { filename: `malote-${number}-${sentOn}.csv`, csv: `\uFEFF${lines.join('\r\n')}\r\n` };
    }

    static async clear(organizationId: string, userId: string, appointmentId: string): Promise<void> {
        if (!UUID.test(appointmentId)) throw new Error('Consulta inválida.');
        const { error } = await createAdminClient().rpc('clear_plan_settlement', { p_org: organizationId, p_appointment: appointmentId, p_actor: userId });
        if (error) throw new Error('Não foi possível desfazer. Atualize a página e tente de novo.');
    }
}
