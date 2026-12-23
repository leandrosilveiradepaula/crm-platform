import { isPixRecipientReady, PAYMENT_SETTINGS_KEY, sanitizePaymentSettings, type PaymentSettings, type PixRecipientProfile } from '@/config/payment';
import { BILLING_ISSUE_LABELS, type BillingIssue, type MonthlyBillingItem, type PriceSnapshot } from '@/config/monthly-billing';
import { planDayKind, type PaymentPlanRule } from '@/config/payment-plan';
import { buildPixPayload, validateStaticBankPixPayload } from '@/config/pix';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings, zonedTimeToUtc } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';

/*
 * Charges of every payment plan. The "monthly_*" database names are historical:
 * which consultations can be charged, when, and the due date come from the
 * patient's plan and are decided by the database.
 */

const PAGE_LIMIT = 5000;
const CHUNK = 200;
const AUTOMATIC_ISSUANCE_BATCH = 50;
const AUTOMATIC_ISSUANCE_CONCURRENCY = 5;
// A charge replaced by an attendance change or an old code is rebuilt right away.
const REBUILD_WINDOW_MS = 5 * 60_000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type RawRow = {
    appointment_id: unknown; starts_at: unknown; lead_id: unknown; patient_name: unknown;
    service_id: unknown; service_name: unknown; professional_name: unknown; provider: unknown;
    appointment_status: unknown; cancel_charged: unknown; change_kind: unknown; attendance: unknown; payment_status: unknown;
    price_revision: unknown; price_lead_id: unknown; price_service_id: unknown;
    amount_cents: unknown; coverage_kind: unknown; plan_id: unknown; plan_name: unknown;
};
type RawPlanRow = RawRow & {
    selectable: unknown; advance: unknown; charge_on: unknown; due_on: unknown;
    automatic_key: unknown; payment_plan_name: unknown;
};
type RawCharge = {
    id: unknown; patient_id: unknown; status: unknown; amount_cents: unknown; due_on: unknown; pix_txid: unknown;
    pix_payload: unknown; created_at: unknown; appointment_ids: unknown; created_via: unknown;
    replaced_at: unknown; replaced_reason: unknown;
    whatsapp_notification_status: unknown; whatsapp_notification_detail: unknown; whatsapp_notification_sent_at: unknown;
};
type RawChargeItem = {
    outcome: unknown;
    charge_id: unknown; appointment_id: unknown; starts_at: unknown; service_name: unknown;
    professional_name: unknown; amount_cents: unknown; coverage_kind: unknown; plan_name: unknown;
};
type RawPixRequest = {
    id: unknown; patient_id: unknown; patient_name: unknown; status: unknown; amount_cents: unknown; due_on: unknown;
    created_at: unknown; appointment_ids: unknown; appointment_snapshot: unknown; charge_id: unknown;
    recipient_profile_id: unknown; recipient_snapshot: unknown;
};

export type MonthlyBillingPreviewItem = {
    outcome?: string;
    appointmentId: string;
    startsAt: string;
    serviceName: string;
    professionalName: string;
    amountCents: number;
    coverageLabel: string;
};
/** A consultation the patient owes now, as staff see it before choosing what to charge. */
export type MonthlyBillingBalanceItem = Omit<MonthlyBillingPreviewItem, 'amountCents'> & {
    /** null: the price is not confirmed, so no charge can include it. */
    amountCents: number | null;
    /** false: the attendance is not marked yet, which holds the patient's charge. */
    selectable: boolean;
    openChargeId: string | null;
    chargeOn: string;
    dueOn: string;
    automaticKey: string | null;
};
export type MonthlyBillingPreviewIssue = { reason: BillingIssue['reason']; appointment: string };
export type MonthlyBillingPixChargeItem = MonthlyBillingPreviewItem;
export type MonthlyBillingPixCharge = {
    id: string; status: 'open' | 'replaced'; amountCents: number; dueOn: string; txid: string; payload: string;
    qrCodeDataUrl: string | null; createdAt: string; createdVia: 'manual' | 'automatic' | 'bank';
    replacedAt: string | null;
    replacedReason: 'new_charge' | 'appointment_no_longer_chargeable' | 'old_code_paid' | 'appointment_paid' | null;
    whatsappNotificationStatus: 'not_queued' | 'pending' | 'sending' | 'sent_automatic' | 'sent_manual' | 'needs_review' | 'suppressed';
    whatsappNotificationDetail: string | null; whatsappNotificationSentAt: string | null;
    appointmentIds: string[]; items: MonthlyBillingPixChargeItem[];
    reservedCreditCents?: number;
    /** The bank code request this charge came from, while it is active. */
    request: MonthlyBillingPixRequest | null;
};
export type MonthlyBillingPixRequest = {
    id: string; status: 'awaiting_code' | 'ready' | 'sent' | 'manual_pending' | 'needs_review' | 'paid' | 'cancelled';
    patientName: string; amountCents: number; dueOn: string; createdAt: string; recipientProfileId: string;
    appointmentIds: string[];
    appointmentSnapshot: MonthlyBillingPreviewItem[];
    recipientSnapshot: Pick<PixRecipientProfile, 'institution' | 'nickname' | 'key' | 'name' | 'city'>;
    staleSnapshot: boolean;
};
export type MonthlyBillingPreviewPatient = {
    patientId: string;
    patientName: string;
    planName: string | null;
    /** Which day of the plan this patient can change. */
    dayKind: 'month' | 'week' | null;
    creditCents?: number;
    status: 'ready' | 'review';
    items: MonthlyBillingBalanceItem[];
    issues: MonthlyBillingPreviewIssue[];
    charges: MonthlyBillingPixCharge[];
    /** Replaced codes that the bank still accepts and that have something unpaid. */
    replacedCharges: MonthlyBillingPixCharge[];
    /** A bank code still to be typed in. */
    pixRequest: MonthlyBillingPixRequest | null;
};
/** Money received that no longer matches what is owed. */
export type MonthlyBillingReview = {
    id: string; patientName: string; kind: 'paid_attendance_undone' | 'old_code_excess' | 'old_credit_reused' | 'partial_payment_replaced' | 'partial_payment_manual';
    amountCents: number; createdAt: string; serviceName: string; startsAt: string | null;
};
export type MonthlyBillingPreview = {
    startsOn: string | null;
    timeZone: string;
    preparedAt: string;
    complete: boolean;
    pixRecipientReady: boolean;
    bankPixProfiles: PixRecipientProfile[];
    globalIssues: BillingIssue[];
    patients: MonthlyBillingPreviewPatient[];
    reviews: MonthlyBillingReview[];
};
type Result = { success: true } | { success: false; error: string };
export type RebuildResult = { rebuilt: number; pending: number; unavailable?: boolean };

const BALANCE_CHANGED = 'O saldo mudou. Confira a lista atualizada antes de continuar.';
const PIX_CONFIGURATION = 'Configure a chave Pix, o favorecido e a cidade em Configurações → Agenda → Pagamento.';

function chargeError(message: string): string {
    if (message.includes('ATTENDANCE_REQUIRES_REVIEW')) return 'Há consulta sem presença marcada. Marque na Agenda antes de cobrar este paciente.';
    if (message.includes('PRICE_REQUIRES_REVIEW')) return 'Há consulta marcada sem preço confirmado. Desmarque-a ou registre o valor.';
    if (message.includes('EXISTING_PIX_OPEN')) return 'Há um Pix aberto com estas consultas. Atualize a lista e confira antes de continuar.';
    if (message.includes('BANK_PIX_REQUEST_OPEN')) return 'Há um pedido de código ao banco aberto com estas consultas. Registre o código ou encerre o pedido.';
    if (message.includes('PATIENT_CREDIT_BALANCE_CHANGED')) return 'O saldo de crédito mudou. Atualize a lista e confira o abatimento antes de continuar.';
    return BALANCE_CHANGED;
}

const sameIds = (a: readonly string[], b: readonly string[]) => {
    const [left, right] = [[...a].sort(), [...b].sort()];
    return left.length === right.length && left.every((id, index) => id === right[index]);
};

function coverage(row: RawRow): PriceSnapshot['coverage'] | null {
    if (row.coverage_kind === 'particular') return { kind: 'particular' };
    if (row.coverage_kind === 'plan' && typeof row.plan_id === 'string' && row.plan_id.length > 0) {
        return { kind: 'plan', planId: row.plan_id };
    }
    return null;
}

export function appointmentItem(row: RawRow, organizationId: string): MonthlyBillingItem | null {
    if (typeof row.appointment_id !== 'string' || !ID.test(row.appointment_id)
        || typeof row.lead_id !== 'string' || !ID.test(row.lead_id)
        || typeof row.starts_at !== 'string' || !Number.isFinite(Date.parse(row.starts_at))
        || typeof row.service_name !== 'string' || typeof row.professional_name !== 'string'
        || !['confirmed', 'cancelled'].includes(row.appointment_status as string)
        || (row.appointment_status === 'cancelled' && (typeof row.cancel_charged !== 'boolean' || !['cancel', 'reschedule'].includes(row.change_kind as string)))
        || !['attended', 'no_show', null].includes(row.attendance as string | null)
        || row.provider !== 'crm') return null;

    const priceCoverage = coverage(row);
    let snapshot: MonthlyBillingItem['snapshot'] = null;
    if (priceCoverage) {
        const amountCents = row.amount_cents == null ? NaN : Number(row.amount_cents);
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
        status: row.appointment_status as MonthlyBillingItem['status'], cancelCharged: row.cancel_charged === true,
        changeKind: typeof row.change_kind === 'string' ? row.change_kind : null,
        attendance: row.attendance as MonthlyBillingItem['attendance'], payment,
        paidCents: payment === 'open' ? 0 : null,
        snapshot: snapshot as MonthlyBillingItem['snapshot'],
        // Open charges are tracked separately; the database keeps a consultation in one of them at most.
        previousPixPayable: false,
    };
}

function asPositiveCents(value: unknown): number | null {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

const outcomeLabel = (outcome: unknown) => outcome === 'cancel' ? 'Cancelamento' : outcome === 'reschedule' ? 'Remarcação'
    : outcome === 'no_show' ? 'Falta sem aviso' : outcome === 'attended' ? 'Presença' : 'Agendada';
const coverageLabel = (kind: unknown, planName: unknown) => kind === 'particular'
    ? 'Particular' : typeof planName === 'string' ? planName : 'Plano não identificado';

const ACTIVE_REQUEST_STATUSES = ['awaiting_code', 'ready', 'sent', 'manual_pending', 'needs_review'] as const;

function pixRequest(raw: RawPixRequest): MonthlyBillingPixRequest {
    const appointmentIds = Array.isArray(raw.appointment_ids) ? raw.appointment_ids as unknown[] : [];
    const snapshotValues: unknown[] = Array.isArray(raw.appointment_snapshot) ? raw.appointment_snapshot as unknown[] : [];
    const snapshot = raw.recipient_snapshot && typeof raw.recipient_snapshot === 'object' && !Array.isArray(raw.recipient_snapshot)
        ? raw.recipient_snapshot as Record<string, unknown> : null;
    if (typeof raw.id !== 'string' || !ID.test(raw.id) || typeof raw.patient_id !== 'string' || !ID.test(raw.patient_id)
        || typeof raw.patient_name !== 'string' || !raw.patient_name.trim()
        || !ACTIVE_REQUEST_STATUSES.includes(raw.status as typeof ACTIVE_REQUEST_STATUSES[number])
        || !asPositiveCents(raw.amount_cents) || typeof raw.due_on !== 'string' || !DATE.test(raw.due_on)
        || typeof raw.created_at !== 'string' || !Number.isFinite(Date.parse(raw.created_at))
        || appointmentIds.length < 1 || appointmentIds.length > PAGE_LIMIT
        || appointmentIds.some((id) => typeof id !== 'string' || !ID.test(id))
        || snapshotValues.length !== appointmentIds.length
        || typeof raw.recipient_profile_id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(raw.recipient_profile_id)
        || !snapshot || typeof snapshot.key !== 'string' || typeof snapshot.name !== 'string' || typeof snapshot.city !== 'string'
        || typeof snapshot.institution !== 'string' || typeof snapshot.nickname !== 'string') {
        throw new Error('MONTHLY_BILLING_REQUEST_INVALID');
    }
    const appointmentSnapshot: MonthlyBillingPreviewItem[] = snapshotValues.flatMap((candidate) => {
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return [];
        const item = candidate as Record<string, unknown>;
        if (typeof item.appointmentId !== 'string' || !ID.test(item.appointmentId)
            || typeof item.startsAt !== 'string' || !Number.isFinite(Date.parse(item.startsAt))
            || typeof item.serviceName !== 'string' || typeof item.professionalName !== 'string'
            || typeof item.coverageLabel !== 'string' || !asPositiveCents(item.amountCents)) return [];
        return [{ appointmentId: item.appointmentId, startsAt: item.startsAt, serviceName: item.serviceName,
            professionalName: item.professionalName, coverageLabel: item.coverageLabel, amountCents: asPositiveCents(item.amountCents)! }];
    });
    if (appointmentSnapshot.length !== appointmentIds.length
        || appointmentSnapshot.some((item, index) => item.appointmentId !== appointmentIds[index])) {
        throw new Error('MONTHLY_BILLING_REQUEST_INVALID');
    }
    return {
        id: raw.id, status: raw.status as MonthlyBillingPixRequest['status'], patientName: raw.patient_name,
        amountCents: asPositiveCents(raw.amount_cents)!,
        dueOn: raw.due_on, createdAt: raw.created_at, recipientProfileId: raw.recipient_profile_id,
        appointmentIds: appointmentIds as string[],
        appointmentSnapshot,
        recipientSnapshot: {
            institution: snapshot.institution, nickname: snapshot.nickname, key: snapshot.key,
            name: snapshot.name, city: snapshot.city,
        }, staleSnapshot: false,
    };
}

async function loadPixRequests(organizationId: string): Promise<{ awaiting: Map<string, MonthlyBillingPixRequest>; byCharge: Map<string, MonthlyBillingPixRequest> }> {
    const { data, error } = await createAdminClient().from('monthly_billing_pix_requests')
        .select('id,patient_id,patient_name,status,amount_cents,due_on,created_at,appointment_ids,appointment_snapshot,charge_id,recipient_profile_id,recipient_snapshot')
        .eq('organization_id', organizationId).in('status', [...ACTIVE_REQUEST_STATUSES])
        .order('created_at', { ascending: false }).limit(PAGE_LIMIT + 1);
    if (error || !Array.isArray(data) || data.length > PAGE_LIMIT) throw new Error('MONTHLY_BILLING_REQUESTS_UNAVAILABLE');
    const awaiting = new Map<string, MonthlyBillingPixRequest>();
    const byCharge = new Map<string, MonthlyBillingPixRequest>();
    for (const raw of data as RawPixRequest[]) {
        const request = pixRequest(raw);
        if (request.status === 'awaiting_code') awaiting.set(raw.patient_id as string, request);
        else if (typeof raw.charge_id === 'string') byCharge.set(raw.charge_id, request);
    }
    return { awaiting, byCharge };
}

/** Open charges, and the replaced ones that still have something unpaid. */
async function loadPixCharges(organizationId: string, requests: Map<string, MonthlyBillingPixRequest>):
    Promise<{ patientId: string; charge: MonthlyBillingPixCharge }[]> {
    const db = createAdminClient();
    const { data, error } = await db.from('monthly_billing_charges')
        .select('id,patient_id,status,amount_cents,due_on,pix_txid,pix_payload,created_at,appointment_ids,created_via,replaced_at,replaced_reason,whatsapp_notification_status,whatsapp_notification_detail,whatsapp_notification_sent_at')
        .eq('organization_id', organizationId).in('status', ['open', 'replaced']).order('created_at', { ascending: false }).limit(PAGE_LIMIT + 1);
    if (error || !Array.isArray(data) || data.length > PAGE_LIMIT) throw new Error('MONTHLY_BILLING_CHARGES_UNAVAILABLE');

    const rawCharges = data as RawCharge[];
    for (const row of rawCharges) {
        if (typeof row.id !== 'string' || !ID.test(row.id) || typeof row.patient_id !== 'string' || !ID.test(row.patient_id)
            || (row.status !== 'open' && row.status !== 'replaced')
            || typeof row.due_on !== 'string' || !DATE.test(row.due_on)
            || typeof row.pix_txid !== 'string' || !/^[A-Za-z0-9]{1,25}$/.test(row.pix_txid)
            || typeof row.pix_payload !== 'string' || row.pix_payload.length < 40
            || typeof row.created_at !== 'string' || !Number.isFinite(Date.parse(row.created_at))
            || !['manual', 'automatic', 'bank'].includes(row.created_via as string)
            || !['not_queued', 'pending', 'sending', 'sent_automatic', 'sent_manual', 'needs_review', 'suppressed'].includes(row.whatsapp_notification_status as string)
            || (row.whatsapp_notification_detail !== null && typeof row.whatsapp_notification_detail !== 'string')
            || (row.whatsapp_notification_sent_at !== null && (typeof row.whatsapp_notification_sent_at !== 'string' || !Number.isFinite(Date.parse(row.whatsapp_notification_sent_at))))
            || !Array.isArray(row.appointment_ids) || row.appointment_ids.some((id) => typeof id !== 'string' || !ID.test(id))
            || !asPositiveCents(row.amount_cents)) {
            throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
        }
    }

    const replacedIds = [...new Set(rawCharges.filter((row) => row.status === 'replaced').flatMap((row) => row.appointment_ids as string[]))];
    const paid = new Set<string>();
    for (let index = 0; index < replacedIds.length; index += CHUNK) {
        const result = await db.from('appointments').select('id').eq('organization_id', organizationId)
            .eq('payment_status', 'paid').in('id', replacedIds.slice(index, index + CHUNK));
        if (result.error || !Array.isArray(result.data)) throw new Error('MONTHLY_BILLING_CHARGES_UNAVAILABLE');
        for (const row of result.data as { id: string }[]) paid.add(row.id);
    }
    const shown = rawCharges.filter((row) => row.status === 'open' || (row.appointment_ids as string[]).some((id) => !paid.has(id)));

    const itemsByCharge = new Map<string, MonthlyBillingPixChargeItem[]>();
    const reservedByCharge = new Map<string, number>();
    for (let index = 0; index < shown.length; index += CHUNK) {
        const chargeIds = shown.slice(index, index + CHUNK).map((row) => row.id as string);
        const allocations = await db.from('patient_credit_allocations').select('charge_id,amount_cents')
            .eq('organization_id', organizationId).eq('state', 'reserved').in('charge_id', chargeIds).limit(PAGE_LIMIT + 1);
        if (allocations.error || !Array.isArray(allocations.data) || allocations.data.length > PAGE_LIMIT) throw new Error('PATIENT_CREDIT_BALANCES_UNAVAILABLE');
        for (const allocation of allocations.data as Array<{ charge_id: unknown; amount_cents: unknown }>) {
            const amount = asPositiveCents(allocation.amount_cents);
            if (typeof allocation.charge_id !== 'string' || !chargeIds.includes(allocation.charge_id) || !amount) throw new Error('PATIENT_CREDIT_BALANCES_INVALID');
            const total = (reservedByCharge.get(allocation.charge_id) ?? 0) + amount;
            if (!Number.isSafeInteger(total)) throw new Error('PATIENT_CREDIT_BALANCES_INVALID');
            reservedByCharge.set(allocation.charge_id, total);
        }
        const result = await db.from('monthly_billing_charge_items')
            .select('charge_id,appointment_id,starts_at,service_name,professional_name,amount_cents,coverage_kind,plan_name,outcome')
            .eq('organization_id', organizationId).in('charge_id', shown.slice(index, index + CHUNK).map((row) => row.id as string));
        if (result.error || !Array.isArray(result.data)) throw new Error('MONTHLY_BILLING_CHARGES_UNAVAILABLE');
        for (const value of result.data as RawChargeItem[]) {
            const amountCents = asPositiveCents(value.amount_cents);
            if (typeof value.charge_id !== 'string' || !ID.test(value.charge_id)
                || typeof value.appointment_id !== 'string' || !ID.test(value.appointment_id)
                || typeof value.starts_at !== 'string' || !Number.isFinite(Date.parse(value.starts_at))
                || typeof value.service_name !== 'string' || typeof value.professional_name !== 'string' || !amountCents) {
                throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
            }
            const items = itemsByCharge.get(value.charge_id) ?? [];
            items.push({
                appointmentId: value.appointment_id, startsAt: value.starts_at, outcome: outcomeLabel(value.outcome),
                serviceName: value.service_name, professionalName: value.professional_name, amountCents,
                coverageLabel: coverageLabel(value.coverage_kind, value.plan_name),
            });
            itemsByCharge.set(value.charge_id, items);
        }
    }

    return Promise.all(shown.map(async (row) => {
        const items = (itemsByCharge.get(row.id as string) ?? []).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
        const appointmentIds = row.appointment_ids as string[];
        if (items.length !== appointmentIds.length || items.some((item) => !appointmentIds.includes(item.appointmentId))) {
            throw new Error('MONTHLY_BILLING_CHARGE_INVALID');
        }
        const open = row.status === 'open';
        const charge: MonthlyBillingPixCharge = {
            id: row.id as string, status: row.status as 'open' | 'replaced', amountCents: asPositiveCents(row.amount_cents)!,
            dueOn: row.due_on as string, txid: row.pix_txid as string, payload: row.pix_payload as string,
            qrCodeDataUrl: open ? await QRCode.toDataURL(row.pix_payload as string, { errorCorrectionLevel: 'M', margin: 1, width: 256 }).catch(() => null) : null,
            createdAt: row.created_at as string, createdVia: row.created_via as 'manual' | 'automatic' | 'bank',
            replacedAt: typeof row.replaced_at === 'string' ? row.replaced_at : null,
            replacedReason: (row.replaced_reason ?? null) as MonthlyBillingPixCharge['replacedReason'],
            whatsappNotificationStatus: row.whatsapp_notification_status as MonthlyBillingPixCharge['whatsappNotificationStatus'],
            whatsappNotificationDetail: row.whatsapp_notification_detail as string | null,
            whatsappNotificationSentAt: row.whatsapp_notification_sent_at as string | null,
            appointmentIds: [...appointmentIds], items, request: open ? requests.get(row.id as string) ?? null : null,
            reservedCreditCents: reservedByCharge.get(row.id as string) ?? 0,
        };
        return { patientId: row.patient_id as string, charge };
    }));
}

type PatientInfo = { name: string; planName: string | null; dayKind: 'month' | 'week' | null };

async function loadPatients(organizationId: string, ids: string[]): Promise<Map<string, PatientInfo>> {
    const result = new Map<string, PatientInfo>();
    if (!ids.length) return result;
    const db = createAdminClient();
    const [activation, policies] = await Promise.all([
        db.from('payment_policy_activation').select('activated_at').eq('organization_id', organizationId).maybeSingle(),
        db.from('payment_policies').select('id,name,interval_unit').eq('organization_id', organizationId),
    ]);
    if (activation.error || policies.error) throw new Error('MONTHLY_BILLING_PLANS_UNAVAILABLE');
    type Policy = { id: string; name: string; interval_unit: PaymentPlanRule['interval_unit'] };
    const byId = new Map(((policies.data ?? []) as Policy[]).map((policy) => [policy.id, policy]));
    for (let index = 0; index < ids.length; index += CHUNK) {
        const chunk = ids.slice(index, index + CHUNK);
        const [leads, assignments] = await Promise.all([
            db.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', chunk),
            db.from('patient_payment_policies').select('lead_id,policy_id').eq('organization_id', organizationId).in('lead_id', chunk),
        ]);
        if (leads.error || !Array.isArray(leads.data) || assignments.error) throw new Error('MONTHLY_BILLING_PLANS_UNAVAILABLE');
        const assigned = new Map(((assignments.data ?? []) as { lead_id: string; policy_id: string }[]).map((row) => [row.lead_id, byId.get(row.policy_id)]));
        for (const lead of leads.data as { id: string; contact_name: string | null; company: string | null }[]) {
            const policy = assigned.get(lead.id);
            result.set(lead.id, {
                name: lead.contact_name?.trim() || lead.company?.trim() || 'Paciente não identificado',
                planName: policy?.name ?? null,
                // Before activation only the legacy monthly patients are charged.
                dayKind: !activation.data ? 'month' : policy ? planDayKind(policy as unknown as PaymentPlanRule) : null,
            });
        }
    }
    return result;
}

async function loadReviews(organizationId: string): Promise<(Omit<MonthlyBillingReview, 'patientName'> & { patientId: string })[]> {
    const db = createAdminClient();
    const { data, error } = await db.from('monthly_billing_charge_reviews')
        .select('id,patient_id,charge_id,appointment_id,kind,amount_cents,created_at')
        .eq('organization_id', organizationId).is('resolved_at', null).order('created_at', { ascending: false }).limit(CHUNK);
    if (error || !Array.isArray(data)) throw new Error('MONTHLY_BILLING_REVIEWS_UNAVAILABLE');
    if (!data.length) return [];
    const rows = data as { id: string; patient_id: string; charge_id: string; appointment_id: string; kind: MonthlyBillingReview['kind']; amount_cents: unknown; created_at: string }[];
    const items = await db.from('monthly_billing_charge_items').select('charge_id,appointment_id,starts_at,service_name')
        .eq('organization_id', organizationId).in('charge_id', [...new Set(rows.map((row) => row.charge_id))]);
    if (items.error) throw new Error('MONTHLY_BILLING_REVIEWS_UNAVAILABLE');
    type Item = { charge_id: string; appointment_id: string; starts_at: string; service_name: string };
    const byKey = new Map(((items.data ?? []) as Item[]).map((item) => [`${item.charge_id}:${item.appointment_id}`, item]));
    return rows.map((row) => {
        const item = byKey.get(`${row.charge_id}:${row.appointment_id}`);
        return {
            id: row.id, patientId: row.patient_id, kind: row.kind, amountCents: Number(row.amount_cents), createdAt: row.created_at,
            serviceName: item?.service_name ?? 'Consulta', startsAt: item?.starts_at ?? null,
        };
    });
}

/** One row of list_plan_charge_items as staff see it; a string when the record cannot be charged. */
function balanceItem(row: RawPlanRow, organizationId: string): MonthlyBillingBalanceItem | 'invalid_record' | 'payment_unknown' {
    const item = appointmentItem(row, organizationId);
    if (!item || typeof row.charge_on !== 'string' || !DATE.test(row.charge_on)
        || typeof row.due_on !== 'string' || !DATE.test(row.due_on)) return 'invalid_record';
    if (item.payment !== 'open') return 'payment_unknown';
    const snapshot = item.snapshot;
    const amountCents = snapshot && snapshot.serviceId === item.serviceId && snapshot.patientId === item.patientId
        ? asPositiveCents(snapshot.amountCents) : null;
    return {
        appointmentId: item.appointmentId, startsAt: row.starts_at as string,
        outcome: row.appointment_status === 'cancelled' ? outcomeLabel(row.change_kind)
            : row.attendance === null ? (row.advance === true ? 'Agendada' : 'Presença não marcada') : outcomeLabel(row.attendance),
        serviceName: row.service_name as string, professionalName: row.professional_name as string,
        amountCents, coverageLabel: amountCents === null ? 'Sem preço confirmado' : coverageLabel(row.coverage_kind, row.plan_name),
        selectable: row.selectable === true, openChargeId: null, chargeOn: row.charge_on, dueOn: row.due_on,
        automaticKey: typeof row.automatic_key === 'string' ? row.automatic_key : null,
    };
}

/** A bank request no longer matches when any of its consultations changed. */
function isStale(request: MonthlyBillingPixRequest, items: MonthlyBillingBalanceItem[], review: boolean): boolean {
    if (review) return true;
    const current = new Map(items.map((item) => [item.appointmentId, item]));
    return request.appointmentSnapshot.some((saved) => {
        const item = current.get(saved.appointmentId);
        return !item || item.startsAt !== saved.startsAt || item.serviceName !== saved.serviceName
            || item.professionalName !== saved.professionalName || item.amountCents !== saved.amountCents
            || item.coverageLabel !== saved.coverageLabel;
    });
}

async function loadPaymentSettings(organizationId: string): Promise<PaymentSettings | null> {
    const { data, error } = await createAdminClient().from('app_settings').select('value')
        .eq('organization_id', organizationId).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle();
    return error || !data ? null : sanitizePaymentSettings(data.value);
}

function staticPix(payment: PaymentSettings, amountCents: number): { txid: string; payload: string } | null {
    if (!isPixRecipientReady(payment.monthlyBilling.pixRecipient)) return null;
    const txid = randomUUID().replaceAll('-', '').slice(0, 25);
    try {
        return { txid, payload: buildPixPayload({ recipient: payment.monthlyBilling.pixRecipient, amountCents, txid }) };
    } catch {
        return null;
    }
}

/** What can be charged now, and the charges already out. It never issues or confirms anything by itself. */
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
        const requests = await loadPixRequests(organizationId);
        const [charges, reviews, creditResult] = await Promise.all([
            loadPixCharges(organizationId, requests.byCharge), loadReviews(organizationId),
            db.rpc('list_patient_credit_balances', { p_org: organizationId, p_limit: PAGE_LIMIT + 1 }),
        ]);
        if (creditResult.error || !Array.isArray(creditResult.data) || creditResult.data.length > PAGE_LIMIT) throw new Error('PATIENT_CREDIT_BALANCES_UNAVAILABLE');
        const credits = new Map<string, number>();
        for (const row of creditResult.data as Array<{ patient_id: unknown; available_cents: unknown }>) {
            const amount = Number(row.available_cents);
            if (typeof row.patient_id !== 'string' || !ID.test(row.patient_id) || credits.has(row.patient_id)
                || !Number.isSafeInteger(amount) || amount < 1) throw new Error('PATIENT_CREDIT_BALANCES_INVALID');
            credits.set(row.patient_id, amount);
        }
        const preview: MonthlyBillingPreview = {
            startsOn, timeZone: scheduling.timeZone, preparedAt: new Date(now).toISOString(),
            complete: true, pixRecipientReady: isPixRecipientReady(payment.monthlyBilling.pixRecipient),
            bankPixProfiles: payment.monthlyBilling.pixRecipientProfiles.filter((profile) => profile.active && isPixRecipientReady(profile)),
            globalIssues: [], patients: [], reviews: [],
        };

        let rows: RawPlanRow[] = [];
        if (startsOn) {
            const { data, error } = await db.rpc('list_plan_charge_items', { p_org: organizationId, p_lead: null, p_limit: PAGE_LIMIT + 1 });
            if (error || !Array.isArray(data) || data.length > PAGE_LIMIT + 1) throw new Error('MONTHLY_BILLING_PREVIEW_UNAVAILABLE');
            if (data.length > PAGE_LIMIT) {
                preview.complete = false;
                preview.globalIssues.push({ appointmentId: null, reason: 'incomplete_source' });
            } else rows = data as RawPlanRow[];
        }

        const chargeOf = new Map<string, string>();
        for (const { charge } of charges) if (charge.status === 'open') for (const id of charge.appointmentIds) chargeOf.set(id, charge.id);
        const items = new Map<string, MonthlyBillingBalanceItem[]>();
        const issues = new Map<string, MonthlyBillingPreviewIssue[]>();
        const planNames = new Map<string, string>();
        const when = new Intl.DateTimeFormat('pt-BR', { timeZone: scheduling.timeZone, dateStyle: 'short', timeStyle: 'short' });
        for (const row of rows) {
            if (typeof row.lead_id !== 'string' || !ID.test(row.lead_id)) {
                preview.complete = false;
                preview.globalIssues.push({
                    appointmentId: typeof row.appointment_id === 'string' && ID.test(row.appointment_id) ? row.appointment_id : null,
                    reason: 'wrong_patient',
                });
                continue;
            }
            if (typeof row.payment_plan_name === 'string') planNames.set(row.lead_id, row.payment_plan_name);
            const item = balanceItem(row, organizationId);
            const reason = typeof item === 'string' ? item : item.selectable ? null : 'attendance_unknown';
            if (reason) {
                const label = typeof row.starts_at === 'string' && Number.isFinite(Date.parse(row.starts_at))
                    ? `${String(row.service_name)} · ${when.format(new Date(row.starts_at))}` : 'Confira o cadastro e a agenda';
                issues.set(row.lead_id, [...issues.get(row.lead_id) ?? [], { reason, appointment: `${label}: ${BILLING_ISSUE_LABELS[reason]}` }]);
            }
            if (typeof item === 'string') continue;
            item.openChargeId = chargeOf.get(item.appointmentId) ?? null;
            items.set(row.lead_id, [...items.get(row.lead_id) ?? [], item]);
        }

        const patientIds = [...new Set([...items.keys(), ...issues.keys(), ...charges.map((entry) => entry.patientId),
            ...requests.awaiting.keys(), ...reviews.map((review) => review.patientId)])];
        const patients = await loadPatients(organizationId, patientIds);
        for (const patientId of patientIds) {
            const own = charges.filter((entry) => entry.patientId === patientId).map((entry) => entry.charge);
            const request = requests.awaiting.get(patientId) ?? null;
            const patientItems = items.get(patientId) ?? [];
            const patientIssues = issues.get(patientId) ?? [];
            // A patient with only a payment to review is listed in the reviews.
            if (!own.length && !request && !patientItems.length && !patientIssues.length) continue;
            preview.patients.push({
                patientId, patientName: patients.get(patientId)?.name ?? request?.patientName ?? 'Paciente não identificado',
                planName: planNames.get(patientId) ?? patients.get(patientId)?.planName ?? null,
                dayKind: patients.get(patientId)?.dayKind ?? null,
                creditCents: credits.get(patientId) ?? 0,
                status: patientIssues.length ? 'review' : 'ready',
                items: patientItems, issues: patientIssues,
                charges: own.filter((charge) => charge.status === 'open'),
                replacedCharges: own.filter((charge) => charge.status === 'replaced'),
                pixRequest: request && { ...request, staleSnapshot: isStale(request, patientItems, patientIssues.length > 0) },
            });
        }
        preview.patients.sort((a, b) => a.patientName.localeCompare(b.patientName, 'pt-BR'));
        preview.reviews = reviews.map(({ patientId, ...review }) => ({ ...review, patientName: patients.get(patientId)?.name ?? 'Paciente não identificado' }));
        return preview;
    }

    static async settleWithCredit(organizationId: string, userId: string, patientId: string, listedIds: string[],
        appointmentIds: string[], totalCents: number, replacesIds: string[]): Promise<Result> {
        const { data, error } = await createAdminClient().rpc('settle_plan_with_patient_credit', {
            p_org: organizationId, p_patient: patientId, p_listed: listedIds, p_ids: appointmentIds,
            p_total: totalCents, p_replaces: replacesIds, p_actor: userId,
        });
        return error || data !== true ? { success: false, error: chargeError(error?.message ?? '') } : { success: true };
    }

    /** Issues one Pix for the chosen consultations. The database verifies them again under lock. */
    static async issuePixCharge(organizationId: string, userId: string, patientId: string, listedIds: string[],
        appointmentIds: string[], totalCents: number, replacesIds: string[], expectedCredit = 0): Promise<Result> {
        const payment = await loadPaymentSettings(organizationId);
        if (!payment) return { success: false, error: 'Não foi possível carregar os dados do Pix da clínica.' };
        const db = createAdminClient();
        const quote = await db.rpc('quote_plan_credit', { p_org: organizationId, p_patient: patientId, p_total: totalCents, p_replaces: replacesIds });
        const credit = Number(quote.data);
        if (quote.error || quote.data === null || !Number.isSafeInteger(credit) || credit < 0 || credit > totalCents) return { success: false, error: BALANCE_CHANGED };
        if (credit !== expectedCredit) return { success: false, error: 'O crédito disponível mudou. Atualize a lista e confira o valor antes de emitir o Pix.' };
        if (credit === totalCents) return { success: false, error: 'O crédito cobre o valor integral. Use a opção de quitar com crédito.' };
        const pix = staticPix(payment, totalCents - credit);
        if (!pix) return { success: false, error: PIX_CONFIGURATION };
        const { error } = await db.rpc('create_plan_pix_with_credit', {
            p_org: organizationId, p_patient: patientId, p_listed: listedIds, p_ids: appointmentIds, p_total: totalCents,
            p_replaces: replacesIds, p_credit: credit, p_pix_txid: pix.txid, p_pix_payload: pix.payload, p_actor: userId,
        });
        return error ? { success: false, error: chargeError(error.message) } : { success: true };
    }

    /** Creates a durable bank request from a fresh server balance and an active organization profile. */
    static async createBankPixRequest(organizationId: string, userId: string, patientId: string, listedIds: string[],
        appointmentIds: string[], totalCents: number, profileId: string): Promise<Result> {
        const preview = await MonthlyBillingPreviewService.preview(organizationId);
        if (!preview.startsOn || !preview.complete) return { success: false, error: 'Atualize o relatório: a leitura das consultas não está completa.' };
        const patient = preview.patients.find((item) => item.patientId === patientId);
        const hasReservedCredit = patient?.charges.some((charge) => (charge.reservedCreditCents ?? 0) > 0
            && charge.appointmentIds.some((id) => appointmentIds.includes(id)));
        if ((patient?.creditCents ?? 0) > 0 || hasReservedCredit) return { success: false, error: 'Este paciente tem crédito. Prepare a cobrança pelo Pix interno para aplicar o abatimento.' };
        if (!patient || patient.status !== 'ready' || patient.pixRequest
            || !sameIds(patient.items.map((item) => item.appointmentId), listedIds)) return { success: false, error: BALANCE_CHANGED };
        const selected = patient.items.filter((item) => appointmentIds.includes(item.appointmentId))
            .sort((a, b) => a.appointmentId.localeCompare(b.appointmentId));
        if (!selected.length || selected.length !== appointmentIds.length || selected.some((item) => item.amountCents === null)
            || selected.reduce((sum, item) => sum + item.amountCents!, 0) !== totalCents) return { success: false, error: BALANCE_CHANGED };
        const settings = await loadPaymentSettings(organizationId);
        if (!settings) return { success: false, error: 'Não foi possível carregar os perfis Pix.' };
        const profile = settings.monthlyBilling.pixRecipientProfiles.find((item) => item.id === profileId && item.active && isPixRecipientReady(item));
        if (!profile) return { success: false, error: 'Selecione um perfil recebedor ativo e completo.' };
        const [year, month, day] = preview.startsOn.split('-').map(Number);
        const fromAt = zonedTimeToUtc(year, month, day, 0, 0, preview.timeZone);
        const { error } = await createAdminClient().from('monthly_billing_pix_requests').insert({
            organization_id: organizationId, patient_id: patient.patientId, patient_name: patient.patientName,
            starts_on: preview.startsOn, from_at: new Date(fromAt).toISOString(), before_at: preview.preparedAt,
            // The database replaces this with the plan's due date.
            due_on: selected[0].dueOn,
            amount_cents: totalCents, appointment_ids: selected.map((item) => item.appointmentId),
            appointment_snapshot: selected.map((item) => ({
                appointmentId: item.appointmentId, startsAt: item.startsAt, serviceName: item.serviceName,
                professionalName: item.professionalName, amountCents: item.amountCents, coverageLabel: item.coverageLabel,
            })),
            recipient_profile_id: profile.id, recipient_snapshot: {
                id: profile.id, institution: profile.institution, nickname: profile.nickname,
                key: profile.key, name: profile.name, city: profile.city,
            }, status: 'awaiting_code', created_by: userId,
        });
        if (error) return { success: false, error: 'Não foi possível abrir a solicitação. Atualize o relatório para conferir se já existe uma solicitação ativa.' };
        return { success: true };
    }

    /** Validates a bounded static bank Pix offline, then transactionally rechecks and links the charge. */
    static async registerBankPixCode(organizationId: string, userId: string, requestId: string, payload: unknown):
        Promise<{ success: true } | { success: false; error: string }> {
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_billing_pix_requests')
            .select('id,patient_id,status,amount_cents,recipient_snapshot')
            .eq('organization_id', organizationId).eq('id', requestId).eq('status', 'awaiting_code').maybeSingle();
        if (error || !data) return { success: false, error: 'Esta solicitação não está aguardando um código Pix. Atualize a fila.' };
        const row = data as { id: string; patient_id: string; status: string; amount_cents: unknown; recipient_snapshot: unknown };
        const recipient = row.recipient_snapshot && typeof row.recipient_snapshot === 'object' && !Array.isArray(row.recipient_snapshot)
            ? row.recipient_snapshot as Record<string, unknown> : null;
        const amountCents = asPositiveCents(row.amount_cents);
        if (!recipient || !amountCents || typeof recipient.key !== 'string' || typeof recipient.name !== 'string' || typeof recipient.city !== 'string') {
            return { success: false, error: 'O perfil recebedor salvo está incompleto. Encaminhe a solicitação para revisão.' };
        }
        const quote = await db.rpc('quote_plan_credit', { p_org: organizationId, p_patient: row.patient_id, p_total: amountCents, p_replaces: [] });
        if (quote.error || quote.data === null || !Number.isSafeInteger(Number(quote.data)) || Number(quote.data) !== 0) {
            return { success: false, error: 'O paciente tem crédito ou o saldo não pôde ser conferido. Encerre o pedido e prepare a cobrança pelo Pix interno.' };
        }
        try {
            validateStaticBankPixPayload({ payload, expectedAmountCents: amountCents, expectedRecipient: {
                key: recipient.key, name: recipient.name, city: recipient.city,
            } });
        } catch (validationError) {
            const code = validationError instanceof Error ? validationError.message : '';
            const message = code === 'PIX_AMOUNT_MISMATCH' ? 'O valor do código não corresponde ao saldo solicitado.'
                : code === 'PIX_RECIPIENT_KEY_MISMATCH' || code === 'PIX_RECIPIENT_NAME_MISMATCH' ? 'O recebedor do código não corresponde ao perfil selecionado.'
                    : code === 'DYNAMIC_PIX_NOT_SUPPORTED' ? 'Este QR é dinâmico. Cole um Pix estático com valor fixo.'
                        : 'O código Pix é inválido, incompleto ou excede o limite permitido.';
            return { success: false, error: message };
        }
        const txid = randomUUID().replaceAll('-', '').slice(0, 25);
        const { error: registerError } = await db.rpc('register_monthly_billing_bank_pix', {
            p_organization_id: organizationId, p_request_id: requestId, p_pix_txid: txid,
            p_pix_payload: typeof payload === 'string' ? payload.trim() : '', p_registered_by: userId,
        });
        if (registerError) {
            const stale = registerError.message.includes('BALANCE_CHANGED') || registerError.message.includes('EXISTING_CHARGE');
            return { success: false, error: stale
                ? 'O saldo mudou ou já existe uma cobrança aberta. Atualize o saldo e encerre esta solicitação antes de abrir outra.'
                : 'Não foi possível registrar o código. Atualize a solicitação e confira o saldo.' };
        }
        return { success: true };
    }

    static async cancelBankPixRequest(organizationId: string, userId: string, requestId: string): Promise<boolean> {
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_billing_pix_requests').update({
            status: 'cancelled', cancelled_by: userId, cancelled_at: new Date().toISOString(),
            cancel_reason: 'balance_changed', updated_at: new Date().toISOString(),
        }).eq('organization_id', organizationId).eq('id', requestId).eq('status', 'awaiting_code').select('id').maybeSingle();
        return !error && Boolean(data);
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
        // One group per cycle of each patient, the same way for every plan. It never replaces an open charge.
        const groups = preview.patients.flatMap((patient) => {
            if (patient.status !== 'ready' || patient.pixRequest || (patient.creditCents ?? 0) > 0) return [];
            const cycles = new Map<string, MonthlyBillingBalanceItem[]>();
            for (const item of patient.items) if (item.automaticKey) cycles.set(item.automaticKey, [...cycles.get(item.automaticKey) ?? [], item]);
            return [...cycles].filter(([, items]) => items.every((item) => item.amountCents !== null && !item.openChargeId))
                .map(([cycleKey, items]) => ({
                    patientId: patient.patientId, cycleKey, ids: items.map((item) => item.appointmentId),
                    totalCents: items.reduce((sum, item) => sum + item.amountCents!, 0),
                }));
        });
        if (!groups.length) return { chargesCreated: 0, skipped: 0, failed: 0 };

        const db = createAdminClient();
        const keys = [...new Set(groups.map((group) => group.cycleKey))];
        const alreadyIssued = new Set<string>();
        for (let index = 0; index < keys.length; index += CHUNK) {
            const { data, error } = await db.from('monthly_billing_charges').select('patient_id,cycle_key')
                .eq('organization_id', organizationId).eq('created_via', 'automatic').in('cycle_key', keys.slice(index, index + CHUNK));
            if (error || !Array.isArray(data)) throw new Error('MONTHLY_AUTOMATION_HISTORY_UNAVAILABLE');
            for (const row of data as Array<{ patient_id: string; cycle_key: string }>) alreadyIssued.add(`${row.patient_id}:${row.cycle_key}`);
        }
        const candidates = groups.filter((group) => !alreadyIssued.has(`${group.patientId}:${group.cycleKey}`))
            .slice(0, AUTOMATIC_ISSUANCE_BATCH);
        let skipped = groups.length - candidates.length;

        let next = 0;
        let chargesCreated = 0;
        let failed = 0;
        const worker = async () => {
            while (next < candidates.length) {
                const group = candidates[next++];
                const pix = staticPix(payment, group.totalCents);
                if (!pix) { failed++; continue; }
                try {
                    const { data, error } = await db.rpc('create_automatic_monthly_billing_pix_charge', {
                        p_org: organizationId, p_patient: group.patientId, p_cycle_key: group.cycleKey,
                        p_ids: group.ids, p_total: group.totalCents, p_pix_txid: pix.txid, p_pix_payload: pix.payload,
                        p_expected_pix_key: payment.monthlyBilling.pixRecipient.key,
                        p_expected_pix_name: payment.monthlyBilling.pixRecipient.name,
                        p_expected_pix_city: payment.monthlyBilling.pixRecipient.city,
                    });
                    if (error) failed++;
                    else if (data === true) chargesCreated++;
                    else skipped++;
                } catch {
                    failed++;
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(AUTOMATIC_ISSUANCE_CONCURRENCY, candidates.length) }, () => worker()));
        return { chargesCreated, skipped, failed };
    }

    /** Settles only the consultations of this code, open or replaced, after finance matches the credit. */
    static async confirmPixChargeReceived(organizationId: string, userId: string, chargeId: string):
        Promise<({ success: true } & RebuildResult) | { success: false }> {
        const since = Date.now();
        const { data, error } = await createAdminClient().rpc('confirm_monthly_billing_pix_charge', {
            p_organization_id: organizationId, p_charge_id: chargeId, p_confirmed_by: userId,
        });
        if (error || data !== true) return { success: false };
        return { success: true, ...await MonthlyBillingPreviewService.rebuildReplaced(organizationId, since) };
    }

    /**
     * After an old code is paid, or a consultation stops being chargeable, issues
     * again what is left of the charges that stopped being valid (REQ-17, REQ-25).
     * `pending` counts the ones staff have to redo by hand. It never fails the
     * action that triggered it.
     */
    static async rebuildReplaced(organizationId: string, since: number): Promise<RebuildResult> {
        const result: RebuildResult = { rebuilt: 0, pending: 0 };
        try {
            const db = createAdminClient();
            const { data, error } = await db.from('monthly_billing_charges')
                .select('id,patient_id,appointment_ids,created_via')
                .eq('organization_id', organizationId).eq('status', 'replaced').is('replaced_by', null)
                .in('replaced_reason', ['appointment_no_longer_chargeable', 'old_code_paid', 'appointment_paid'])
                .gte('replaced_at', new Date(since - REBUILD_WINDOW_MS).toISOString()).limit(AUTOMATIC_ISSUANCE_BATCH);
            if (error || !Array.isArray(data)) return { ...result, unavailable: true };
            for (const old of data as { id: string; patient_id: string; appointment_ids: string[]; created_via: string }[]) {
                // A fresh reading per charge: an earlier rebuild changes what is free.
                const preview = await MonthlyBillingPreviewService.preview(organizationId);
                const patient = preview.patients.find((item) => item.patientId === old.patient_id);
                const remaining = (patient?.items ?? []).filter((item) => old.appointment_ids.includes(item.appointmentId)
                    && item.selectable && item.amountCents !== null && !item.openChargeId);
                if (!patient || !remaining.length) continue;
                const totalCents = remaining.reduce((sum, item) => sum + item.amountCents!, 0);
                const payment = await loadPaymentSettings(organizationId);
                // A bank code cannot be remade here; staff ask the bank again.
                const pix = patient.status === 'ready' && old.created_via !== 'bank' && payment && !(patient.creditCents ?? 0) ? staticPix(payment, totalCents) : null;
                if (!pix) { result.pending++; continue; }
                const issued = await db.rpc('rebuild_billing_charge', {
                    p_org: organizationId, p_charge: old.id,
                    p_listed: patient.items.filter((item) => item.selectable).map((item) => item.appointmentId),
                    p_ids: remaining.map((item) => item.appointmentId), p_total: totalCents,
                    p_pix_txid: pix.txid, p_pix_payload: pix.payload,
                });
                if (issued.error) result.pending++;
                else if (issued.data === true) result.rebuilt++;
            }
        } catch {
            console.error('[MonthlyBillingPreviewService] could not rebuild a replaced charge');
            result.unavailable = true;
        }
        return result;
    }

    /** Whether a consultation is in a charge, without amounts, to warn before its attendance is undone. */
    static async attendanceCharge(organizationId: string, appointmentId: string): Promise<'open' | 'paid' | null> {
        const db = createAdminClient();
        const items = await db.from('monthly_billing_charge_items').select('charge_id')
            .eq('organization_id', organizationId).eq('appointment_id', appointmentId).eq('advance', false);
        if (items.error) throw new Error('MONTHLY_BILLING_CHARGES_UNAVAILABLE');
        const ids = ((items.data ?? []) as { charge_id: string }[]).map((item) => item.charge_id);
        if (!ids.length) return null;
        const charges = await db.from('monthly_billing_charges').select('status').eq('organization_id', organizationId).in('id', ids);
        if (charges.error) throw new Error('MONTHLY_BILLING_CHARGES_UNAVAILABLE');
        const statuses = ((charges.data ?? []) as { status: string }[]).map((charge) => charge.status);
        return statuses.includes('paid') ? 'paid' : statuses.includes('open') ? 'open' : null;
    }

    /** Settles the chosen consultations without a Pix code; the database verifies them under lock. */
    static async confirmReceived(organizationId: string, userId: string, patientId: string, listedIds: string[],
        appointmentIds: string[], totalCents: number): Promise<Result> {
        const { data, error } = await createAdminClient().rpc('confirm_monthly_billing_paid', {
            p_org: organizationId, p_patient: patientId, p_listed: listedIds, p_ids: appointmentIds,
            p_total: totalCents, p_confirmed_by: userId,
        });
        if (error || data !== true) return { success: false, error: chargeError(error?.message ?? '') };
        return { success: true };
    }

    static async resolveReview(organizationId: string, userId: string, reviewId: string): Promise<boolean> {
        const { data, error } = await createAdminClient().rpc('resolve_billing_charge_review', {
            p_org: organizationId, p_review: reviewId, p_user: userId,
        });
        return !error && data === true;
    }
}
