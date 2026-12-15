import { DEFAULT_MONTHLY_DUE_DAY, isMonthlyDueDay, isPixRecipientReady, PAYMENT_SETTINGS_KEY, sanitizePaymentSettings, type PaymentSettings } from '@/config/payment';
import { BILLING_ISSUE_LABELS, prepareMonthlyBalance, type BillingIssue, type MonthlyBillingItem, type MonthlyBalance, type PriceSnapshot } from '@/config/monthly-billing';
import { buildPixPayload } from '@/config/pix';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings, zonedTimeToUtc } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';

const PAGE_LIMIT = 5000;
const AUTOMATIC_ISSUANCE_BATCH = 50;
const AUTOMATIC_ISSUANCE_CONCURRENCY = 5;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RawRow = {
    appointment_id: unknown; starts_at: unknown; lead_id: unknown; patient_name: unknown;
    service_id: unknown; service_name: unknown; professional_name: unknown; provider: unknown;
    appointment_status: unknown; attendance: unknown; payment_status: unknown; payment_method: unknown;
    monthly_due_day: unknown; price_revision: unknown; price_lead_id: unknown; price_service_id: unknown;
    amount_cents: unknown; coverage_kind: unknown; plan_id: unknown; plan_name: unknown;
};
type RawCharge = {
    id: unknown; patient_id: unknown; amount_cents: unknown; due_on: unknown; pix_txid: unknown;
    pix_payload: unknown; created_at: unknown; appointment_ids: unknown; created_via: unknown;
    whatsapp_notification_status: unknown; whatsapp_notification_detail: unknown; whatsapp_notification_sent_at: unknown;
};
type RawChargeItem = {
    charge_id: unknown; appointment_id: unknown; starts_at: unknown; service_name: unknown;
    professional_name: unknown; amount_cents: unknown; coverage_kind: unknown; plan_name: unknown;
};

export type MonthlyBillingPreviewItem = {
    appointmentId: string;
    startsAt: string;
    serviceName: string;
    professionalName: string;
    amountCents: number;
    coverageLabel: string;
};
export type MonthlyBillingPreviewIssue = { reason: BillingIssue['reason']; appointment: string };
export type MonthlyBillingPixChargeItem = {
    appointmentId: string; startsAt: string; serviceName: string; professionalName: string;
    amountCents: number; coverageLabel: string;
};
export type MonthlyBillingPixCharge = {
    id: string; amountCents: number; dueOn: string; txid: string; payload: string;
    qrCodeDataUrl: string | null; createdAt: string; createdVia: 'manual' | 'automatic';
    whatsappNotificationStatus: 'not_queued' | 'pending' | 'sending' | 'sent_automatic' | 'sent_manual' | 'needs_review' | 'suppressed';
    whatsappNotificationDetail: string | null; whatsappNotificationSentAt: string | null;
    appointmentIds: string[]; items: MonthlyBillingPixChargeItem[];
};
export type MonthlyBillingPreviewPatient = {
    patientId: string;
    patientName: string;
    dueDay: number;
    status: 'ready' | 'review';
    totalCents: number | null;
    items: MonthlyBillingPreviewItem[];
    issues: MonthlyBillingPreviewIssue[];
    charge: MonthlyBillingPixCharge | null;
};
export type MonthlyBillingPreview = {
    startsOn: string | null;
    timeZone: string;
    preparedAt: string;
    complete: boolean;
    pixRecipientReady: boolean;
    globalIssues: BillingIssue[];
    patients: MonthlyBillingPreviewPatient[];
};

function coverage(row: RawRow): PriceSnapshot['coverage'] | null {
    if (row.coverage_kind === 'particular') return { kind: 'particular' };
    if (row.coverage_kind === 'plan' && typeof row.plan_id === 'string' && row.plan_id.length > 0) {
        return { kind: 'plan', planId: row.plan_id };
    }
    return null;
}

function appointmentItem(row: RawRow, organizationId: string): MonthlyBillingItem | null {
    if (typeof row.appointment_id !== 'string' || !ID.test(row.appointment_id)
        || typeof row.lead_id !== 'string' || !ID.test(row.lead_id)
        || typeof row.starts_at !== 'string' || !Number.isFinite(Date.parse(row.starts_at))
        || typeof row.service_name !== 'string' || typeof row.professional_name !== 'string'
        || !['confirmed', 'cancelled'].includes(row.appointment_status as string)
        || !['attended', 'no_show', null].includes(row.attendance as string | null)
        || row.provider !== 'crm') return null;

    const priceCoverage = coverage(row);
    let snapshot: MonthlyBillingItem['snapshot'] = null;
    if (priceCoverage) {
        const amountCents = Number(row.amount_cents);
        snapshot = {
            serviceId: typeof row.price_service_id === 'string' ? row.price_service_id : '',
            patientId: typeof row.price_lead_id === 'string' ? row.price_lead_id : '',
            coverage: priceCoverage,
            amountCents,
        };
    }
    const payment = row.payment_status === 'paid' ? 'paid'
        : row.payment_status === null || row.payment_status === 'pending' ? 'open' : 'unknown';
    return {
        appointmentId: row.appointment_id, organizationId, patientId: row.lead_id,
        serviceId: typeof row.service_id === 'string' ? row.service_id : null,
        source: 'crm', startsAtMs: Date.parse(row.starts_at),
        status: row.appointment_status as MonthlyBillingItem['status'],
        attendance: row.attendance as MonthlyBillingItem['attendance'], payment,
        paidCents: payment === 'open' ? 0 : null,
        snapshot: snapshot as MonthlyBillingItem['snapshot'],
        // Open manual Pix requests are loaded separately and block another
        // request for the same patient until finance confirms the full credit.
        previousPixPayable: false,
    };
}

function nextDueDate(day: number, timeZone: string, now: number): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(now));
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    let year = value('year');
    let month = value('month');
    const today = value('day');
    if (today > day) {
        month += 1;
        if (month > 12) { month = 1; year += 1; }
    }
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

/** Due date for the current month, available only on or after the patient's due day. */
function currentDueDate(day: number, timeZone: string, now: number): string | null {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(now));
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const year = value('year');
    const month = value('month');
    const today = value('day');
    const monthEnd = (targetYear: number, targetMonth: number) => new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    const currentDate = Math.min(day, monthEnd(year, month));
    if (today < currentDate) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(currentDate).padStart(2, '0')}`;
}

function asPositiveCents(value: unknown): number | null {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

async function loadOpenPixCharges(organizationId: string): Promise<Map<string, { charge: MonthlyBillingPixCharge; patientName: string }>> {
    const db = createAdminClient();
    const { data, error } = await db.from('monthly_billing_charges')
        .select('id,patient_id,amount_cents,due_on,pix_txid,pix_payload,created_at,appointment_ids,created_via,whatsapp_notification_status,whatsapp_notification_detail,whatsapp_notification_sent_at')
        .eq('organization_id', organizationId).eq('status', 'open').order('created_at', { ascending: false }).limit(PAGE_LIMIT + 1);
    if (error || !Array.isArray(data) || data.length > PAGE_LIMIT) throw new Error('MONTHLY_BILLING_CHARGES_UNAVAILABLE');
    if (!data.length) return new Map();

    const rawCharges = data as RawCharge[];
    const chargeIds: string[] = [];
    const patientIds = new Set<string>();
    for (const row of rawCharges) {
        if (typeof row.id !== 'string' || !ID.test(row.id) || typeof row.patient_id !== 'string' || !ID.test(row.patient_id)
            || typeof row.due_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.due_on)
            || typeof row.pix_txid !== 'string' || !/^[A-Za-z0-9]{1,25}$/.test(row.pix_txid)
            || typeof row.pix_payload !== 'string' || row.pix_payload.length < 40
            || typeof row.created_at !== 'string' || !Number.isFinite(Date.parse(row.created_at))
            || !['manual', 'automatic'].includes(row.created_via as string)
            || !['not_queued', 'pending', 'sending', 'sent_automatic', 'sent_manual', 'needs_review', 'suppressed'].includes(row.whatsapp_notification_status as string)
            || (row.whatsapp_notification_detail !== null && typeof row.whatsapp_notification_detail !== 'string')
            || (row.whatsapp_notification_sent_at !== null && (typeof row.whatsapp_notification_sent_at !== 'string' || !Number.isFinite(Date.parse(row.whatsapp_notification_sent_at))))
            || !Array.isArray(row.appointment_ids) || row.appointment_ids.some((id) => typeof id !== 'string' || !ID.test(id))) {
            throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
        }
        if (!asPositiveCents(row.amount_cents)) throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
        chargeIds.push(row.id);
        patientIds.add(row.patient_id);
    }

    const [itemsResult, patientsResult] = await Promise.all([
        db.from('monthly_billing_charge_items').select('charge_id,appointment_id,starts_at,service_name,professional_name,amount_cents,coverage_kind,plan_name')
            .eq('organization_id', organizationId).in('charge_id', chargeIds),
        db.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', [...patientIds]),
    ]);
    if (itemsResult.error || !Array.isArray(itemsResult.data) || patientsResult.error || !Array.isArray(patientsResult.data)) {
        throw new Error('MONTHLY_BILLING_CHARGES_UNAVAILABLE');
    }
    const itemsByCharge = new Map<string, MonthlyBillingPixChargeItem[]>();
    for (const value of itemsResult.data as RawChargeItem[]) {
        if (typeof value.charge_id !== 'string' || !ID.test(value.charge_id)
            || typeof value.appointment_id !== 'string' || !ID.test(value.appointment_id)
            || typeof value.starts_at !== 'string' || !Number.isFinite(Date.parse(value.starts_at))
            || typeof value.service_name !== 'string' || typeof value.professional_name !== 'string') {
            throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
        }
        const amountCents = asPositiveCents(value.amount_cents);
        if (!amountCents) throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
        const item: MonthlyBillingPixChargeItem = {
            appointmentId: value.appointment_id, startsAt: value.starts_at,
            serviceName: value.service_name, professionalName: value.professional_name,
            amountCents,
            coverageLabel: value.coverage_kind === 'particular'
                ? 'Particular' : typeof value.plan_name === 'string' ? value.plan_name : 'Plano não identificado',
        };
        const items = itemsByCharge.get(value.charge_id) ?? [];
        items.push(item);
        itemsByCharge.set(value.charge_id, items);
    }
    const patientNames = new Map<string, string>();
    for (const value of patientsResult.data as { id: string; contact_name: string | null; company: string | null }[]) {
        patientNames.set(value.id, value.contact_name?.trim() || value.company?.trim() || 'Paciente não identificado');
    }

    const chargesByPatient = new Map<string, { charge: MonthlyBillingPixCharge; patientName: string }>();
    for (const row of rawCharges) {
        const chargeId = row.id as string;
        const patientId = row.patient_id as string;
        const items = itemsByCharge.get(chargeId) ?? [];
        const appointmentIds = row.appointment_ids as string[];
        if (items.length !== appointmentIds.length || items.some((item) => !appointmentIds.includes(item.appointmentId))) {
            throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
        }
        const charge: MonthlyBillingPixCharge = {
            id: row.id as string, amountCents: asPositiveCents(row.amount_cents)!, dueOn: row.due_on as string,
            txid: row.pix_txid as string, payload: row.pix_payload as string, qrCodeDataUrl: null,
            createdAt: row.created_at as string, createdVia: row.created_via as 'manual' | 'automatic',
            whatsappNotificationStatus: row.whatsapp_notification_status as MonthlyBillingPixCharge['whatsappNotificationStatus'],
            whatsappNotificationDetail: row.whatsapp_notification_detail as string | null,
            whatsappNotificationSentAt: row.whatsapp_notification_sent_at as string | null,
            appointmentIds: [...appointmentIds], items,
        };
        charge.qrCodeDataUrl = await QRCode.toDataURL(charge.payload, { errorCorrectionLevel: 'M', margin: 1, width: 256 }).catch(() => null);
        chargesByPatient.set(patientId, {
            charge, patientName: patientNames.get(patientId) ?? 'Paciente não identificado',
        });
    }
    return chargesByPatient;
}

/** Read-only monthly total preview. It never issues a statement or marks a payment. */
export class MonthlyBillingPreviewService {
    static async preview(organizationId: string, now = Date.now()): Promise<MonthlyBillingPreview> {
        const db = createAdminClient();
        const [paymentResult, schedulingResult] = await Promise.all([
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle(),
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle(),
        ]);
        if (paymentResult.error || schedulingResult.error) throw new Error('MONTHLY_BILLING_SETTINGS_UNAVAILABLE');
        const payment = sanitizePaymentSettings(paymentResult.data?.value);
        const scheduling = sanitizeSchedulingSettings(schedulingResult.data?.value);
        const startsOn = payment.monthlyBilling.startsOn;
        const openCharges = await loadOpenPixCharges(organizationId);
        const preview: MonthlyBillingPreview = {
            startsOn, timeZone: scheduling.timeZone, preparedAt: new Date(now).toISOString(),
            complete: true, pixRecipientReady: isPixRecipientReady(payment.monthlyBilling.pixRecipient), globalIssues: [], patients: [],
        };
        const chargePatientIds = new Set<string>();
        const patientFromCharge = (patientId: string, value: { charge: MonthlyBillingPixCharge; patientName: string }, dueDay: number) => {
            chargePatientIds.add(patientId);
            preview.patients.push({
                patientId, patientName: value.patientName, dueDay, status: 'ready',
                totalCents: value.charge.amountCents,
                items: value.charge.items.map((item) => ({
                    appointmentId: item.appointmentId, startsAt: item.startsAt, serviceName: item.serviceName,
                    professionalName: item.professionalName, amountCents: item.amountCents, coverageLabel: item.coverageLabel,
                })),
                issues: [], charge: value.charge,
            });
        };
        if (!startsOn) {
            for (const [patientId, value] of openCharges) patientFromCharge(patientId, value, Number(value.charge.dueOn.slice(8, 10)));
            return preview;
        }

        const [year, month, day] = startsOn.split('-').map(Number);
        const activationAt = zonedTimeToUtc(year, month, day, 0, 0, scheduling.timeZone);
        if (!Number.isFinite(activationAt) || activationAt >= now) {
            for (const [patientId, value] of openCharges) patientFromCharge(patientId, value, Number(value.charge.dueOn.slice(8, 10)));
            return preview;
        }

        const { data, error } = await db.rpc('list_monthly_billing_preview', {
            p_organization_id: organizationId,
            p_from_at: new Date(activationAt).toISOString(),
            p_before_at: new Date(now).toISOString(),
            p_limit: PAGE_LIMIT + 1,
        });
        if (error || !Array.isArray(data) || data.length > PAGE_LIMIT + 1) throw new Error('MONTHLY_BILLING_PREVIEW_UNAVAILABLE');
        if (data.length > PAGE_LIMIT) {
            preview.complete = false;
            preview.globalIssues.push({ appointmentId: null, reason: 'incomplete_source' });
            for (const [patientId, value] of openCharges) patientFromCharge(patientId, value, Number(value.charge.dueOn.slice(8, 10)));
            return preview;
        }

        const groups = new Map<string, { name: string; dueDay: number; rows: RawRow[]; items: MonthlyBillingItem[] }>();
        for (const value of data) {
            const row = value as RawRow;
            if (typeof row.lead_id !== 'string' || !ID.test(row.lead_id)) {
                preview.globalIssues.push({ appointmentId: typeof row.appointment_id === 'string' && ID.test(row.appointment_id) ? row.appointment_id : null, reason: 'wrong_patient' });
                continue;
            }
            if (typeof row.payment_method !== 'string' || row.payment_method.trim().toLocaleLowerCase('pt-BR') !== 'mensal') {
                preview.globalIssues.push({ appointmentId: typeof row.appointment_id === 'string' && ID.test(row.appointment_id) ? row.appointment_id : null, reason: 'payment_unknown' });
                continue;
            }
            const item = appointmentItem(row, organizationId);
            if (!item) {
                preview.globalIssues.push({ appointmentId: typeof row.appointment_id === 'string' && ID.test(row.appointment_id) ? row.appointment_id : null, reason: 'invalid_record' });
                continue;
            }
            const rawDue = row.monthly_due_day === null ? DEFAULT_MONTHLY_DUE_DAY : Number(row.monthly_due_day);
            const dueDay = isMonthlyDueDay(rawDue) && rawDue !== null ? rawDue : DEFAULT_MONTHLY_DUE_DAY;
            const group = groups.get(row.lead_id) ?? {
                name: typeof row.patient_name === 'string' && row.patient_name.trim() ? row.patient_name.trim() : 'Paciente não identificado',
                dueDay, rows: [], items: [],
            };
            group.rows.push(row);
            group.items.push(item);
            groups.set(row.lead_id, group);
        }

        // An orphan or malformed source row may belong to a monthly patient,
        // so do not present the remaining grouped totals as complete.
        if (preview.globalIssues.length) preview.complete = false;

        for (const [patientId, group] of groups) {
            const balance: MonthlyBalance = prepareMonthlyBalance({
                organizationId, patientId, activationAtMs: activationAt, cutoffAtMs: now,
                sourceComplete: preview.complete, appointments: group.items,
            });
            if (balance.status === 'empty') continue;
            if (balance.status === 'ready') {
                const rowById = new Map(group.rows.map((row) => [row.appointment_id as string, row]));
                preview.patients.push({
                    patientId, patientName: group.name, dueDay: group.dueDay, status: 'ready',
                    totalCents: balance.totalCents,
                    items: balance.items.map((item) => {
                        const row = rowById.get(item.appointmentId)!;
                        return {
                            appointmentId: item.appointmentId, startsAt: row.starts_at as string,
                            serviceName: row.service_name as string, professionalName: row.professional_name as string,
                            amountCents: item.amountCents,
                            coverageLabel: row.coverage_kind === 'particular' ? 'Particular' : typeof row.plan_name === 'string' ? row.plan_name : 'Plano não identificado',
                        };
                    }), issues: [], charge: openCharges.get(patientId)?.charge ?? null,
                });
                if (openCharges.has(patientId)) chargePatientIds.add(patientId);
                continue;
            }
            const rowById = new Map(group.rows.map((row) => [row.appointment_id as string, row]));
            preview.patients.push({
                patientId, patientName: group.name, dueDay: group.dueDay, status: 'review', totalCents: null, items: [],
                charge: openCharges.get(patientId)?.charge ?? null,
                issues: balance.issues.map((issue) => {
                    const row = issue.appointmentId ? rowById.get(issue.appointmentId) : null;
                    const appointment = row
                        ? `${String(row.service_name)} · ${new Intl.DateTimeFormat('pt-BR', { timeZone: scheduling.timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(String(row.starts_at)))}`
                        : 'Confira o cadastro e a agenda';
                    return { reason: issue.reason, appointment: `${appointment}: ${BILLING_ISSUE_LABELS[issue.reason]}` };
                }),
            });
            if (openCharges.has(patientId)) chargePatientIds.add(patientId);
        }
        for (const [patientId, value] of openCharges) {
            if (!chargePatientIds.has(patientId)) patientFromCharge(patientId, value, Number(value.charge.dueOn.slice(8, 10)));
        }
        preview.patients.sort((a, b) => a.patientName.localeCompare(b.patientName, 'pt-BR'));
        return preview;
    }

    /** Creates one immutable manual Pix request after rechecking the full balance in SQL. */
    static async issuePixCharge(organizationId: string, userId: string, patientId: string, appointmentIds: string[], totalCents: number):
        Promise<{ success: true } | { success: false; error: string }> {
        const preview = await MonthlyBillingPreviewService.preview(organizationId);
        if (!preview.startsOn || !preview.complete) return { success: false, error: 'O relatório está incompleto. Atualize os dados antes de gerar o Pix.' };
        if (!preview.pixRecipientReady) return { success: false, error: 'Configure a chave Pix, o favorecido e a cidade em Configurações → Agenda → Pagamento.' };
        const patient = preview.patients.find((item) => item.patientId === patientId);
        if (!patient || patient.status !== 'ready' || patient.charge || patient.totalCents !== totalCents) {
            return { success: false, error: 'O saldo mudou ou já existe um Pix em aberto. Atualize o relatório.' };
        }
        const expected = patient.items.map((item) => item.appointmentId).sort();
        const supplied = [...appointmentIds].sort();
        if (expected.length !== supplied.length || expected.some((id, index) => id !== supplied[index])) {
            return { success: false, error: 'As consultas do saldo mudaram. Atualize o relatório antes de gerar o Pix.' };
        }

        const db = createAdminClient();
        const { data: paymentResult, error: paymentError } = await db.from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle();
        if (paymentError || !paymentResult) return { success: false, error: 'Não foi possível carregar os dados do Pix da clínica.' };
        const payment = sanitizePaymentSettings(paymentResult.value);
        if (!isPixRecipientReady(payment.monthlyBilling.pixRecipient)) {
            return { success: false, error: 'Configure a chave Pix, o favorecido e a cidade em Configurações → Agenda → Pagamento.' };
        }

        const issued = await MonthlyBillingPreviewService.createPixChargeFromSnapshot({
            organizationId, patientId, appointmentIds: expected, totalCents, preview, payment,
            dueOn: nextDueDate(patient.dueDay, preview.timeZone, Date.parse(preview.preparedAt)),
            createdBy: userId, automatic: false,
        });
        if (!issued.success) return issued;
        return { success: true };
    }

    /** Daily scheduler: prepares due Pix requests only; it never sends messages or confirms receipt. */
    static async runAutomaticIssuance(now = Date.now()): Promise<{
        organizations: number; chargesCreated: number; skipped: number; failed: number;
    }> {
        const db = createAdminClient();
        const { data, error } = await db.from('app_settings').select('organization_id,value')
            .eq('key', PAYMENT_SETTINGS_KEY).limit(PAGE_LIMIT + 1);
        if (error || !Array.isArray(data) || data.length > PAGE_LIMIT) throw new Error('MONTHLY_AUTOMATION_SETTINGS_UNAVAILABLE');

        const total = { organizations: 0, chargesCreated: 0, skipped: 0, failed: 0 };
        for (const row of data as Array<{ organization_id: string; value: unknown }>) {
            const payment = sanitizePaymentSettings(row.value);
            if (!payment.monthlyBilling.automaticPixIssuanceEnabled) continue;
            total.organizations++;
            try {
                const result = await MonthlyBillingPreviewService.runAutomaticIssuanceForOrganization(row.organization_id, payment, now);
                total.chargesCreated += result.chargesCreated;
                total.skipped += result.skipped;
                total.failed += result.failed;
            } catch {
                total.failed++;
                console.error('[MonthlyBillingPreviewService] automatic Pix issuance failed for one organization');
            }
        }
        return total;
    }

    private static async runAutomaticIssuanceForOrganization(organizationId: string, payment: PaymentSettings, now: number):
        Promise<{ chargesCreated: number; skipped: number; failed: number }> {
        if (!payment.monthlyBilling.startsOn || !isPixRecipientReady(payment.monthlyBilling.pixRecipient)) {
            return { chargesCreated: 0, skipped: 1, failed: 0 };
        }
        const preview = await MonthlyBillingPreviewService.preview(organizationId, now);
        // One unknown appointment or truncated source makes the organization's totals unsafe to issue.
        if (!preview.complete || !preview.startsOn || !preview.pixRecipientReady) {
            return { chargesCreated: 0, skipped: 1, failed: 0 };
        }
        const duePatients = preview.patients.flatMap((patient) => {
            if (patient.status !== 'ready' || patient.charge || patient.totalCents === null || !patient.items.length) return [];
            const dueOn = currentDueDate(patient.dueDay, preview.timeZone, now);
            return dueOn ? [{ patient, dueOn }] : [];
        });
        if (!duePatients.length) return { chargesCreated: 0, skipped: 0, failed: 0 };

        const db = createAdminClient();
        const dueDates = [...new Set(duePatients.map((item) => item.dueOn))];
        const { data: issuedRows, error: issuedError } = await db.from('monthly_billing_charges')
            .select('patient_id,due_on').eq('organization_id', organizationId).eq('created_via', 'automatic')
            .in('due_on', dueDates).limit(PAGE_LIMIT + 1);
        if (issuedError || !Array.isArray(issuedRows) || issuedRows.length > PAGE_LIMIT) {
            throw new Error('MONTHLY_AUTOMATION_HISTORY_UNAVAILABLE');
        }
        const alreadyIssued = new Set((issuedRows as Array<{ patient_id: string; due_on: string }>)
            .map((item) => `${item.patient_id}:${item.due_on}`));
        let skipped = 0;
        const candidates = duePatients.filter(({ patient, dueOn }) => {
            if (alreadyIssued.has(`${patient.patientId}:${dueOn}`)) { skipped++; return false; }
            return true;
        }).slice(0, AUTOMATIC_ISSUANCE_BATCH);
        skipped += Math.max(0, duePatients.filter(({ patient, dueOn }) => !alreadyIssued.has(`${patient.patientId}:${dueOn}`)).length - candidates.length);

        let next = 0;
        let chargesCreated = 0;
        let failed = 0;
        const worker = async () => {
            while (next < candidates.length) {
                const index = next++;
                const { patient, dueOn } = candidates[index];
                const result = await MonthlyBillingPreviewService.createPixChargeFromSnapshot({
                    organizationId, patientId: patient.patientId,
                    appointmentIds: patient.items.map((item) => item.appointmentId),
                    totalCents: patient.totalCents!, preview, payment, dueOn, createdBy: null, automatic: true,
                }).catch(() => ({ success: false as const, error: 'ISSUANCE_FAILED' }));
                if (!result.success) { failed++; continue; }
                if (result.created) chargesCreated++;
                else skipped++;
            }
        };
        await Promise.all(Array.from({ length: Math.min(AUTOMATIC_ISSUANCE_CONCURRENCY, candidates.length) }, () => worker()));
        return { chargesCreated, skipped, failed };
    }

    private static async createPixChargeFromSnapshot(input: {
        organizationId: string; patientId: string; appointmentIds: string[]; totalCents: number;
        preview: MonthlyBillingPreview; payment: PaymentSettings; dueOn: string;
        createdBy: string | null; automatic: boolean;
    }): Promise<{ success: true; created: boolean } | { success: false; error: string }> {
        const { organizationId, patientId, appointmentIds, totalCents, preview, payment, dueOn, createdBy, automatic } = input;
        if (!preview.startsOn || !isPixRecipientReady(payment.monthlyBilling.pixRecipient)) {
            return { success: false, error: 'PIX_CONFIGURATION_MISSING' };
        }
        const txid = randomUUID().replaceAll('-', '').slice(0, 25);
        let pixPayload: string;
        try {
            pixPayload = buildPixPayload({ recipient: payment.monthlyBilling.pixRecipient, amountCents: totalCents, txid });
        } catch {
            return { success: false, error: 'PIX_CONFIGURATION_INVALID' };
        }
        const [year, month, day] = preview.startsOn.split('-').map(Number);
        const fromAt = zonedTimeToUtc(year, month, day, 0, 0, preview.timeZone);
        const db = createAdminClient();
        if (automatic) {
            const { data, error } = await db.rpc('create_automatic_monthly_billing_pix_charge', {
                p_organization_id: organizationId, p_patient_id: patientId, p_starts_on: preview.startsOn,
                p_from_at: new Date(fromAt).toISOString(), p_before_at: preview.preparedAt, p_due_on: dueOn,
                p_expected_appointment_ids: appointmentIds, p_expected_total_cents: totalCents,
                p_pix_txid: txid, p_pix_payload: pixPayload,
                p_expected_pix_key: payment.monthlyBilling.pixRecipient.key,
                p_expected_pix_name: payment.monthlyBilling.pixRecipient.name,
                p_expected_pix_city: payment.monthlyBilling.pixRecipient.city,
            });
            if (error) return { success: false, error: 'AUTOMATIC_PIX_ISSUANCE_FAILED' };
            return { success: true, created: data === true };
        }
        const { error } = await db.rpc('create_monthly_billing_pix_charge', {
            p_organization_id: organizationId, p_patient_id: patientId, p_starts_on: preview.startsOn,
            p_from_at: new Date(fromAt).toISOString(), p_before_at: preview.preparedAt, p_due_on: dueOn,
            p_expected_appointment_ids: appointmentIds, p_expected_total_cents: totalCents,
            p_pix_txid: txid, p_pix_payload: pixPayload, p_created_by: createdBy,
        });
        if (error) {
            if (error.message.includes('MONTHLY_BILLING_EXISTING_PIX_OPEN')) {
                return { success: false, error: 'Já existe um Pix desta cobrança em aberto. Confira a cobrança exibida antes de solicitar outro pagamento.' };
            }
            return { success: false, error: 'O saldo mudou ou precisa de revisão. Atualize o relatório antes de gerar o Pix.' };
        }
        return { success: true, created: true };
    }

    /** Confirms only the immutable invoice items after finance matches the full credit in the bank. */
    static async confirmPixChargeReceived(organizationId: string, userId: string, chargeId: string): Promise<boolean> {
        const db = createAdminClient();
        const { data, error } = await db.rpc('confirm_monthly_billing_pix_charge', {
            p_organization_id: organizationId, p_charge_id: chargeId, p_confirmed_by: userId,
        });
        return !error && data === true;
    }

    /**
     * Confirm one whole balance after re-reading the patient and expected
     * items. The database function repeats those checks under row locks.
     */
    static async confirmReceived(organizationId: string, userId: string, patientId: string, appointmentIds: string[], totalCents: number):
        Promise<{ success: true } | { success: false; error: string }> {
        const preview = await MonthlyBillingPreviewService.preview(organizationId);
        if (!preview.startsOn || !preview.complete) return { success: false, error: 'O relatório está incompleto. Atualize os dados antes de confirmar.' };
        const patient = preview.patients.find((item) => item.patientId === patientId);
        if (!patient || patient.status !== 'ready' || patient.totalCents !== totalCents) {
            return { success: false, error: 'O saldo mudou ou precisa de revisão. Atualize o relatório antes de confirmar.' };
        }
        const expected = patient.items.map((item) => item.appointmentId).sort();
        const supplied = [...appointmentIds].sort();
        if (expected.length !== supplied.length || expected.some((id, index) => id !== supplied[index])) {
            return { success: false, error: 'As consultas do saldo mudaram. Atualize o relatório antes de confirmar.' };
        }

        const [year, month, day] = preview.startsOn.split('-').map(Number);
        const fromAt = zonedTimeToUtc(year, month, day, 0, 0, preview.timeZone);
        const db = createAdminClient();
        const { data, error } = await db.rpc('confirm_monthly_billing_paid', {
            p_organization_id: organizationId, p_patient_id: patientId, p_starts_on: preview.startsOn,
            p_from_at: new Date(fromAt).toISOString(), p_before_at: preview.preparedAt,
            p_expected_appointment_ids: expected, p_expected_total_cents: totalCents, p_confirmed_by: userId,
        });
        if (error || data !== true) {
            return { success: false, error: 'O saldo mudou ou precisa de revisão. Atualize o relatório antes de confirmar.' };
        }
        return { success: true };
    }
}
