import { DEFAULT_MONTHLY_DUE_DAY, isMonthlyDueDay, isPixRecipientReady, PAYMENT_SETTINGS_KEY, sanitizePaymentSettings } from '@/config/payment';
import { BILLING_ISSUE_LABELS, prepareMonthlyBalance, type BillingIssue, type MonthlyBillingItem, type MonthlyBalance, type PriceSnapshot } from '@/config/monthly-billing';
import { buildPixPayload } from '@/config/pix';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings, zonedTimeToUtc } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';

const PAGE_LIMIT = 5000;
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
    pix_payload: unknown; created_at: unknown; appointment_ids: unknown;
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
    qrCodeDataUrl: string | null; createdAt: string; appointmentIds: string[]; items: MonthlyBillingPixChargeItem[];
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

function asPositiveCents(value: unknown): number | null {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

async function loadOpenPixCharges(organizationId: string): Promise<Map<string, { charge: MonthlyBillingPixCharge; patientName: string }>> {
    const db = createAdminClient();
    const { data, error } = await db.from('monthly_billing_charges')
        .select('id,patient_id,amount_cents,due_on,pix_txid,pix_payload,created_at,appointment_ids')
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
            createdAt: row.created_at as string, appointmentIds: [...appointmentIds], items,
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

    /** Creates or reuses one immutable manual Pix request after rechecking the full balance in SQL. */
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

        const txid = randomUUID().replaceAll('-', '').slice(0, 25);
        let pixPayload: string;
        try {
            pixPayload = buildPixPayload({ recipient: payment.monthlyBilling.pixRecipient, amountCents: totalCents, txid });
        } catch {
            return { success: false, error: 'Os dados do Pix da clínica são inválidos. Confira as configurações de pagamento.' };
        }
        const [year, month, day] = preview.startsOn.split('-').map(Number);
        const fromAt = zonedTimeToUtc(year, month, day, 0, 0, preview.timeZone);
        const dueOn = nextDueDate(patient.dueDay, preview.timeZone, Date.now());
        const { error } = await db.rpc('create_monthly_billing_pix_charge', {
            p_organization_id: organizationId, p_patient_id: patientId, p_starts_on: preview.startsOn,
            p_from_at: new Date(fromAt).toISOString(), p_before_at: preview.preparedAt, p_due_on: dueOn,
            p_expected_appointment_ids: expected, p_expected_total_cents: totalCents,
            p_pix_txid: txid, p_pix_payload: pixPayload, p_created_by: userId,
        });
        if (error) {
            if (error.message.includes('MONTHLY_BILLING_EXISTING_PIX_OPEN')) {
                return { success: false, error: 'Já existe um Pix desta cobrança em aberto. Confira a cobrança exibida antes de solicitar outro pagamento.' };
            }
            return { success: false, error: 'O saldo mudou ou precisa de revisão. Atualize o relatório antes de gerar o Pix.' };
        }
        return { success: true };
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
