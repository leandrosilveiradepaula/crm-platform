import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { samePhone } from '@/lib/phone-match';
import {
    DEFAULT_PAYOUT_SETTINGS, PROFESSIONAL_PAYOUT_SETTINGS_KEY, closingReached, payoutAlertText, payoutAmountCents, percentFor, previousMonthStart,
    sanitizePayoutSettings, type PayoutAlertStatus, type PayoutStatus, type ProfessionalPayoutSettings,
} from '@/config/professional-payouts';
import { zonedParts, zonedTimeToUtc, type SchedulingProfessional } from '@/config/scheduling';
import { EvolutionService } from './EvolutionService';
import { sniffMime } from './PixReceiptService';
import { SchedulingService } from './SchedulingService';
import { WhatsAppService } from './WhatsAppService';

const BUCKET = 'professional-invoices';
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_SESSIONS = 20_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIMES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const extension = (mime: string) => mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'pdf';
const chunks = <T,>(items: T[], size = 150): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

export interface PayoutRow {
    id: string; professionalId: string; professionalName: string; periodStart: string; sessions: number; unpriced: number;
    baseCents: number; percent: number; amountCents: number; status: PayoutStatus; alertStatus: PayoutAlertStatus;
    alertedAt: string | null; invoiceReceivedAt: string | null; hasInvoice: boolean; paidAt: string | null; paidNote: string | null;
}

type DbRow = {
    id: string; professional_id: string; professional_name: string; period_start: string; sessions_count: number; unpriced_count: number;
    base_cents: number | string; percent: number | string; amount_cents: number | string; status: PayoutStatus; alert_status: PayoutAlertStatus;
    alerted_at: string | null; invoice_path: string | null; invoice_received_at: string | null; paid_at: string | null; paid_note: string | null;
};
const COLUMNS = 'id,professional_id,professional_name,period_start,sessions_count,unpriced_count,base_cents,percent,amount_cents,status,alert_status,alerted_at,invoice_path,invoice_received_at,paid_at,paid_note';
const toRow = (row: DbRow): PayoutRow => ({
    id: row.id, professionalId: row.professional_id, professionalName: row.professional_name, periodStart: row.period_start,
    sessions: row.sessions_count, unpriced: row.unpriced_count, baseCents: Number(row.base_cents), percent: Number(row.percent), amountCents: Number(row.amount_cents),
    status: row.status, alertStatus: row.alert_status, alertedAt: row.alerted_at, invoiceReceivedAt: row.invoice_received_at,
    hasInvoice: Boolean(row.invoice_path), paidAt: row.paid_at, paidNote: row.paid_note,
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
        const { error } = await createAdminClient().from('app_settings').upsert({
            key: PROFESSIONAL_PAYOUT_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) throw new Error('Não foi possível salvar as regras de repasse.');
        return value;
    }

    static async report(organizationId: string): Promise<{ settings: ProfessionalPayoutSettings; professionals: Array<{ id: string; name: string; hasPhone: boolean }>; rows: PayoutRow[] }> {
        const [settings, scheduling, { data, error }] = await Promise.all([
            ProfessionalPayoutService.settings(organizationId),
            SchedulingService.settings(organizationId),
            createAdminClient().from('professional_payouts').select(COLUMNS).eq('organization_id', organizationId)
                .order('period_start', { ascending: false }).order('professional_name', { ascending: true }).limit(500),
        ]);
        if (error || !Array.isArray(data)) throw new Error('PAYOUTS_UNAVAILABLE');
        return {
            settings,
            professionals: scheduling.professionals.map((item) => ({ id: item.id, name: item.name, hasPhone: Boolean(item.phone.replace(/\D/g, '')) })),
            rows: (data as DbRow[]).map(toRow),
        };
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
        for (const row of data as Array<{ organization_id: string; value: unknown }>) {
            const settings = sanitizePayoutSettings(row.value);
            if (!settings.enabled) continue;
            total.organizations++;
            try {
                const result = await ProfessionalPayoutService.closeOrganization(row.organization_id, settings, now);
                total.created += result.created;
                total.alerted += result.alerted;
            } catch {
                total.failed++;
                console.error('[ProfessionalPayoutService] closing failed for one organization');
            }
        }
        return total;
    }

    static async closeOrganization(organizationId: string, settings: ProfessionalPayoutSettings, now = Date.now()): Promise<{ created: number; alerted: number }> {
        const scheduling = await SchedulingService.settings(organizationId);
        const today = zonedParts(now, scheduling.timeZone);
        let created = 0;
        if (closingReached(settings, today.day)) {
            const periodStart = previousMonthStart(today.year, today.month);
            const from = zonedTimeToUtc(Number(periodStart.slice(0, 4)), Number(periodStart.slice(5, 7)), 1, 0, 0, scheduling.timeZone);
            const until = zonedTimeToUtc(today.year, today.month, 1, 0, 0, scheduling.timeZone);
            created = await ProfessionalPayoutService.createPeriod(organizationId, settings, scheduling.professionals, periodStart, from, until);
        }
        const alerted = await ProfessionalPayoutService.alertPending(organizationId, scheduling.professionals);
        return { created, alerted };
    }

    private static async createPeriod(organizationId: string, settings: ProfessionalPayoutSettings, professionals: SchedulingProfessional[], periodStart: string, from: number, until: number): Promise<number> {
        const db = createAdminClient();
        const { data, error } = await db.from('appointments').select('id,professional_id')
            .eq('organization_id', organizationId).eq('provider', 'crm').eq('status', 'confirmed').eq('attendance', 'attended')
            .gte('starts_at', new Date(from).toISOString()).lt('starts_at', new Date(until).toISOString()).limit(MAX_SESSIONS + 1);
        if (error || !Array.isArray(data) || data.length > MAX_SESSIONS) throw new Error('PAYOUTS_SESSIONS_UNAVAILABLE');
        const sessions = data as Array<{ id: string; professional_id: string }>;
        if (!sessions.length) return 0;

        const latest = new Map<string, { kind: string; amount: number | string; clinic: number | string | null }>();
        for (const part of chunks(sessions.map((row) => row.id))) {
            const { data: snapshots, error: snapshotError } = await db.from('appointment_price_snapshots')
                .select('appointment_id,coverage_kind,amount_cents,clinic_session_price_cents').eq('organization_id', organizationId).in('appointment_id', part)
                .order('revision', { ascending: false });
            if (snapshotError || !Array.isArray(snapshots)) throw new Error('PAYOUTS_PRICES_UNAVAILABLE');
            for (const snapshot of snapshots as Array<{ appointment_id: string; coverage_kind: string; amount_cents: number | string; clinic_session_price_cents: number | string | null }>) {
                if (!latest.has(snapshot.appointment_id)) latest.set(snapshot.appointment_id, { kind: snapshot.coverage_kind, amount: snapshot.amount_cents, clinic: snapshot.clinic_session_price_cents });
            }
        }
        const byProfessional = new Map<string, { sessions: number; unpriced: number; base: number }>();
        for (const session of sessions) {
            const entry = byProfessional.get(session.professional_id) ?? { sessions: 0, unpriced: 0, base: 0 };
            const price = latest.get(session.id);
            // A session of a health plan counts at the plan's value for the clinic; a private one at what was set for the patient.
            const value = price ? Number(price.kind === 'plan' ? price.clinic : price.amount) : NaN;
            entry.sessions++;
            if (Number.isFinite(value) && value >= 0) entry.base += value; else entry.unpriced++;
            byProfessional.set(session.professional_id, entry);
        }

        const records = [];
        for (const professional of professionals) {
            const entry = byProfessional.get(professional.id);
            if (!entry) continue;
            const percent = percentFor(settings, professional.id);
            records.push({
                organization_id: organizationId, professional_id: professional.id, professional_name: professional.name.slice(0, 120), period_start: periodStart,
                sessions_count: entry.sessions, unpriced_count: entry.unpriced, base_cents: entry.base, percent, amount_cents: payoutAmountCents(entry.base, percent),
            });
        }
        if (!records.length) return 0;
        // Already closed periods are kept as they were (values are frozen at the first closing).
        const { data: inserted, error: insertError } = await db.from('professional_payouts')
            .upsert(records, { onConflict: 'organization_id,professional_id,period_start', ignoreDuplicates: true }).select('id');
        if (insertError) throw new Error('PAYOUTS_CREATE_FAILED');
        return Array.isArray(inserted) ? inserted.length : 0;
    }

    private static async alertPending(organizationId: string, professionals: SchedulingProfessional[]): Promise<number> {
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

    private static async alertOne(organizationId: string, row: PayoutRow, professional: SchedulingProfessional | null): Promise<PayoutAlertStatus> {
        let status: PayoutAlertStatus = 'no_phone';
        if (professional?.phone.replace(/\D/g, '')) {
            const result = await WhatsAppService.sendToProfessional(organizationId, professional, payoutAlertText({
                professionalName: row.professionalName, periodStart: row.periodStart, sessions: row.sessions, amountCents: row.amountCents,
            }));
            status = result.ok ? 'sent' : 'failed';
        }
        await createAdminClient().from('professional_payouts').update({ alert_status: status, alerted_at: status === 'sent' ? new Date().toISOString() : null })
            .eq('organization_id', organizationId).eq('id', row.id).eq('status', 'waiting_invoice');
        return status;
    }

    /** The team sends the alert again (it failed, or the professional lost it). */
    static async resendAlert(organizationId: string, id: string): Promise<PayoutAlertStatus> {
        if (!UUID.test(id)) throw new Error('Repasse inválido.');
        const { data } = await createAdminClient().from('professional_payouts').select(COLUMNS).eq('organization_id', organizationId).eq('id', id).maybeSingle();
        const row = data as DbRow | null;
        if (!row || row.status !== 'waiting_invoice') throw new Error('Este repasse não está aguardando a nota.');
        if (Number(row.amount_cents) <= 0) throw new Error('O repasse está sem valor. Registre o valor das consultas antes de avisar.');
        const scheduling = await SchedulingService.settings(organizationId);
        return ProfessionalPayoutService.alertOne(organizationId, toRow(row), scheduling.professionals.find((item) => item.id === row.professional_id) ?? null);
    }

    /**
     * A file the professional sent on WhatsApp becomes the invoice of the oldest payout awaiting one.
     * Returns the period, or null when nothing is waiting (the message then follows the normal path).
     */
    static async receiveInvoice(organizationId: string, professionalId: string, attachment: { id: string; mimeType: string; channel: 'whatsapp' | 'whatsapp_evolution' }, messageId: string): Promise<{ periodStart: string } | null> {
        const db = createAdminClient();
        const source = messageId.slice(0, 200);
        const { data: waiting } = await db.from('professional_payouts').select('id,period_start').eq('organization_id', organizationId)
            .eq('professional_id', professionalId).eq('status', 'waiting_invoice').order('period_start', { ascending: true }).limit(1).maybeSingle();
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
        const { data: updated, error } = await db.from('professional_payouts').update({
            status: 'invoice_received', invoice_path: path, invoice_mime: mime, invoice_message_id: source, invoice_received_at: new Date().toISOString(),
        }).eq('organization_id', organizationId).eq('id', target.id).eq('status', 'waiting_invoice').select('id').maybeSingle();
        if (error || !updated) {
            await db.storage.from(BUCKET).remove([path]);
            return null;
        }
        return { periodStart: target.period_start };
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
