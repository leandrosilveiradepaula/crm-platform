import { createAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_PAYOUT_SETTINGS, payoutLineOf } from '@/config/professional-payouts';
import { zonedParts, zonedTimeToUtc } from '@/config/scheduling';
import { SchedulingService } from './SchedulingService';

const MAX_SESSIONS = 20_000;
const MAX_LISTED = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const chunks = <T,>(items: T[], size = 150): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

export type PriceSnapshot = { kind: string; amount: number | string; clinic: number | string | null };

/** The latest price snapshot of each appointment (the one the payout counts). */
export async function latestPriceSnapshots(organizationId: string, appointmentIds: string[]): Promise<Map<string, PriceSnapshot>> {
    const latest = new Map<string, PriceSnapshot>();
    for (const part of chunks(appointmentIds)) {
        const { data, error } = await createAdminClient().from('appointment_price_snapshots')
            .select('appointment_id,coverage_kind,amount_cents,clinic_session_price_cents').eq('organization_id', organizationId).in('appointment_id', part)
            .order('revision', { ascending: false });
        if (error || !Array.isArray(data)) throw new Error('PAYOUTS_PRICES_UNAVAILABLE');
        for (const snapshot of data as Array<{ appointment_id: string; coverage_kind: string; amount_cents: number | string; clinic_session_price_cents: number | string | null }>) {
            if (!latest.has(snapshot.appointment_id)) latest.set(snapshot.appointment_id, { kind: snapshot.coverage_kind, amount: snapshot.amount_cents, clinic: snapshot.clinic_session_price_cents });
        }
    }
    return latest;
}

/** An attended session that would enter a payout without a value (nothing registered, or a plan session without the plan's value). */
export interface UnpricedSession {
    appointmentId: string; startsAt: string; /** YYYY-MM-DD in the clinic's time zone. */ day: string; periodStart: string;
    professionalName: string; serviceName: string; patientName: string; reason: 'no_price' | 'plan_without_value';
}

export interface UnpricedReport { sessions: UnpricedSession[]; total: number; timeZone: string; closingPeriodStart: string }

const monthStart = (year: number, month: number) => `${new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 7)}-01`;

/**
 * Attended sessions of the last month and of this one that have no value yet and are not in a payout: the
 * Financeiro can still register the value in the Agenda; once a payout is closed its values are frozen and a
 * session priced later stays out of it. Server-only; callers check `billing:view`.
 */
export class PayoutUnpricedService {
    /** Sessions of one month (YYYY-MM-01) still without value and without a payout of their professional. */
    static async forPeriod(organizationId: string, periodStart: string, limit = MAX_LISTED): Promise<UnpricedReport> {
        const scheduling = await SchedulingService.settings(organizationId);
        const year = Number(periodStart.slice(0, 4));
        const month = Number(periodStart.slice(5, 7));
        const next = new Date(Date.UTC(year, month, 1));
        const from = zonedTimeToUtc(year, month, 1, 0, 0, scheduling.timeZone);
        const until = zonedTimeToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, 1, 0, 0, scheduling.timeZone);
        const db = createAdminClient();
        const { data, error } = await db.from('appointments').select('id,professional_id,service_id,starts_at,lead_id,modality,place')
            .eq('organization_id', organizationId).eq('provider', 'crm').eq('status', 'confirmed').eq('attendance', 'attended')
            .gte('starts_at', new Date(from).toISOString()).lt('starts_at', new Date(until).toISOString()).order('starts_at', { ascending: true }).limit(MAX_SESSIONS + 1);
        if (error || !Array.isArray(data) || data.length > MAX_SESSIONS) throw new Error('PAYOUTS_SESSIONS_UNAVAILABLE');
        const sessions = data as Array<{ id: string; professional_id: string; service_id: string | null; starts_at: string; lead_id: string | null; modality: string | null; place: string | null }>;
        const empty = { sessions: [], total: 0, timeZone: scheduling.timeZone, closingPeriodStart: periodStart };
        if (!sessions.length) return empty;

        const { data: closed, error: closedError } = await db.from('professional_payouts').select('professional_id')
            .eq('organization_id', organizationId).eq('period_start', periodStart);
        if (closedError || !Array.isArray(closed)) throw new Error('PAYOUTS_UNAVAILABLE');
        const frozen = new Set((closed as Array<{ professional_id: string }>).map((row) => row.professional_id));
        const prices = await latestPriceSnapshots(organizationId, sessions.filter((row) => !frozen.has(row.professional_id)).map((row) => row.id));

        const serviceNames = new Map(scheduling.services.map((item) => [item.id, item.name]));
        const professionalNames = new Map(scheduling.professionals.map((item) => [item.id, item.name]));
        const open = sessions.flatMap((row) => {
            if (frozen.has(row.professional_id)) return [];
            const price = prices.get(row.id);
            const line = payoutLineOf(DEFAULT_PAYOUT_SETTINGS, {
                id: row.id, professionalId: row.professional_id, startsAt: row.starts_at, serviceId: row.service_id, serviceName: '', modality: row.modality, place: row.place,
            }, price);
            return line.baseCents === null ? [{ row, reason: (price?.kind === 'plan' ? 'plan_without_value' : 'no_price') as UnpricedSession['reason'] }] : [];
        });
        const listed = open.slice(0, limit);
        const leadIds = [...new Set(listed.map((item) => item.row.lead_id).filter((id): id is string => Boolean(id && UUID.test(id))))];
        const names = new Map<string, string>();
        for (const part of chunks(leadIds)) {
            const { data: leads } = await db.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', part);
            for (const lead of (leads ?? []) as Array<{ id: string; contact_name: string | null; company: string | null }>) names.set(lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Paciente');
        }
        return {
            total: open.length, timeZone: scheduling.timeZone, closingPeriodStart: periodStart,
            sessions: listed.map(({ row, reason }) => {
                const parts = zonedParts(Date.parse(row.starts_at), scheduling.timeZone);
                return {
                    appointmentId: row.id, startsAt: row.starts_at, periodStart,
                    day: `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`,
                    professionalName: professionalNames.get(row.professional_id) ?? 'Profissional', serviceName: (row.service_id && serviceNames.get(row.service_id)) || '',
                    patientName: (row.lead_id && names.get(row.lead_id)) || 'Paciente', reason,
                };
            }),
        };
    }

    /** The two months the Financeiro can still fix: the one that closes next and the one in progress. */
    static async report(organizationId: string, now = Date.now()): Promise<{ sessions: UnpricedSession[]; total: number; timeZone: string }> {
        const scheduling = await SchedulingService.settings(organizationId);
        const today = zonedParts(now, scheduling.timeZone);
        const current = monthStart(today.year, today.month);
        const previous = monthStart(today.year, today.month - 1);
        const [before, upcoming] = await Promise.all([PayoutUnpricedService.forPeriod(organizationId, previous), PayoutUnpricedService.forPeriod(organizationId, current)]);
        return { sessions: [...before.sessions, ...upcoming.sessions], total: before.total + upcoming.total, timeZone: scheduling.timeZone };
    }

    /** How many sessions of the month are still without value (used to keep the alert open or close it). */
    static async count(organizationId: string, periodStart: string): Promise<number> {
        return (await PayoutUnpricedService.forPeriod(organizationId, periodStart, 0)).total;
    }
}
