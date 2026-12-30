import { createAdminClient } from '@/lib/supabase/admin';
import { retryOnCreditLock } from '@/lib/supabase/credit-retry';
import {
    PAYMENT_LIMITS, PAYMENT_SETTINGS_KEY, type ChangeConfirmation, isMonthlyBillingStartDate, isMonthlyDueDay, paymentDueAt, sanitizePaymentSettings, type PaymentSettings,
} from '@/config/payment';
import { formatSlotTime, type AppointmentView } from '@/config/scheduling';
import { whatsappDigits } from '@/utils/whatsapp';
import { PaymentPolicyService } from '@/services/PaymentPolicyService';
import { PixProofService } from '@/services/PixProofService';
import { MonthlyBillingPreviewService } from '@/services/MonthlyBillingPreviewService';

type PaymentRow = { id: string; lead_id?: string | null; payment_status: string | null; payment_due_at: string | null; cancel_charged: boolean | null; no_show_chargeable: boolean | null; change_kind: string | null; cancel_requested_at: string | null; reschedule_requested_at: string | null };

/**
 * Payment policy and the payment fields of appointments. The admin client
 * bypasses RLS, so every decision is scoped by organization. Financial
 * reads fail closed when the policy or payment data are unavailable.
 */
/** An appointment whose advance payment did not come: enough of it to offer the freed time. */
export interface OverdueAppointment {
    id: string; organization_id: string; lead_id: string | null; professional_id: string | null; professional_name: string | null;
    service_id: string | null; service_name: string | null; starts_at: string; ends_at: string | null; modality: string | null; place: string | null;
}

export class PaymentService {
    /** Explicit errors are essential: an unavailable record is not an unset preference. */
    static async leadMonthlyDueDay(organizationId: string, leadId: string): Promise<number | null> {
        const supabase = createAdminClient();
        const { data: lead, error: leadError } = await supabase.from('leads').select('id')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (leadError || !lead) throw new Error('Não foi possível carregar o dia de vencimento.');
        const { data, error } = await supabase.from('patient_monthly_due_preferences').select('monthly_due_day')
            .eq('lead_id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (error || (data && !isMonthlyDueDay(data.monthly_due_day))) throw new Error('Não foi possível carregar o dia de vencimento.');
        return data ? data.monthly_due_day : null;
    }

    static async setLeadMonthlyDueDay(organizationId: string, userId: string, leadId: string, value: unknown): Promise<void> {
        if (!isMonthlyDueDay(value)) throw new Error('Informe um dia inteiro de 1 a 31 ou use o padrão.');
        const supabase = createAdminClient();
        const { error } = await supabase.rpc('set_patient_monthly_due_day', { p_org: organizationId, p_user: userId, p_lead: leadId, p_day: value });
        if (error) throw new Error('Não foi possível salvar o dia de vencimento.');
    }

    static async setLeadPlanWeekday(organizationId: string, userId: string, leadId: string, value: number | null): Promise<void> {
        const { error } = await createAdminClient().rpc('set_patient_plan_weekday', { p_org: organizationId, p_user: userId, p_lead: leadId, p_weekday: value });
        if (error) throw new Error('Não foi possível salvar o dia da semana.');
    }

    static async monthlyWhatsAppConsent(organizationId: string, leadId: string): Promise<{
        optedIn: boolean; phoneMatches: boolean; phoneLastFour: string | null; updatedAt: string | null;
    }> {
        const supabase = createAdminClient();
        const [{ data: lead, error: leadError }, { data: preference, error: preferenceError }] = await Promise.all([
            supabase.from('leads').select('id,phone,mobile_phone').eq('id', leadId).eq('organization_id', organizationId).maybeSingle(),
            supabase.from('patient_monthly_due_preferences')
                .select('whatsapp_billing_opt_in,whatsapp_billing_opt_in_phone,whatsapp_billing_consent_updated_at')
                .eq('lead_id', leadId).eq('organization_id', organizationId).maybeSingle(),
        ]);
        if (leadError || !lead || preferenceError) throw new Error('Não foi possível carregar a autorização de WhatsApp.');
        const phone = [lead.mobile_phone, lead.phone].map((value) => whatsappDigits(value))
            .find((value): value is string => Boolean(value && /^\d{10,20}$/.test(value))) ?? null;
        const optedIn = preference?.whatsapp_billing_opt_in === true;
        return {
            optedIn,
            phoneMatches: optedIn && Boolean(phone && preference?.whatsapp_billing_opt_in_phone === phone),
            phoneLastFour: phone ? phone.slice(-4) : null,
            updatedAt: typeof preference?.whatsapp_billing_consent_updated_at === 'string'
                ? preference.whatsapp_billing_consent_updated_at : null,
        };
    }

    static async setMonthlyWhatsAppConsent(organizationId: string, userId: string, leadId: string, optedIn: boolean): Promise<void> {
        if (typeof optedIn !== 'boolean') throw new Error('Estado de autorização inválido.');
        const supabase = createAdminClient();
        const { data: lead, error: leadError } = await supabase.from('leads').select('id,phone,mobile_phone')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (leadError || !lead) throw new Error('Não foi possível localizar esta pessoa na organização.');
        const phone = [lead.mobile_phone, lead.phone].map((value) => whatsappDigits(value))
            .find((value): value is string => Boolean(value && /^\d{10,20}$/.test(value))) ?? null;
        if (optedIn && !phone) throw new Error('Cadastre um telefone de WhatsApp válido antes de registrar a autorização.');
        const { error } = await supabase.rpc('set_patient_whatsapp_consent', {
            p_org: organizationId, p_user: userId, p_lead: leadId, p_opted: optedIn, p_phone: optedIn ? phone : null,
        });
        if (error) throw new Error('Não foi possível salvar a autorização de WhatsApp.');
    }

    static async settings(organizationId: string): Promise<PaymentSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('value')
            .eq('key', PAYMENT_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        if (error) throw new Error('Não foi possível carregar a regra de pagamento.');
        return sanitizePaymentSettings(!data ? null : (data as { value: unknown }).value);
    }

    static async saveSettings(organizationId: string, input: unknown): Promise<{ success: true; value: PaymentSettings } | { success: false; error: string }> {
        const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
        const monthlyBilling = raw.monthlyBilling && typeof raw.monthlyBilling === 'object' && !Array.isArray(raw.monthlyBilling)
            ? raw.monthlyBilling as Record<string, unknown> : {};
        if (Object.hasOwn(raw, 'monthlyBilling') && !isMonthlyBillingStartDate(monthlyBilling.startsOn)) {
            return { success: false, error: 'Confira a data de início da cobrança.' };
        }
        const supabase = createAdminClient();
        const value = sanitizePaymentSettings(input);
        if (value.monthlyBilling.automaticPixIssuanceEnabled
            && (!value.monthlyBilling.startsOn || !value.monthlyBilling.pixRecipient.key
                || !value.monthlyBilling.pixRecipient.name || !value.monthlyBilling.pixRecipient.city)) {
            return { success: false, error: 'Para ativar a emissão automática, informe a data inicial, a chave Pix, o favorecido e a cidade.' };
        }
        if (value.monthlyBilling.automaticPixWhatsAppEnabled
            && (!value.monthlyBilling.automaticPixIssuanceEnabled || !value.monthlyBilling.startsOn
                || !value.monthlyBilling.pixRecipient.key || !value.monthlyBilling.pixRecipient.name || !value.monthlyBilling.pixRecipient.city)) {
            return { success: false, error: 'Para ativar o envio automático, primeiro ative a emissão de Pix e configure a data inicial e os dados Pix.' };
        }
        const { error } = await supabase.from('app_settings').upsert({
            key: PAYMENT_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        return error ? { success: false, error: 'Não foi possível salvar o pagamento.' } : { success: true, value };
    }

    /** Adds the payment fields to appointments already loaded. */
    static async decorate<T extends AppointmentView>(organizationId: string, items: T[]): Promise<T[]> {
        if (!items.length) return items;
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointments').select('id,lead_id,payment_status,payment_due_at,cancel_charged,no_show_chargeable,change_kind,cancel_requested_at,reschedule_requested_at')
            .eq('organization_id', organizationId).in('id', items.map((item) => item.id));
        if (error) throw new Error('Não foi possível conferir os pagamentos.');
        const rows = new Map(((data || []) as PaymentRow[]).map((row) => [row.id, row]));
        // "Comprovante recebido, aguardando extrato"; a failed read only drops the hint.
        const pending = [...new Set([...rows.values()].flatMap((row) => row.payment_status === 'pending' && row.lead_id ? [row.lead_id] : []))];
        const proofs = new Set(await PixProofService.awaiting(organizationId, { patientIds: pending })
            .then((list) => list.map((proof) => proof.patientId), () => []));
        return items.map((item) => {
            const row = rows.get(item.id);
            if (!row) return item;
            const payment = row.payment_status === 'pending' || row.payment_status === 'paid' ? row.payment_status : null;
            return { ...item, ...(payment === 'pending' && row.lead_id && proofs.has(row.lead_id) ? { proofReceived: true } : {}), noShowChargeable: row.no_show_chargeable === true, payment, paymentDueAt: payment === 'pending' ? row.payment_due_at : null, changeKind: row.change_kind,
                cancelCharged: row.change_kind != null && row.cancel_charged === true,
                cancelRequestedAt: row.cancel_requested_at, rescheduleRequestedAt: row.reschedule_requested_at };
        });
    }

    /**
     * After a booking: the first appointment of a person waits for payment
     * when the clinic asks for it in advance. Returns what to tell the person
     * (instructions and deadline), or null when nothing is due now.
     */
    static async afterBooking(organizationId: string, appointment: Pick<AppointmentView, 'id' | 'start'>, leadId: string, timeZone: string, now = Date.now()): Promise<string | null> {
        const settings = await PaymentService.settings(organizationId);
        if (settings.firstVisit.mode !== 'advance') return null;
        const supabase = createAdminClient();
        const { data: others } = await supabase.from('appointments').select('id')
            .eq('organization_id', organizationId).eq('lead_id', leadId).neq('id', appointment.id).limit(1);
        if (others?.length) return null;
        const due = paymentDueAt(settings, appointment.start, now);
        const { data, error } = await supabase.from('appointments').update({ payment_status: 'pending', payment_due_at: due, updated_at: new Date(now).toISOString() })
            .eq('id', appointment.id).eq('organization_id', organizationId)
            .or('payment_status.is.null,payment_status.neq.paid').select('id');
        if (error || !data?.length) return null;
        return `Pagamento antecipado da primeira consulta: ${settings.firstVisit.instructions} O horário fica reservado até ${formatSlotTime(due, timeZone)}; sem o pagamento, ele é liberado.`;
    }

    /** One transaction owns both the old slot and the optional, server-built replacement. */
    static async recordCancellation(organizationId: string, appointmentId: string, leadId: string | null,
        actor: { type: 'user'; userId: string } | { type: 'agent' | 'system' }, reason: string | null,
        confirmation?: ChangeConfirmation, note?: string | null, replacement?: Record<string, unknown>) {
        const since = Date.now();
        const { data, error } = await retryOnCreditLock(() => createAdminClient().rpc('decide_appointment_change', {
            p_org: organizationId, p_id: appointmentId, p_lead: leadId, p_actor: actor.type,
            p_user: actor.type === 'user' ? actor.userId : null, p_reason: reason, p_note: note || null,
            p_expected_charged: typeof confirmation?.expectedCharged === 'boolean' ? confirmation.expectedCharged : null,
            p_resolution: confirmation?.resolution === 'credit' || confirmation?.resolution === 'refund' ? confirmation.resolution : null,
            p_cents: Number.isSafeInteger(confirmation?.amountCents) ? confirmation?.amountCents : null,
            p_replacement: replacement ?? null,
        }));
        if (error || typeof data?.charged !== 'boolean' || (replacement && !data.replacement?.id)) {
            const message = replacement && error?.code === '23505' ? 'Este horário acabou de ser ocupado. Escolha outro.'
                : error?.message === 'CHANGE_PREVIEW_EXPIRED' ? 'A cobrança mudou. Atualize a agenda e confira a nova condição.'
                : error?.message === 'CHANGE_PIX_OPEN' ? 'Há um Pix aberto. Procure o Financeiro antes de alterar a consulta.'
                : error?.message === 'PAID_RESOLUTION_REQUIRED' ? 'Escolha crédito ou devolução, até o valor pago. Só o Financeiro ou um administrador registra.'
                : error?.message === 'PAID_AMOUNT_UNKNOWN' ? 'O valor deste pagamento não foi registrado no CRM. Trate o crédito ou a devolução com o Financeiro antes de alterar a consulta.'
                : 'Não foi possível confirmar a alteração. Atualize a agenda e confira o prazo e o pagamento.';
            return { ok: false as const, message };
        }
        // A cancelled consultation that was already charged leaves a charge to issue again.
        const charges = await MonthlyBillingPreviewService.rebuildReplaced(organizationId, since);
        return { ok: true as const, charged: data.charged as boolean, replacement: data.replacement as unknown, charges };
    }

    /** The patient's payment method (field on the record); null before the migration or when unset. */
    static async leadMethod(organizationId: string, leadId: string): Promise<string | null> {
        const policy = await PaymentPolicyService.patient(organizationId, leadId);
        if (policy.active) return policy.policies.find((item) => item.id === policy.policyId && item.active)?.name ?? null;
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('leads').select('payment_method')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (error || !data) return null;
        return (data as { payment_method: string | null }).payment_method?.trim() || null;
    }

    static async setLeadMethod(organizationId: string, leadId: string, value: unknown, userId: string): Promise<boolean> {
        const method = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, PAYMENT_LIMITS.method) : '';
        const policies = await PaymentPolicyService.state(organizationId);
        if (policies.active) {
            const match = policies.policies.find((item) => item.active && item.name === method);
            if (!match) return false;
            await PaymentPolicyService.assign(organizationId, userId, leadId, match.id);
            return true;
        }
        const supabase = createAdminClient();
        const { error } = await supabase.from('leads').update({ payment_method: method || null })
            .eq('id', leadId).eq('organization_id', organizationId);
        return !error;
    }

    static async policyNames(organizationId: string): Promise<string[] | null> {
        const state = await PaymentPolicyService.state(organizationId);
        return state.active ? state.policies.filter((item) => item.active).map((item) => item.name) : null;
    }

    /** Appointments still waiting for payment after their deadline, across organizations. */
    static async overdue(now = Date.now()): Promise<OverdueAppointment[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('appointments')
            .select('id,organization_id,lead_id,professional_id,professional_name,service_id,service_name,starts_at,ends_at,modality,place')
            .eq('payment_status', 'pending').eq('status', 'confirmed').lt('payment_due_at', new Date(now).toISOString()).limit(500);
        return error ? [] : (data || []) as OverdueAppointment[];
    }
}
