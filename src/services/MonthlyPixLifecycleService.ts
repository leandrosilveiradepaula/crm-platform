import { createAdminClient } from '@/lib/supabase/admin';
import { WhatsAppService } from '@/services/WhatsAppService';
import { isInsideCustomerWindow } from '@/config/whatsapp';
import { PAYMENT_SETTINGS_KEY, sanitizePaymentSettings } from '@/config/payment';
import { validateStaticBankPixPayload } from '@/config/pix';

const BATCH = 50;
const digits = (value: unknown) => typeof value === 'string' ? value.replace(/\D/g, '') : '';
type Delivery = { id: string; organization_id: string; charge_id: string; delivery_type: 'receipt' | 'reminder'; status: string };

export type ReminderReviewItem = { id: string; patientName: string; amountCents: number; dueOn: string; detail: string | null };

export function monthlyPixReminderDueOn(value: string): string | null {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
}

export class MonthlyPixLifecycleService {
    static async listReminderReviews(organizationId: string): Promise<ReminderReviewItem[]> {
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_pix_deliveries').select('id,charge_id,detail')
            .eq('organization_id', organizationId).eq('delivery_type', 'reminder').eq('status', 'needs_review')
            .order('created_at', { ascending: false }).limit(100);
        if (error || !Array.isArray(data) || !data.length) return [];
        const ids = data.map((row: { charge_id: string }) => row.charge_id);
        const { data: charges, error: chargeError } = await db.from('monthly_billing_charges')
            .select('id,patient_id,amount_cents,due_on').eq('organization_id', organizationId).in('id', ids).eq('status', 'open');
        if (chargeError || !Array.isArray(charges)) return [];
        const patientIds = [...new Set(charges.map((row: { patient_id: string }) => row.patient_id))];
        const { data: leads, error: leadError } = await db.from('leads').select('id,contact_name,company')
            .eq('organization_id', organizationId).in('id', patientIds);
        if (leadError || !Array.isArray(leads)) return [];
        const leadMap = new Map(leads.map((row: { id: string; contact_name: string | null; company: string | null }) => [row.id, row.contact_name?.trim() || row.company?.trim() || 'Paciente']));
        const chargeMap = new Map(charges.map((row: { id: string; patient_id: string; amount_cents: number; due_on: string }) => [row.id, row]));
        return data.flatMap((row: { id: string; charge_id: string; detail: string | null }) => {
            const charge = chargeMap.get(row.charge_id);
            return charge ? [{ id: row.id, patientName: leadMap.get(charge.patient_id) || 'Paciente', amountCents: charge.amount_cents, dueOn: charge.due_on, detail: row.detail }] : [];
        });
    }

    /** Finance captures a fresh bank generated static Pix code, validated against this charge and tenant's receiving profile. */
    static async registerReminderCode(organizationId: string, userId: string, deliveryId: string, payload: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
        if (typeof payload !== 'string' || payload.length > 512) return { ok: false, message: 'Código Pix inválido.' };
        const db = createAdminClient();
        const { data: delivery, error } = await db.from('monthly_pix_deliveries').select('id,charge_id,status')
            .eq('organization_id', organizationId).eq('id', deliveryId).eq('delivery_type', 'reminder').eq('status', 'needs_review').maybeSingle();
        if (error || !delivery) return { ok: false, message: 'Lembrete indisponível para revisão.' };
        const { data: charge, error: chargeError } = await db.from('monthly_billing_charges').select('id,amount_cents,status,pix_payload')
            .eq('organization_id', organizationId).eq('id', delivery.charge_id).maybeSingle();
        if (chargeError || !charge || charge.status !== 'open') return { ok: false, message: 'A cobrança não está mais aberta.' };
        if (typeof charge.pix_payload === 'string' && payload.trim() === charge.pix_payload) {
            return { ok: false, message: 'Gere um código Pix novo no banco; o código da cobrança original não pode ser reutilizado.' };
        }
        const { data: setting, error: settingError } = await db.from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle();
        if (settingError || !setting) return { ok: false, message: 'Configuração Pix indisponível.' };
        const payment = sanitizePaymentSettings(setting.value);
        const profiles = payment.monthlyBilling.pixRecipientProfiles.filter((profile) => profile.active);
        let valid = false;
        for (const profile of profiles) {
            try {
                validateStaticBankPixPayload({ payload, expectedAmountCents: Number(charge.amount_cents), expectedRecipient: profile });
                valid = true; break;
            } catch { /* try the organization's other active receiving accounts */ }
        }
        if (!valid) return { ok: false, message: 'O código deve ser novo, estático e corresponder ao valor e a uma conta ativa da organização.' };
        const { error: saveError } = await db.from('monthly_pix_deliveries').update({
            fresh_pix_payload: payload.trim(), fresh_pix_registered_by: userId, fresh_pix_registered_at: new Date().toISOString(),
            status: 'pending', detail: null, updated_at: new Date().toISOString(),
        }).eq('organization_id', organizationId).eq('id', deliveryId).eq('status', 'needs_review');
        return saveError ? { ok: false, message: 'Não foi possível registrar o novo código Pix.' } : { ok: true };
    }
    /** Queue only D+1 reminders; delivery attempts are idempotent and provider calls stay outside DB transactions. */
    static async run(now = new Date()): Promise<{ queued: number; sent: number; suppressed: number; needsReview: number; failed: number }> {
        const db = createAdminClient();
        const today = now.toISOString().slice(0, 10);
        const { data: due, error: dueError } = await db.from('monthly_billing_charges')
            .select('id,organization_id,due_on').eq('status', 'open').eq('due_on', new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)).limit(500);
        if (dueError || !Array.isArray(due)) throw new Error('PIX_LIFECYCLE_DUE_UNAVAILABLE');
        const organizationIds = [...new Set((due as Array<{ organization_id: string }>).map((charge) => charge.organization_id))];
        const settingsResult = organizationIds.length
            ? await db.from('app_settings').select('organization_id,value').eq('key', PAYMENT_SETTINGS_KEY).in('organization_id', organizationIds)
            : { data: [], error: null };
        if (settingsResult.error || !Array.isArray(settingsResult.data)) throw new Error('PIX_LIFECYCLE_SETTINGS_UNAVAILABLE');
        const remindersEnabled = new Map((settingsResult.data as Array<{ organization_id: string; value: unknown }>).map((row) => [
            row.organization_id, sanitizePaymentSettings(row.value).monthlyBilling.automaticPixWhatsAppEnabled,
        ]));
        let queued = 0;
        for (const charge of due as Array<{ id: string; organization_id: string; due_on: string }>) {
            if (monthlyPixReminderDueOn(charge.due_on) !== today) continue;
            if (!remindersEnabled.get(charge.organization_id)) continue;
            const { error } = await db.from('monthly_pix_deliveries').upsert({
                organization_id: charge.organization_id, charge_id: charge.id,
                delivery_type: 'reminder', idempotency_key: `reminder:${charge.id}`,
            }, { onConflict: 'organization_id,idempotency_key', ignoreDuplicates: true });
            if (error) throw new Error('PIX_LIFECYCLE_QUEUE_FAILED');
            queued++;
        }
        const summary = { queued, sent: 0, suppressed: 0, needsReview: 0, failed: 0 };
        const staleBefore = new Date(now.getTime() - 10 * 60_000).toISOString();
        const { data: stale, error: staleError } = await db.from('monthly_pix_deliveries').update({
            status: 'needs_review', detail: 'provider_outcome_uncertain', updated_at: now.toISOString(),
        }).eq('status', 'sending').lt('attempted_at', staleBefore).select('id');
        if (staleError) throw new Error('PIX_LIFECYCLE_STALE_CHECK_FAILED');
        summary.needsReview += stale?.length || 0;
        const { data: rows, error } = await db.from('monthly_pix_deliveries')
            .select('id,organization_id,charge_id,delivery_type,status').eq('status', 'pending')
            .order('created_at').limit(BATCH);
        if (error || !Array.isArray(rows)) throw new Error('PIX_LIFECYCLE_OUTBOX_UNAVAILABLE');
        for (const row of rows as Delivery[]) {
            const { data: claimed, error: claimError } = await db.from('monthly_pix_deliveries').update({
                status: 'sending', attempted_at: now.toISOString(), updated_at: now.toISOString(), detail: null,
            }).eq('id', row.id).eq('status', 'pending').select('id').maybeSingle();
            if (claimError) { summary.failed++; continue; }
            if (!claimed) continue;
            try {
                const outcome = row.delivery_type === 'receipt'
                    ? await MonthlyPixLifecycleService.sendReceipt(row)
                    : await MonthlyPixLifecycleService.processReminder(row, today);
                if (outcome.state === 'sent') {
                    const { error: saveError } = await db.from('monthly_pix_deliveries').update({
                        status: 'sent', provider_message_id: outcome.externalId, sent_at: now.toISOString(), updated_at: now.toISOString(),
                    }).eq('id', row.id).eq('status', 'sending');
                    if (saveError) {
                        await db.from('monthly_pix_deliveries').update({ status: 'needs_review', detail: 'provider_sent_state_save_failed' }).eq('id', row.id).eq('status', 'sending');
                        summary.needsReview++;
                    } else summary.sent++;
                } else {
                    await db.from('monthly_pix_deliveries').update({ status: outcome.state, detail: outcome.reason, updated_at: now.toISOString() })
                        .eq('id', row.id).eq('status', 'sending');
                    if (outcome.state === 'suppressed') summary.suppressed++;
                    else summary.needsReview++;
                }
            } catch {
                // Any exception after calling the provider is ambiguous. Never retry blindly.
                await db.from('monthly_pix_deliveries').update({ status: 'needs_review', detail: 'provider_outcome_uncertain', updated_at: now.toISOString() })
                    .eq('id', row.id).eq('status', 'sending');
                summary.needsReview++;
            }
        }
        return summary;
    }

    private static async sendReceipt(delivery: Delivery): Promise<{ state: 'sent'; externalId: string } | { state: 'suppressed' | 'needs_review'; reason: string }> {
        const db = createAdminClient();
        const { data: charge, error } = await db.from('monthly_billing_charges').select('id,patient_id,amount_cents,paid_at,status')
            .eq('organization_id', delivery.organization_id).eq('id', delivery.charge_id).maybeSingle();
        if (error || !charge) return { state: 'needs_review', reason: 'charge_unavailable' };
        if (charge.status !== 'paid') return { state: 'suppressed', reason: 'charge_not_paid' };
        const [{ data: lead, error: leadError }, { data: consent, error: consentError }] = await Promise.all([
            db.from('leads').select('id,contact_name,company,phone,mobile_phone').eq('organization_id', delivery.organization_id).eq('id', charge.patient_id).maybeSingle(),
            db.from('patient_monthly_due_preferences').select('whatsapp_billing_opt_in,whatsapp_billing_opt_in_phone')
                .eq('organization_id', delivery.organization_id).eq('lead_id', charge.patient_id).maybeSingle(),
        ]);
        if (leadError || consentError || !lead) return { state: 'needs_review', reason: 'patient_authorization_unavailable' };
        const phone = digits(lead.mobile_phone || lead.phone);
        if (consent?.whatsapp_billing_opt_in !== true) return { state: 'suppressed', reason: 'consent_missing_or_revoked' };
        if (!phone || digits(consent.whatsapp_billing_opt_in_phone) !== phone) return { state: 'suppressed', reason: 'phone_changed_since_consent' };
        const { data: conversations, error: conversationError } = await db.from('omnichannel_conversations')
            .select('id,external_id,is_simulated').eq('organization_id', delivery.organization_id).eq('lead_id', lead.id)
            .eq('channel', 'whatsapp').order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(20);
        if (conversationError || !Array.isArray(conversations)) return { state: 'needs_review', reason: 'conversation_lookup_failed' };
        const conversation = conversations.find((item: { external_id: string | null; is_simulated: boolean }) => !item.is_simulated && digits(item.external_id) === phone);
        if (!conversation) return { state: 'needs_review', reason: 'whatsapp_conversation_missing' };
        const name = lead.contact_name?.trim() || lead.company?.trim() || 'Paciente';
        const amount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(charge.amount_cents) / 100);
        const { data: setting, error: settingError } = await db.from('app_settings').select('value')
            .eq('organization_id', delivery.organization_id).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle();
        if (settingError || !setting) return { state: 'needs_review', reason: 'payment_settings_unavailable' };
        const payment = sanitizePaymentSettings(setting.value);
        const paidOn = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'short' }).format(new Date(charge.paid_at));
        const result = await WhatsAppService.sendAutomated(delivery.organization_id, conversation.id, {
            kind: 'receipt', text: `Olá, ${name}. Confirmamos o recebimento do pagamento de ${amount} em ${paidOn}. Este é um recibo simples de quitação, sem caráter fiscal.`,
            template: payment.monthlyBilling.pixReceiptWhatsAppTemplateName ? {
                name: payment.monthlyBilling.pixReceiptWhatsAppTemplateName,
                language: payment.monthlyBilling.pixReceiptWhatsAppTemplateLanguage,
                values: [name, amount, paidOn],
            } : null,
        });
        return result.ok ? { state: 'sent', externalId: result.externalId } : { state: 'needs_review', reason: 'receipt_send_requires_review' };
    }

    private static async processReminder(delivery: Delivery, today: string): Promise<{ state: 'sent'; externalId: string } | { state: 'suppressed' | 'needs_review'; reason: string }> {
        const db = createAdminClient();
        const { data: charge, error } = await db.from('monthly_billing_charges').select('id,status,due_on,amount_cents,patient_id,appointment_ids')
            .eq('organization_id', delivery.organization_id).eq('id', delivery.charge_id).maybeSingle();
        if (error || !charge) return { state: 'needs_review', reason: 'charge_unavailable' };
        if (charge.status !== 'open') return { state: 'suppressed', reason: 'charge_not_open' };
        if (monthlyPixReminderDueOn(charge.due_on) !== today) return { state: 'suppressed', reason: 'outside_d_plus_one' };
        const { data: proofs, error: proofError } = await db.from('monthly_pix_receipts').select('id')
            .eq('organization_id', delivery.organization_id).eq('charge_id', delivery.charge_id)
            .in('ingest_status', ['pending', 'stored']).limit(1);
        if (proofError) return { state: 'needs_review', reason: 'proof_check_unavailable' };
        if (proofs?.length) return { state: 'suppressed', reason: 'proof_pending_finance_review' };
        // An OFX credit that could match this charge needs human reconciliation.
        const { data: chargeValue, error: valueError } = await db.from('monthly_billing_charges').select('amount_cents').eq('id', delivery.charge_id).single();
        if (valueError || !chargeValue) return { state: 'needs_review', reason: 'charge_value_unavailable' };
        const { data: credits, error: creditError } = await db.from('pix_bank_statement_transactions').select('id')
            .eq('organization_id', delivery.organization_id).eq('amount_cents', chargeValue.amount_cents).is('matched_charge_id', null).limit(1);
        if (creditError) return { state: 'needs_review', reason: 'ofx_review_check_unavailable' };
        if (credits?.length) return { state: 'suppressed', reason: 'possible_ofx_credit_pending_review' };
        const [{ data: lead, error: leadError }, { data: consent, error: consentError }] = await Promise.all([
            db.from('leads').select('id,contact_name,company,phone,mobile_phone').eq('organization_id', delivery.organization_id).eq('id', charge.patient_id).maybeSingle(),
            db.from('patient_monthly_due_preferences').select('whatsapp_billing_opt_in,whatsapp_billing_opt_in_phone')
                .eq('organization_id', delivery.organization_id).eq('lead_id', charge.patient_id).maybeSingle(),
        ]);
        if (leadError || consentError || !lead) return { state: 'needs_review', reason: 'patient_authorization_unavailable' };
        const phone = digits(lead.mobile_phone || lead.phone);
        if (consent?.whatsapp_billing_opt_in !== true) return { state: 'suppressed', reason: 'consent_missing_or_revoked' };
        if (!phone || digits(consent.whatsapp_billing_opt_in_phone) !== phone) return { state: 'suppressed', reason: 'phone_changed_since_consent' };
        const { data: outbox, error: outboxError } = await db.from('monthly_pix_deliveries').select('fresh_pix_payload')
            .eq('organization_id', delivery.organization_id).eq('id', delivery.id).maybeSingle();
        if (outboxError || !outbox || typeof outbox.fresh_pix_payload !== 'string') return { state: 'needs_review', reason: 'fresh_pix_code_required_from_finance' };
        const { data: conversations, error: conversationError } = await db.from('omnichannel_conversations')
            .select('id,external_id,is_simulated,last_inbound_at').eq('organization_id', delivery.organization_id).eq('lead_id', lead.id)
            .eq('channel', 'whatsapp').order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(20);
        if (conversationError || !Array.isArray(conversations)) return { state: 'needs_review', reason: 'conversation_lookup_failed' };
        const conversation = conversations.find((item: { id: string; external_id: string | null; is_simulated: boolean }) => !item.is_simulated && digits(item.external_id) === phone);
        if (!conversation) return { state: 'needs_review', reason: 'whatsapp_conversation_missing' };
        const { data: setting, error: settingError } = await db.from('app_settings').select('value')
            .eq('organization_id', delivery.organization_id).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle();
        if (settingError || !setting) return { state: 'needs_review', reason: 'payment_settings_unavailable' };
        const payment = sanitizePaymentSettings(setting.value);
        if (!payment.monthlyBilling.automaticPixWhatsAppEnabled) return { state: 'suppressed', reason: 'automatic_whatsapp_disabled' };
        if (!isInsideCustomerWindow(conversation.last_inbound_at) && !payment.monthlyBilling.pixWhatsAppTemplateName) {
            return { state: 'needs_review', reason: 'approved_template_required_outside_24h' };
        }
        const { data: latestCharge, error: latestChargeError } = await db.from('monthly_billing_charges').select('status')
            .eq('organization_id', delivery.organization_id).eq('id', delivery.charge_id).maybeSingle();
        if (latestChargeError || !latestCharge) return { state: 'needs_review', reason: 'charge_recheck_unavailable' };
        if (latestCharge.status !== 'open') return { state: 'suppressed', reason: 'charge_not_open' };
        const name = lead.contact_name?.trim() || lead.company?.trim() || 'Paciente';
        const amount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(charge.amount_cents) / 100);
        const due = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'long' }).format(new Date(`${charge.due_on}T12:00:00.000Z`));
        const body = `Olá, ${name}! Segue o lembrete do Pix referente a ${Array.isArray(charge.appointment_ids) ? charge.appointment_ids.length : 1} consulta(s), no valor de ${amount}, com vencimento em ${due}.\n\nPix copia e cola:\n${outbox.fresh_pix_payload}`;
        const result = await WhatsAppService.sendAutomated(delivery.organization_id, conversation.id, {
            kind: 'reminder', text: body,
            template: payment.monthlyBilling.pixWhatsAppTemplateName ? {
                name: payment.monthlyBilling.pixWhatsAppTemplateName,
                language: payment.monthlyBilling.pixWhatsAppTemplateLanguage,
                values: [name.split(/\s+/)[0] || 'Paciente', String(Array.isArray(charge.appointment_ids) ? charge.appointment_ids.length : 1), amount, due, outbox.fresh_pix_payload],
            } : null,
        });
        return result.ok ? { state: 'sent', externalId: result.externalId } : { state: 'needs_review', reason: 'reminder_send_requires_review' };
    }
}
