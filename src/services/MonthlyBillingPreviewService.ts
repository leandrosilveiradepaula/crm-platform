import { DEFAULT_MONTHLY_DUE_DAY, isMonthlyDueDay, PAYMENT_SETTINGS_KEY, sanitizePaymentSettings } from '@/config/payment';
import { BILLING_ISSUE_LABELS, prepareMonthlyBalance, type BillingIssue, type MonthlyBillingItem, type MonthlyBalance, type PriceSnapshot } from '@/config/monthly-billing';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings, zonedTimeToUtc } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';

const PAGE_LIMIT = 5000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RawRow = {
    appointment_id: unknown; starts_at: unknown; lead_id: unknown; patient_name: unknown;
    service_id: unknown; service_name: unknown; professional_name: unknown; provider: unknown;
    appointment_status: unknown; attendance: unknown; payment_status: unknown; payment_method: unknown;
    monthly_due_day: unknown; price_revision: unknown; price_lead_id: unknown; price_service_id: unknown;
    amount_cents: unknown; coverage_kind: unknown; plan_id: unknown; plan_name: unknown;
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
export type MonthlyBillingPreviewPatient = {
    patientId: string;
    patientName: string;
    dueDay: number;
    status: 'ready' | 'review';
    totalCents: number | null;
    items: MonthlyBillingPreviewItem[];
    issues: MonthlyBillingPreviewIssue[];
};
export type MonthlyBillingPreview = {
    startsOn: string | null;
    timeZone: string;
    preparedAt: string;
    complete: boolean;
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
        // No monthly Pix is currently generated. When that integration exists,
        // this must read its real payable/expired state instead of assuming false.
        previousPixPayable: false,
    };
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
        const preview: MonthlyBillingPreview = {
            startsOn, timeZone: scheduling.timeZone, preparedAt: new Date(now).toISOString(),
            complete: true, globalIssues: [], patients: [],
        };
        if (!startsOn) return preview;

        const [year, month, day] = startsOn.split('-').map(Number);
        const activationAt = zonedTimeToUtc(year, month, day, 0, 0, scheduling.timeZone);
        if (!Number.isFinite(activationAt) || activationAt >= now) return preview;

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
                    }), issues: [],
                });
                continue;
            }
            const rowById = new Map(group.rows.map((row) => [row.appointment_id as string, row]));
            preview.patients.push({
                patientId, patientName: group.name, dueDay: group.dueDay, status: 'review', totalCents: null, items: [],
                issues: balance.issues.map((issue) => {
                    const row = issue.appointmentId ? rowById.get(issue.appointmentId) : null;
                    const appointment = row
                        ? `${String(row.service_name)} · ${new Intl.DateTimeFormat('pt-BR', { timeZone: scheduling.timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(String(row.starts_at)))}`
                        : 'Confira o cadastro e a agenda';
                    return { reason: issue.reason, appointment: `${appointment}: ${BILLING_ISSUE_LABELS[issue.reason]}` };
                }),
            });
        }
        preview.patients.sort((a, b) => a.patientName.localeCompare(b.patientName, 'pt-BR'));
        return preview;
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
