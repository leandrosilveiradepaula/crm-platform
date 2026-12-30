import { isPixRecipientReady, PAYMENT_SETTINGS_KEY, sanitizePaymentSettings, type PaymentSettings } from '@/config/payment';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings, zonedTimeToUtc } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import { AlertService } from './AlertService';
import { WhatsAppService } from '@/services/WhatsAppService';

const PAGE_LIMIT = 5000;
const DELIVERY_BATCH = 50;
const DELIVERY_CONCURRENCY = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ChargeRow = { id: unknown; patient_id: unknown; created_at: unknown; whatsapp_notification_status: unknown };

function localDayRange(timeZone: string, now: number): { from: string; until: string } {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(now));
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const year = value('year');
    const month = value('month');
    const day = value('day');
    const from = zonedTimeToUtc(year, month, day, 0, 0, timeZone);
    const nextLocalDay = new Date(Date.UTC(year, month - 1, day + 1));
    const until = zonedTimeToUtc(nextLocalDay.getUTCFullYear(), nextLocalDay.getUTCMonth() + 1,
        nextLocalDay.getUTCDate(), 0, 0, timeZone);
    if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until) throw new Error('PIX_WHATSAPP_DAY_RANGE_INVALID');
    return { from: new Date(from).toISOString(), until: new Date(until).toISOString() };
}

export class MonthlyPixWhatsAppService {
    /** Queues today's new charges and drains opted-in automatic charges awaiting delivery. */
    static async runAutomaticNotifications(now = Date.now()): Promise<{
        organizations: number; queued: number; sent: number; suppressed: number; needsReview: number; skipped: number; failed: number;
    }> {
        const db = createAdminClient();
        const { data, error } = await db.from('app_settings').select('organization_id,value')
            .eq('key', PAYMENT_SETTINGS_KEY).limit(PAGE_LIMIT + 1);
        if (error || !Array.isArray(data) || data.length > PAGE_LIMIT) throw new Error('PIX_WHATSAPP_SETTINGS_UNAVAILABLE');

        const total = { organizations: 0, queued: 0, sent: 0, suppressed: 0, needsReview: 0, skipped: 0, failed: 0 };
        const blocked = await OrganizationService.blockedIds(now);
        for (const row of data as Array<{ organization_id: string; value: unknown }>) {
            if (blocked.has(row.organization_id)) continue;
            const payment = sanitizePaymentSettings(row.value);
            if (!payment.monthlyBilling.automaticPixWhatsAppEnabled || !payment.monthlyBilling.automaticPixIssuanceEnabled) {
                // Turning automation off must not leave a delayed send to be
                // delivered unexpectedly if the setting is enabled again later.
                const db = createAdminClient();
                const { error: suppressError } = await db.from('monthly_billing_charges').update({
                    whatsapp_notification_status: 'suppressed',
                    whatsapp_notification_detail: 'automatic_delivery_disabled',
                }).eq('organization_id', row.organization_id).eq('status', 'open')
                    .eq('whatsapp_notification_status', 'pending');
                if (suppressError) {
                    total.failed++;
                    console.error('[MonthlyPixWhatsAppService] could not suppress pending sends for one organization');
                }
                continue;
            }
            if (!payment.monthlyBilling.startsOn || !isPixRecipientReady(payment.monthlyBilling.pixRecipient)) continue;
            total.organizations++;
            try {
                const result = await MonthlyPixWhatsAppService.deliverForOrganization(row.organization_id, payment, now);
                total.queued += result.queued;
                total.sent += result.sent;
                total.suppressed += result.suppressed;
                total.needsReview += result.needsReview;
                total.skipped += result.skipped;
                await AlertService.reportBillingJob(row.organization_id, 'pix_delivery', false);
            } catch {
                total.failed++;
                await AlertService.reportBillingJob(row.organization_id, 'pix_delivery', true);
                console.error('[MonthlyPixWhatsAppService] automatic delivery failed for one organization');
            }
        }
        return total;
    }

    private static async deliverForOrganization(organizationId: string, payment: PaymentSettings, now: number): Promise<{
        queued: number; sent: number; suppressed: number; needsReview: number; skipped: number;
    }> {
        const db = createAdminClient();
        const { data: schedulingRow, error: schedulingError } = await db.from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle();
        if (schedulingError) throw new Error('PIX_WHATSAPP_SCHEDULING_SETTINGS_UNAVAILABLE');
        const scheduling = sanitizeSchedulingSettings(schedulingRow?.value);
        const day = localDayRange(scheduling.timeZone, now);
        const count = { queued: 0, sent: 0, suppressed: 0, needsReview: 0, skipped: 0 };

        // A process interrupted after claiming must never be retried blindly; the provider may have accepted it.
        const staleBefore = new Date(now - 10 * 60_000).toISOString();
        const { data: staleRows, error: staleError } = await db.from('monthly_billing_charges')
            .select('id,patient_id').eq('organization_id', organizationId).eq('whatsapp_notification_status', 'sending')
            .lte('whatsapp_notification_attempted_at', staleBefore).limit(DELIVERY_BATCH);
        if (staleError || !Array.isArray(staleRows)) throw new Error('PIX_WHATSAPP_STALE_QUEUE_UNAVAILABLE');
        for (const value of staleRows as Array<{ id: string; patient_id: string }>) {
            const { data: moved } = await db.from('monthly_billing_charges').update({
                whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'stale_attempt_check_conversation',
            }).eq('id', value.id).eq('organization_id', organizationId).eq('whatsapp_notification_status', 'sending')
                .select('id').maybeSingle();
            if (!moved) continue;
            count.needsReview++;
            await AlertService.tryRaise(organizationId, 'charge_send_failed', { ref: value.id, leadId: value.patient_id });
        }

        const { data: candidates, error: candidatesError } = await db.from('monthly_billing_charges')
            .select('id,patient_id,created_at,whatsapp_notification_status')
            .eq('organization_id', organizationId).eq('status', 'open').eq('created_via', 'automatic')
            .gte('created_at', day.from).lt('created_at', day.until)
            .in('whatsapp_notification_status', ['not_queued', 'pending']).limit(PAGE_LIMIT + 1);
        if (candidatesError || !Array.isArray(candidates) || candidates.length > PAGE_LIMIT) throw new Error('PIX_WHATSAPP_QUEUE_UNAVAILABLE');
        const rows = candidates as ChargeRow[];
        if (rows.some((row) => typeof row.id !== 'string' || !UUID.test(row.id)
            || typeof row.patient_id !== 'string' || !UUID.test(row.patient_id)
            || typeof row.created_at !== 'string' || !Number.isFinite(Date.parse(row.created_at)))) {
            throw new Error('PIX_WHATSAPP_QUEUE_INVALID');
        }

        if (rows.length) {
            const patientIds = [...new Set(rows.map((row) => row.patient_id as string))];
            const { data: preferences, error: preferenceError } = await db.from('patient_monthly_due_preferences')
                .select('lead_id,whatsapp_billing_opt_in').eq('organization_id', organizationId).in('lead_id', patientIds);
            if (preferenceError || !Array.isArray(preferences)) throw new Error('PIX_WHATSAPP_CONSENT_UNAVAILABLE');
            const { data: guardians, error: guardianError } = await db.from('patient_financial_guardians')
                .select('lead_id,whatsapp_billing_opt_in').eq('organization_id', organizationId).eq('enabled', true).in('lead_id', patientIds);
            if (guardianError || !Array.isArray(guardians)) throw new Error('PIX_WHATSAPP_CONSENT_UNAVAILABLE');
            // With an enabled guardian only the guardian's consent counts; the patient's does not carry over.
            const guarded = new Map((guardians as Array<{ lead_id: string; whatsapp_billing_opt_in: boolean }>)
                .map((row) => [row.lead_id, row.whatsapp_billing_opt_in === true]));
            const optedIn = new Set((preferences as Array<{ lead_id: string; whatsapp_billing_opt_in: boolean }>)
                .filter((row) => row.whatsapp_billing_opt_in === true && !guarded.has(row.lead_id)).map((row) => row.lead_id));
            for (const [leadId, opted] of guarded) if (opted) optedIn.add(leadId);

            for (const row of rows) {
                if (row.whatsapp_notification_status !== 'not_queued') continue;
                const shouldQueue = optedIn.has(row.patient_id as string);
                const nextStatus = shouldQueue ? 'pending' : 'suppressed';
                const { data: changed, error: queueError } = await db.from('monthly_billing_charges').update({
                    whatsapp_notification_status: nextStatus,
                    whatsapp_notification_detail: shouldQueue ? null : 'patient_consent_missing',
                }).eq('id', row.id as string).eq('organization_id', organizationId).eq('status', 'open')
                    .eq('whatsapp_notification_status', 'not_queued').select('id').maybeSingle();
                if (queueError) throw new Error('PIX_WHATSAPP_QUEUE_FAILED');
                if (changed) {
                    if (shouldQueue) count.queued++;
                    else count.suppressed++;
                }
            }
        }

        const { data: pending, error: pendingError } = await db.from('monthly_billing_charges')
            .select('id,patient_id').eq('organization_id', organizationId).eq('status', 'open')
            .eq('created_via', 'automatic').eq('whatsapp_notification_status', 'pending')
            // Continue an earlier day's backlog in subsequent daily cron runs.
            .order('created_at').order('id').limit(DELIVERY_BATCH);
        if (pendingError || !Array.isArray(pending)) throw new Error('PIX_WHATSAPP_PENDING_UNAVAILABLE');
        let next = 0;
        const worker = async () => {
            while (next < pending.length) {
                const index = next++;
                const row = pending[index] as { id: string; patient_id: string };
                const attemptedAt = new Date(now).toISOString();
                const { data: claim, error: claimError } = await db.from('monthly_billing_charges').update({
                    whatsapp_notification_status: 'sending', whatsapp_notification_attempted_at: attemptedAt,
                    whatsapp_notification_detail: null,
                }).eq('id', row.id).eq('organization_id', organizationId).eq('status', 'open')
                    .eq('whatsapp_notification_status', 'pending').select('id').maybeSingle();
                if (claimError) { count.needsReview++; continue; }
                if (!claim) { count.skipped++; continue; }

                const sent = await WhatsAppService.sendAutomaticMonthlyPixCharge(
                    organizationId, row.id, payment.monthlyBilling.pixWhatsAppTemplateName,
                    payment.monthlyBilling.pixWhatsAppTemplateLanguage,
                ).catch(() => ({ ok: false as const, code: 'automatic_send_unexpected_failure' }));
                if (!sent.ok) {
                    const suppressed = sent.code === 'consent_missing_or_revoked' || sent.code === 'phone_changed_since_consent';
                    await db.from('monthly_billing_charges').update({
                        whatsapp_notification_status: suppressed ? 'suppressed' : 'needs_review',
                        whatsapp_notification_detail: sent.code.slice(0, 80),
                    }).eq('id', row.id).eq('organization_id', organizationId).eq('whatsapp_notification_status', 'sending');
                    if (suppressed) count.suppressed++;
                    else {
                        count.needsReview++;
                        await AlertService.tryRaise(organizationId, 'charge_send_failed', { ref: row.id, leadId: row.patient_id });
                    }
                    continue;
                }
                const { error: sentStateError } = await db.from('monthly_billing_charges').update({
                    whatsapp_notification_status: 'sent_automatic',
                    whatsapp_notification_sent_at: new Date(now).toISOString(),
                    whatsapp_notification_message_id: sent.externalId,
                    whatsapp_notification_detail: null,
                }).eq('id', row.id).eq('organization_id', organizationId).eq('status', 'open')
                    .eq('whatsapp_notification_status', 'sending');
                if (sentStateError) {
                    await db.from('monthly_billing_charges').update({
                        whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'provider_sent_state_save_failed',
                    }).eq('id', row.id).eq('organization_id', organizationId).eq('whatsapp_notification_status', 'sending');
                    count.needsReview++;
                    await AlertService.tryRaise(organizationId, 'charge_send_failed', { ref: row.id, leadId: row.patient_id });
                } else count.sent++;
            }
        };
        await Promise.all(Array.from({ length: Math.min(DELIVERY_CONCURRENCY, pending.length) }, () => worker()));
        return count;
    }
}
