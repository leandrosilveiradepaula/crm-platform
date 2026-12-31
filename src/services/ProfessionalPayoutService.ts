import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveOrganizationBrand } from '@/config/brand';
import { OrganizationService } from '@/services/OrganizationService';
import { samePhone } from '@/lib/phone-match';
import {
    DEFAULT_PAYOUT_SETTINGS, MAX_PAYOUT_REMINDERS, PROFESSIONAL_PAYOUT_SETTINGS_KEY, addDays, closingDayFor, closingReached, payoutAlertText, payoutAmountCents,
    percentForSession, payoutLineOf, payoutPlaceOf, previousMonthStart, sanitizePayoutSettings, totalsByPayout,
    type PayoutAlertStatus, type PayoutCoverage, type PayoutPlace, type PayoutStatus, type ProfessionalPayoutSettings,
} from '@/config/professional-payouts';
import { zonedParts, zonedTimeToUtc, type SchedulingProfessional } from '@/config/scheduling';
import { payoutStatementMessages } from '@/lib/finance/payout-statement';
import { EvolutionService } from './EvolutionService';
import { sniffMime } from './PixReceiptService';
import { SchedulingService } from './SchedulingService';
import { AlertService } from './AlertService';
import { PayoutUnpricedService, latestPriceSnapshots, type UnpricedSession } from './PayoutUnpricedService';
import { WhatsAppService } from './WhatsAppService';

const BUCKET = 'professional-invoices';
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_SESSIONS = 20_000;
/** The Financeiro is warned this many days before the closing day. */
const UNPRICED_WARNING_DAYS = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIMES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const extension = (mime: string) => mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'pdf';
const chunks = <T,>(items: T[], size = 150): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

export interface PayoutRow {
    id: string; professionalId: string; professionalName: string; periodStart: string; sessions: number; unpriced: number;
    baseCents: number; percent: number; amountCents: number; status: PayoutStatus; alertStatus: PayoutAlertStatus;
    alertedAt: string | null; invoiceReceivedAt: string | null; hasInvoice: boolean; paidAt: string | null; paidNote: string | null;
    coverage: PayoutCoverage; invoiceDueOn: string | null; expectedPayOn: string | null; remindersCount: number;
    /** Already taken off `amountCents`: sessions the plan refused and the Financeiro decided to deduct. */
    deductionCents: number;
}

/** One line of the statement of a payout: a session with its date, service, place and money (no patient). */
export interface PayoutStatementLine {
    startsAt: string; serviceName: string; place: PayoutPlace;
    /** Null when the session had no registered value (it is not part of the total). */
    baseCents: number | null; percent: number | null; amountCents: number | null;
}
export interface PayoutStatement { payout: PayoutRow; clinicName: string; timeZone: string; lines: PayoutStatementLine[] }

/** A plan session the plan refused (glosa), with what the professional received for it and what the Financeiro decided. */
export interface GlosaItem {
    appointmentId: string; startsAt: string; patientName: string; professionalId: string; professionalName: string; serviceName: string;
    reason: string; payoutCents: number | null; decision: 'clinic_absorbs' | 'deduct' | null; deductCents: number; appliedCents: number; note: string | null;
}

type DbRow = {
    id: string; professional_id: string; professional_name: string; period_start: string; sessions_count: number; unpriced_count: number;
    base_cents: number | string; percent: number | string; amount_cents: number | string; status: PayoutStatus; alert_status: PayoutAlertStatus;
    alerted_at: string | null; invoice_path: string | null; invoice_received_at: string | null; paid_at: string | null; paid_note: string | null;
    coverage: PayoutCoverage; invoice_due_on: string | null; expected_pay_on: string | null; last_reminder_at: string | null; reminders_count: number; deduction_cents: number | string;
};
const COLUMNS = 'id,professional_id,professional_name,period_start,sessions_count,unpriced_count,base_cents,percent,amount_cents,status,alert_status,alerted_at,invoice_path,invoice_received_at,paid_at,paid_note,coverage,invoice_due_on,expected_pay_on,last_reminder_at,reminders_count,deduction_cents';
const toRow = (row: DbRow): PayoutRow => ({
    id: row.id, professionalId: row.professional_id, professionalName: row.professional_name, periodStart: row.period_start,
    sessions: row.sessions_count, unpriced: row.unpriced_count, baseCents: Number(row.base_cents), percent: Number(row.percent), amountCents: Number(row.amount_cents),
    status: row.status, alertStatus: row.alert_status, alertedAt: row.alerted_at, invoiceReceivedAt: row.invoice_received_at,
    hasInvoice: Boolean(row.invoice_path), paidAt: row.paid_at, paidNote: row.paid_note,
    coverage: row.coverage, invoiceDueOn: row.invoice_due_on, expectedPayOn: row.expected_pay_on, remindersCount: row.reminders_count, deductionCents: Number(row.deduction_cents),
});

/**
 * Repasse dos profissionais: monthly closing, WhatsApp alert, invoice received on WhatsApp, payment marked by the Financeiro.
 * Server-only; callers check `billing:view` (read) and `billing:confirm` (change).
 */
export class ProfessionalPayoutService {
    static async settings(organizationId: string): Promise<ProfessionalPayoutSettings> {
        const { data } = await createAdminClient().from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', PROFESSIONAL_PAYOUT_SETTINGS_KEY).maybeSingle();
        return data ? sanitizePayoutSettings((data as { value: unknown }).value) : DEFAULT_PAYOUT_SETTINGS;
    }

    static async saveSettings(organizationId: string, input: unknown): Promise<ProfessionalPayoutSettings> {
        const value = sanitizePayoutSettings(input);
        // Only professionals that exist keep a percentage.
        const scheduling = await SchedulingService.settings(organizationId);
        const known = new Set(scheduling.professionals.map((item) => item.id));
        value.percents = Object.fromEntries(Object.entries(value.percents).filter(([id]) => known.has(id)));
        const knownServices = new Set(scheduling.services.map((item) => item.id));
        value.servicePercents = Object.fromEntries(Object.entries(value.servicePercents).filter(([id]) => knownServices.has(id)));
        const { error } = await createAdminClient().from('app_settings').upsert({
            key: PROFESSIONAL_PAYOUT_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) throw new Error('Não foi possível salvar as regras de repasse.');
        return value;
    }

    static async report(organizationId: string): Promise<{ settings: ProfessionalPayoutSettings; professionals: Array<{ id: string; name: string; hasPhone: boolean }>; services: Array<{ id: string; name: string }>; rows: PayoutRow[]; glosas: GlosaItem[]; unpriced: { sessions: UnpricedSession[]; total: number } }> {
        const [settings, scheduling, { data, error }, glosas, unpriced] = await Promise.all([
            ProfessionalPayoutService.settings(organizationId),
            SchedulingService.settings(organizationId),
            createAdminClient().from('professional_payouts').select(COLUMNS).eq('organization_id', organizationId)
                .order('period_start', { ascending: false }).order('professional_name', { ascending: true }).order('coverage', { ascending: true }).limit(500),
            ProfessionalPayoutService.glosas(organizationId),
            // A failed read of this warning never hides the payouts themselves.
            PayoutUnpricedService.report(organizationId).catch(() => ({ sessions: [], total: 0 })),
        ]);
        if (error || !Array.isArray(data)) throw new Error('PAYOUTS_UNAVAILABLE');
        return {
            settings,
            professionals: scheduling.professionals.map((item) => ({ id: item.id, name: item.name, hasPhone: Boolean(item.phone.replace(/\D/g, '')) })),
            services: scheduling.services.map((item) => ({ id: item.id, name: item.name })),
            rows: (data as DbRow[]).map(toRow),
            glosas,
            unpriced: { sessions: unpriced.sessions, total: unpriced.total },
        };
    }

    /** What the professional receives for one plan session: the clinic's value of the plan times the professional's percentage. */
    private static sessionPayoutCents(settings: ProfessionalPayoutSettings, session: { professional_id: string; service_id: string | null; modality: string | null; place: string | null }, clinicCents: number | string | null): number | null {
        const value = clinicCents === null ? NaN : Number(clinicCents);
        if (!Number.isFinite(value) || value < 0) return null;
        return payoutAmountCents(value, percentForSession(settings, session.professional_id, session.service_id, payoutPlaceOf(session.modality, session.place)));
    }

    /** Plan sessions the plan refused and the professional was (or will be) paid for, newest first, with the decision taken. */
    static async glosas(organizationId: string): Promise<GlosaItem[]> {
        const db = createAdminClient();
        const { data: denied, error } = await db.from('appointment_plan_settlements').select('appointment_id,reason')
            .eq('organization_id', organizationId).eq('status', 'denied').order('recorded_at', { ascending: false }).limit(300);
        if (error || !Array.isArray(denied)) throw new Error('PAYOUTS_GLOSAS_UNAVAILABLE');
        const reasons = new Map((denied as Array<{ appointment_id: string; reason: string | null }>).map((row) => [row.appointment_id, row.reason ?? '']));
        const ids = Array.from(reasons.keys());
        if (!ids.length) return [];
        const settings = await ProfessionalPayoutService.settings(organizationId);
        const appointments: Array<{ id: string; lead_id: string | null; professional_id: string; professional_name: string; service_id: string | null; service_name: string; starts_at: string; modality: string | null; place: string | null }> = [];
        const prices = new Map<string, number | string | null>();
        const decisions = new Map<string, { decision: 'clinic_absorbs' | 'deduct'; deduct_cents: number | string; applied_cents: number | string; note: string | null }>();
        for (const part of chunks(ids)) {
            const [appts, snapshots, decided] = await Promise.all([
                db.from('appointments').select('id,lead_id,professional_id,professional_name,service_id,service_name,starts_at,modality,place')
                    .eq('organization_id', organizationId).eq('provider', 'crm').eq('status', 'confirmed').eq('attendance', 'attended').in('id', part),
                db.from('appointment_price_snapshots').select('appointment_id,clinic_session_price_cents').eq('organization_id', organizationId).in('appointment_id', part).order('revision', { ascending: false }),
                db.from('payout_glosa_decisions').select('appointment_id,decision,deduct_cents,applied_cents,note').eq('organization_id', organizationId).in('appointment_id', part),
            ]);
            if (appts.error || snapshots.error || decided.error) throw new Error('PAYOUTS_GLOSAS_UNAVAILABLE');
            appointments.push(...(appts.data ?? []) as typeof appointments);
            for (const row of (snapshots.data ?? []) as Array<{ appointment_id: string; clinic_session_price_cents: number | string | null }>) {
                if (!prices.has(row.appointment_id)) prices.set(row.appointment_id, row.clinic_session_price_cents);
            }
            for (const row of (decided.data ?? []) as Array<{ appointment_id: string; decision: 'clinic_absorbs' | 'deduct'; deduct_cents: number | string; applied_cents: number | string; note: string | null }>) decisions.set(row.appointment_id, row);
        }
        const names = new Map<string, string>();
        const leadIds = Array.from(new Set(appointments.map((row) => row.lead_id).filter((id): id is string => Boolean(id))));
        for (const part of chunks(leadIds)) {
            const { data: leads } = await db.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', part);
            for (const lead of (leads ?? []) as Array<{ id: string; contact_name: string | null; company: string | null }>) names.set(lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Paciente');
        }
        return appointments.sort((a, b) => b.starts_at.localeCompare(a.starts_at)).map((row) => {
            const decided = decisions.get(row.id);
            return {
                appointmentId: row.id, startsAt: row.starts_at, patientName: row.lead_id ? names.get(row.lead_id) ?? 'Paciente' : 'Paciente',
                professionalId: row.professional_id, professionalName: row.professional_name, serviceName: row.service_name, reason: reasons.get(row.id) ?? '',
                payoutCents: ProfessionalPayoutService.sessionPayoutCents(settings, row, prices.get(row.id) ?? null),
                decision: decided?.decision ?? null, deductCents: decided ? Number(decided.deduct_cents) : 0, appliedCents: decided ? Number(decided.applied_cents) : 0, note: decided?.note ?? null,
            };
        });
    }

    /**
     * The Financeiro's decision about a refused plan session: the clinic absorbs it, or what the professional received for it
     * (computed here, never taken from the screen) is deducted from the next payout. Can be changed until something was deducted.
     */
    static async decideGlosa(organizationId: string, userId: string, appointmentId: string, decision: unknown, note: unknown): Promise<void> {
        if (!UUID.test(appointmentId)) throw new Error('Consulta inválida.');
        if (decision !== 'clinic_absorbs' && decision !== 'deduct') throw new Error('Escolha uma decisão.');
        const clean = typeof note === 'string' ? note.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : '';
        let cents = 0;
        if (decision === 'deduct') {
            const item = (await ProfessionalPayoutService.glosas(organizationId)).find((entry) => entry.appointmentId === appointmentId);
            if (!item) throw new Error('Esta sessão não está na lista de glosas.');
            if (!item.payoutCents || item.payoutCents <= 0) throw new Error('Esta sessão não gerou valor de repasse para descontar.');
            cents = item.payoutCents;
        }
        const { error } = await createAdminClient().rpc('decide_payout_glosa', {
            p_org: organizationId, p_appointment: appointmentId, p_actor: userId, p_decision: decision, p_deduct_cents: cents, p_note: clean || null,
        });
        if (error) {
            if (/ALREADY_APPLIED/.test(error.message)) throw new Error('O desconto desta sessão já foi aplicado em um repasse.');
            if (/NOT_DENIED|NOT_FOUND/.test(error.message)) throw new Error('Esta sessão não está glosada ou não foi atendida.');
            throw new Error('Não foi possível registrar a decisão.');
        }
    }

    static async clearGlosa(organizationId: string, userId: string, appointmentId: string): Promise<void> {
        if (!UUID.test(appointmentId)) throw new Error('Consulta inválida.');
        const { data, error } = await createAdminClient().rpc('clear_payout_glosa', { p_org: organizationId, p_appointment: appointmentId, p_actor: userId });
        if (error) throw new Error('Não foi possível desfazer a decisão.');
        if (data !== true) throw new Error('Não há decisão para desfazer, ou o desconto já foi aplicado.');
    }

    /** Takes the pending glosa deductions off the payouts that are about to be announced (once per payout). */
    private static async applyDeductions(organizationId: string): Promise<void> {
        const { error } = await createAdminClient().rpc('apply_payout_deductions', { p_org: organizationId });
        if (error) throw new Error('PAYOUTS_DEDUCTIONS_FAILED');
    }

    /** The professional behind a phone, or null. */
    static async professionalFor(organizationId: string, phone: string): Promise<SchedulingProfessional | null> {
        const scheduling = await SchedulingService.settings(organizationId).catch(() => null);
        return scheduling?.professionals.find((item) => item.phone && samePhone(item.phone, phone)) ?? null;
    }

    /** Daily run: closes the previous month in every organization that turned the payouts on, then alerts. */
    static async runClosing(now = Date.now()): Promise<{ organizations: number; created: number; alerted: number; failed: number }> {
        const db = createAdminClient();
        const { data, error } = await db.from('app_settings').select('organization_id,value').eq('key', PROFESSIONAL_PAYOUT_SETTINGS_KEY).limit(5001);
        if (error || !Array.isArray(data) || data.length > 5000) throw new Error('PAYOUTS_SETTINGS_UNAVAILABLE');
        const total = { organizations: 0, created: 0, alerted: 0, failed: 0 };
        const blocked = await OrganizationService.blockedIds(now);
        for (const row of data as Array<{ organization_id: string; value: unknown }>) {
            if (blocked.has(row.organization_id)) continue;
            const settings = sanitizePayoutSettings(row.value);
            if (!settings.enabled) continue;
            total.organizations++;
            try {
                const result = await ProfessionalPayoutService.closeOrganization(row.organization_id, settings, now);
                total.created += result.created;
                total.alerted += result.alerted;
                await AlertService.reportBillingJob(row.organization_id, 'payout_closing', false);
            } catch {
                total.failed++;
                await AlertService.reportBillingJob(row.organization_id, 'payout_closing', true);
                console.error('[ProfessionalPayoutService] closing failed for one organization');
            }
        }
        return total;
    }

    static async closeOrganization(organizationId: string, settings: ProfessionalPayoutSettings, now = Date.now()): Promise<{ created: number; alerted: number }> {
        const scheduling = await SchedulingService.settings(organizationId);
        const today = zonedParts(now, scheduling.timeZone);
        const todayDate = `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
        // One closing day for every professional (own day for plan sessions when set); only the kinds whose day has arrived are created.
        const reached = new Set<string>();
        for (const professional of scheduling.professionals) {
            for (const coverage of ['particular', 'plan'] as const) {
                if (closingReached(closingDayFor(settings, coverage), today.day)) reached.add(`${professional.id}|${coverage}`);
            }
        }
        let created = 0;
        if (reached.size) {
            const periodStart = previousMonthStart(today.year, today.month);
            const from = zonedTimeToUtc(Number(periodStart.slice(0, 4)), Number(periodStart.slice(5, 7)), 1, 0, 0, scheduling.timeZone);
            const until = zonedTimeToUtc(today.year, today.month, 1, 0, 0, scheduling.timeZone);
            created = await ProfessionalPayoutService.createPeriod(organizationId, settings, scheduling.professionals, scheduling.services, periodStart, from, until, reached, addDays(todayDate, settings.invoiceDueDays));
        }
        await ProfessionalPayoutService.warnUnpriced(organizationId, settings, today);
        const alerted = await ProfessionalPayoutService.alertPending(organizationId, scheduling.professionals)
            + await ProfessionalPayoutService.remindPending(organizationId, settings, scheduling.professionals, now);
        return { created, alerted };
    }

    private static async createPeriod(organizationId: string, settings: ProfessionalPayoutSettings, professionals: SchedulingProfessional[], services: Array<{ id: string; name: string }>, periodStart: string, from: number, until: number, reached: Set<string>, invoiceDueOn: string): Promise<number> {
        const db = createAdminClient();
        const { data, error } = await db.from('appointments').select('id,professional_id,service_id,modality,place,starts_at')
            .eq('organization_id', organizationId).eq('provider', 'crm').eq('status', 'confirmed').eq('attendance', 'attended')
            .gte('starts_at', new Date(from).toISOString()).lt('starts_at', new Date(until).toISOString()).limit(MAX_SESSIONS + 1);
        if (error || !Array.isArray(data) || data.length > MAX_SESSIONS) throw new Error('PAYOUTS_SESSIONS_UNAVAILABLE');
        const sessions = data as Array<{ id: string; professional_id: string; service_id: string | null; modality: string | null; place: string | null; starts_at: string }>;
        if (!sessions.length) return 0;

        const latest = await latestPriceSnapshots(organizationId, sessions.map((row) => row.id));
        const serviceNames = new Map(services.map((item) => [item.id, item.name]));
        // One line per session (what the statement shows); the totals of a payout are the sum of its lines.
        const byKey = totalsByPayout(sessions.map((session) => payoutLineOf(settings, {
            id: session.id, professionalId: session.professional_id, startsAt: session.starts_at, serviceId: session.service_id,
            serviceName: (session.service_id && serviceNames.get(session.service_id)) || '', modality: session.modality, place: session.place,
        }, latest.get(session.id))));

        const records = [];
        const items = [];
        for (const professional of professionals) {
            for (const coverage of ['particular', 'plan'] as const) {
                const key = `${professional.id}|${coverage}`;
                const entry = byKey.get(key);
                if (!entry || !reached.has(key)) continue;
                // The percentage shown is the blended one (what the professional receives over the base).
                const percent = entry.baseCents > 0 ? Math.min(100, Math.round((entry.amountCents / entry.baseCents) * 10_000) / 100) : percentForSession(settings, professional.id, null, 'clinic');
                records.push({
                    professional_id: professional.id, professional_name: professional.name.slice(0, 120), period_start: periodStart, coverage,
                    sessions_count: entry.sessions, unpriced_count: entry.unpriced, base_cents: entry.baseCents, percent, amount_cents: entry.amountCents,
                    invoice_due_on: invoiceDueOn,
                });
                for (const line of entry.lines) {
                    items.push({
                        professional_id: professional.id, coverage, period_start: periodStart, appointment_id: line.appointmentId, starts_at: line.startsAt,
                        service_name: line.serviceName, place: line.place, base_cents: line.baseCents, percent: line.percent, amount_cents: line.amountCents,
                    });
                }
            }
        }
        if (!records.length) return 0;
        // The payouts and their lines go in together; periods already closed are kept as they were (values are frozen at the first closing).
        const { data: created, error: insertError } = await db.rpc('create_professional_payouts', { p_org: organizationId, p_payouts: records, p_items: items });
        if (insertError) throw new Error('PAYOUTS_CREATE_FAILED');
        return Number(created) || 0;
    }

    /** The statement of one payout: its frozen lines (no patient) with the totals the payout was closed with. */
    static async statement(organizationId: string, id: string): Promise<PayoutStatement | null> {
        if (!UUID.test(id)) throw new Error('Repasse inválido.');
        const db = createAdminClient();
        const { data: payout, error } = await db.from('professional_payouts').select(COLUMNS).eq('organization_id', organizationId).eq('id', id).maybeSingle();
        if (error) throw new Error('PAYOUTS_UNAVAILABLE');
        if (!payout) return null;
        const [{ data: lines, error: linesError }, scheduling, organization] = await Promise.all([
            db.from('professional_payout_items').select('starts_at,service_name,place,base_cents,percent,amount_cents')
                .eq('organization_id', organizationId).eq('payout_id', id).order('starts_at', { ascending: true }).limit(MAX_SESSIONS),
            SchedulingService.settings(organizationId),
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', 'organization').maybeSingle(),
        ]);
        if (linesError || !Array.isArray(lines)) throw new Error('PAYOUTS_UNAVAILABLE');
        return {
            payout: toRow(payout as DbRow),
            clinicName: resolveOrganizationBrand((organization.data as { value: unknown } | null)?.value as Parameters<typeof resolveOrganizationBrand>[0]).displayName,
            timeZone: scheduling.timeZone,
            lines: (lines as Array<{ starts_at: string; service_name: string; place: PayoutPlace; base_cents: number | string | null; percent: number | string | null; amount_cents: number | string | null }>).map((line) => ({
                startsAt: line.starts_at, serviceName: line.service_name, place: line.place,
                baseCents: line.base_cents === null ? null : Number(line.base_cents), percent: line.percent === null ? null : Number(line.percent), amountCents: line.amount_cents === null ? null : Number(line.amount_cents),
            })),
        };
    }

    /**
     * Before the closing day the Financeiro is warned once, and once more on the last day, about attended sessions of the
     * month about to close that still have no value: once the payout is closed its values are frozen. The alert closes
     * itself when the sessions are priced or the payout is created.
     */
    private static async warnUnpriced(organizationId: string, settings: ProfessionalPayoutSettings, today: { year: number; month: number; day: number }): Promise<void> {
        const closing = Math.min(closingDayFor(settings, 'particular'), closingDayFor(settings, 'plan'));
        const first = Math.max(1, closing - UNPRICED_WARNING_DAYS);
        if (today.day >= closing || (today.day !== first && today.day !== closing - 1)) return;
        const periodStart = previousMonthStart(today.year, today.month);
        const total = await PayoutUnpricedService.count(organizationId, periodStart);
        const ref = periodStart.slice(0, 7);
        if (total > 0) await AlertService.tryRaise(organizationId, 'payout_unpriced', { ref });
        else await AlertService.tryResolve(organizationId, 'payout_unpriced', [ref]);
    }

    private static async alertPending(organizationId: string, professionals: SchedulingProfessional[]): Promise<number> {
        // A payout is never announced before its deductions were taken off; on failure nothing is sent and the next run tries again.
        await ProfessionalPayoutService.applyDeductions(organizationId);
        const db = createAdminClient();
        const { data } = await db.from('professional_payouts').select(COLUMNS).eq('organization_id', organizationId)
            .eq('status', 'waiting_invoice').eq('alert_status', 'pending').gt('amount_cents', 0).limit(100);
        let sent = 0;
        for (const row of (data || []) as DbRow[]) {
            const outcome = await ProfessionalPayoutService.alertOne(organizationId, toRow(row), professionals.find((item) => item.id === row.professional_id) ?? null);
            if (outcome === 'sent') sent++;
        }
        return sent;
    }

    /** Repeats the alert while the invoice is missing: every `reminderEveryDays` days, at most MAX_PAYOUT_REMINDERS times. */
    private static async remindPending(organizationId: string, settings: ProfessionalPayoutSettings, professionals: SchedulingProfessional[], now: number): Promise<number> {
        if (settings.reminderEveryDays < 1) return 0;
        const { data } = await createAdminClient().from('professional_payouts').select(COLUMNS).eq('organization_id', organizationId)
            .eq('status', 'waiting_invoice').eq('alert_status', 'sent').gt('amount_cents', 0).lt('reminders_count', MAX_PAYOUT_REMINDERS).limit(100);
        let sent = 0;
        for (const row of (data || []) as DbRow[]) {
            const last = Math.max(Date.parse(row.alerted_at ?? '') || 0, Date.parse(row.last_reminder_at ?? '') || 0);
            if (!last || now - last < settings.reminderEveryDays * 86_400_000) continue;
            const outcome = await ProfessionalPayoutService.alertOne(organizationId, toRow(row), professionals.find((item) => item.id === row.professional_id) ?? null, true);
            if (outcome === 'sent') sent++;
        }
        return sent;
    }

    private static async alertOne(organizationId: string, row: PayoutRow, professional: SchedulingProfessional | null, reminder = false): Promise<PayoutAlertStatus> {
        let status: PayoutAlertStatus = 'no_phone';
        if (professional?.phone.replace(/\D/g, '')) {
            const result = await WhatsAppService.sendToProfessional(organizationId, professional, payoutAlertText({
                professionalName: row.professionalName, periodStart: row.periodStart, sessions: row.sessions, amountCents: row.amountCents, deductionCents: row.deductionCents,
                coverage: row.coverage, dueOn: row.invoiceDueOn, reminder,
            }));
            status = result.ok ? 'sent' : 'failed';
        }
        if (status !== 'sent') await AlertService.tryRaise(organizationId, 'payout_send_failed', { ref: row.id });
        const now = new Date().toISOString();
        const change = reminder
            // A reminder never changes how the first alert went; a failed one is tried again after the same interval.
            ? { last_reminder_at: now, ...(status === 'sent' ? { reminders_count: row.remindersCount + 1 } : {}) }
            : { alert_status: status, alerted_at: status === 'sent' ? now : null };
        await createAdminClient().from('professional_payouts').update(change)
            .eq('organization_id', organizationId).eq('id', row.id).eq('status', 'waiting_invoice');
        return status;
    }

    /** The Financeiro sends the statement of one payout to the professional's WhatsApp, as text (no patient on any line). */
    static async sendStatement(organizationId: string, id: string): Promise<void> {
        const statement = await ProfessionalPayoutService.statement(organizationId, id);
        if (!statement) throw new Error('Repasse não encontrado.');
        if (!statement.lines.length) throw new Error('Este repasse foi fechado antes do demonstrativo existir e não tem as sessões registradas.');
        const scheduling = await SchedulingService.settings(organizationId);
        const professional = scheduling.professionals.find((item) => item.id === statement.payout.professionalId);
        if (!professional?.phone.replace(/\D/g, '')) throw new Error('O profissional não tem WhatsApp cadastrado (Configurações → Agenda → Profissionais).');
        for (const text of payoutStatementMessages(statement)) {
            const result = await WhatsAppService.sendToProfessional(organizationId, professional, text);
            if (!result.ok) throw new Error(result.message);
        }
    }

    /** The team sends the alert again (it failed, or the professional lost it). */
    static async resendAlert(organizationId: string, id: string): Promise<PayoutAlertStatus> {
        if (!UUID.test(id)) throw new Error('Repasse inválido.');
        await ProfessionalPayoutService.applyDeductions(organizationId);
        const { data } = await createAdminClient().from('professional_payouts').select(COLUMNS).eq('organization_id', organizationId).eq('id', id).maybeSingle();
        const row = data as DbRow | null;
        if (!row || row.status !== 'waiting_invoice') throw new Error('Este repasse não está aguardando a nota.');
        if (Number(row.amount_cents) <= 0) throw new Error('O repasse está sem valor. Registre o valor das consultas antes de avisar.');
        const scheduling = await SchedulingService.settings(organizationId);
        return ProfessionalPayoutService.alertOne(organizationId, toRow(row), scheduling.professionals.find((item) => item.id === row.professional_id) ?? null);
    }

    /**
     * A file the professional sent on WhatsApp becomes the invoice of the oldest payout with a value awaiting one.
     * Returns the period, or null when nothing is waiting (the message then follows the normal path).
     */
    static async receiveInvoice(organizationId: string, professionalId: string, attachment: { id: string; mimeType: string; channel: 'whatsapp' | 'whatsapp_evolution' }, messageId: string): Promise<{ periodStart: string; expectedPayOn: string } | null> {
        const db = createAdminClient();
        const source = messageId.slice(0, 200);
        const { data: waiting } = await db.from('professional_payouts').select('id,period_start').eq('organization_id', organizationId)
            .eq('professional_id', professionalId).eq('status', 'waiting_invoice').gt('amount_cents', 0)
            .order('period_start', { ascending: true }).limit(1).maybeSingle();
        const target = waiting as { id: string; period_start: string } | null;
        if (!target || !MIMES.includes(attachment.mimeType)) return null;
        const file = attachment.channel === 'whatsapp_evolution'
            ? await EvolutionService.downloadMedia(organizationId, attachment.id, MAX_FILE_BYTES).catch(() => null)
            : await WhatsAppService.downloadMedia(organizationId, attachment.id, MAX_FILE_BYTES).catch(() => null);
        if (!file || !file.bytes.byteLength || file.bytes.byteLength > MAX_FILE_BYTES) return null;
        const mime = sniffMime(file.bytes);
        if (!mime || mime !== attachment.mimeType) return null;
        const path = `${organizationId}/${randomUUID()}.${extension(mime)}`;
        const stored = await db.storage.from(BUCKET).upload(path, file.bytes, { contentType: mime, upsert: false });
        if (stored.error) return null;
        const [settings, scheduling] = await Promise.all([ProfessionalPayoutService.settings(organizationId), SchedulingService.settings(organizationId)]);
        const received = Date.now();
        const day = zonedParts(received, scheduling.timeZone);
        const expectedPayOn = addDays(`${day.year}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`, settings.paymentDays);
        const { data: updated, error } = await db.from('professional_payouts').update({
            status: 'invoice_received', invoice_path: path, invoice_mime: mime, invoice_message_id: source, invoice_received_at: new Date(received).toISOString(), expected_pay_on: expectedPayOn,
        }).eq('organization_id', organizationId).eq('id', target.id).eq('status', 'waiting_invoice').select('id').maybeSingle();
        if (error || !updated) {
            await db.storage.from(BUCKET).remove([path]);
            return null;
        }
        return { periodStart: target.period_start, expectedPayOn };
    }

    /** Financeiro: checked the invoice and paid the professional. */
    static async markPaid(organizationId: string, userId: string, id: string, note: unknown): Promise<void> {
        if (!UUID.test(id)) throw new Error('Repasse inválido.');
        const text = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        const { data, error } = await createAdminClient().from('professional_payouts').update({
            status: 'paid', paid_at: new Date().toISOString(), paid_by: userId, paid_note: text || null,
        }).eq('organization_id', organizationId).eq('id', id).eq('status', 'invoice_received').select('id').maybeSingle();
        if (error || !data) throw new Error('Só dá para marcar como paga uma nota já recebida.');
    }

    /** Link to the invoice, valid for one minute. */
    static async invoiceUrl(organizationId: string, id: string): Promise<string> {
        if (!UUID.test(id)) throw new Error('Repasse inválido.');
        const db = createAdminClient();
        const { data } = await db.from('professional_payouts').select('invoice_path').eq('organization_id', organizationId).eq('id', id).maybeSingle();
        const path = (data as { invoice_path: string | null } | null)?.invoice_path;
        if (!path) throw new Error('Este repasse ainda não tem nota.');
        const signed = await db.storage.from(BUCKET).createSignedUrl(path, 60);
        if (signed.error || !signed.data?.signedUrl) throw new Error('Não foi possível abrir a nota.');
        return signed.data.signedUrl;
    }
}
