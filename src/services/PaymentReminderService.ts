/**
 * Due-date reminders of Pix charges already sent to the patient, for any payment plan. Off until the
 * clinic turns them on. Each reminder is claimed before it leaves, so it goes at most once, and nobody
 * is chased while their payment may already be on the way: a proof waiting for the statement, a part
 * already received, an unconfirmed credit of the same value or, after the due date, a statement that
 * does not reach it yet.
 */
import { PAYMENT_SETTINGS_KEY, sanitizePaymentSettings, type ReminderSettings } from '@/config/payment';
import { firstNameOf } from '@/config/whatsapp';
import { REMINDER_HOURS, REMINDER_STALE_DAYS, reminderStep, shiftDay, statementCovers, type ReminderStep } from '@/lib/finance/reminders';
import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import { AlertService } from './AlertService';
import { PatientReceivableService, localDay } from './PatientReceivableService';
import { PixProofService } from './PixProofService';
import { WhatsAppService, type BillingContact, type BillingMessage } from './WhatsAppService';

const SETTINGS_LIMIT = 5000;
const CHARGE_LIMIT = 500;
const SENDS_PER_RUN = 50;
const STALE_MINUTES = 10;

export type ReminderCounts = { organizations: number; sent: number; skipped: number; failed: number };
type Charge = { id: string; patient_id: string; amount_cents: number; due_on: string; pix_payload: string; created_at: string; appointment_ids: string[]; whatsapp_notification_sent_at: string | null };

const brl = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
const longDate = (day: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'long' }).format(new Date(`${day}T12:00:00.000Z`));

export function reminderMessage(rules: ReminderSettings, step: ReminderStep, charge: { amountCents: number; dueOn: string; sessions: number; payload: string },
    contact: BillingContact): BillingMessage {
    const name = firstNameOf(contact.name);
    const patient = contact.forGuardian ? firstNameOf(contact.patientName) : '';
    const amount = brl(charge.amountCents);
    const due = longDate(charge.dueOn);
    return {
        text: [
            `Olá, ${name || 'tudo bem'}!`,
            `Lembrete: o Pix de ${charge.sessions} consulta(s)${patient ? ` de ${patient}` : ''}, no valor de ${amount}, ${step.kind === 'before' ? 'vence' : 'venceu'} em ${due}.`,
            'Pix copia e cola:',
            charge.payload,
            'Se você já pagou, envie o comprovante nesta conversa. A baixa aparece depois da conferência no extrato bancário.',
        ].join('\n\n'),
        template: rules.templateName
            ? { name: rules.templateName, language: rules.templateLanguage, values: [name || 'Paciente', amount, due, charge.payload] }
            : null,
    };
}

export class PaymentReminderService {
    /** Scheduler entry: reminders of every organization that turned them on. */
    static async run(now = Date.now()): Promise<ReminderCounts> {
        const { data, error } = await createAdminClient().from('app_settings').select('organization_id,value')
            .eq('key', PAYMENT_SETTINGS_KEY).limit(SETTINGS_LIMIT);
        if (error || !Array.isArray(data)) throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');
        const total: ReminderCounts = { organizations: 0, sent: 0, skipped: 0, failed: 0 };
        const blocked = await OrganizationService.blockedIds(now);
        for (const row of data as Array<{ organization_id: string; value: unknown }>) {
            if (blocked.has(row.organization_id)) continue;
            const rules = sanitizePaymentSettings(row.value).monthlyBilling.reminders;
            if (!rules.enabled) continue;
            total.organizations++;
            try {
                const result = await PaymentReminderService.runForOrganization(row.organization_id, rules, now);
                total.sent += result.sent;
                total.skipped += result.skipped;
                total.failed += result.failed;
                // A run with nothing to send says nothing about an earlier failure.
                if (result.failed || result.sent) await AlertService.reportBillingJob(row.organization_id, 'pix_reminder', result.failed > 0);
            } catch {
                total.failed++;
                await AlertService.reportBillingJob(row.organization_id, 'pix_reminder', true);
                console.error('[PaymentReminderService] reminders failed for one organization');
            }
        }
        return total;
    }

    private static async runForOrganization(organizationId: string, rules: ReminderSettings, now: number): Promise<Omit<ReminderCounts, 'organizations'>> {
        const counts = { sent: 0, skipped: 0, failed: 0 };
        const db = createAdminClient();
        const timeZone = await PatientReceivableService.timeZone(organizationId);
        const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)));
        if (hour < REMINDER_HOURS.from || hour >= REMINDER_HOURS.until) return counts;
        const today = localDay(timeZone, now);

        // A run interrupted after claiming is never retried: the provider may have the message.
        const stale = await db.from('billing_charge_reminders').update({ status: 'failed', detail: 'stale_attempt_check_conversation' })
            .eq('organization_id', organizationId).eq('status', 'sending')
            .lt('attempted_at', new Date(now - STALE_MINUTES * 60_000).toISOString());
        if (stale.error) throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');

        const reach = rules.afterEveryDays * rules.afterTimes + REMINDER_STALE_DAYS;
        const { data, error } = await db.from('monthly_billing_charges')
            .select('id,patient_id,amount_cents,due_on,pix_payload,created_at,appointment_ids,whatsapp_notification_sent_at')
            .eq('organization_id', organizationId).eq('status', 'open').in('whatsapp_notification_status', ['sent_automatic', 'sent_manual'])
            .gte('due_on', shiftDay(today, -reach)).lte('due_on', shiftDay(today, rules.daysBefore))
            .order('due_on').order('id').limit(CHARGE_LIMIT);
        if (error || !Array.isArray(data)) throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');
        const due = (data as Charge[]).flatMap((charge) => {
            const step = reminderStep(rules, charge.due_on, today);
            // Sent today already: a reminder on top of it would only be noise.
            const justSent = charge.whatsapp_notification_sent_at !== null
                && localDay(timeZone, Date.parse(charge.whatsapp_notification_sent_at)) === today;
            return step && !justSent ? [{ charge, step }] : [];
        });
        if (!due.length) return counts;

        const chargeIds = due.map((entry) => entry.charge.id);
        const patientIds = [...new Set(due.map((entry) => entry.charge.patient_id))];
        const dayStart = new Date(now - 26 * 3_600_000).toISOString();
        const [history, recent, partials, proofs, statements] = await Promise.all([
            PaymentReminderService.history(organizationId, chargeIds),
            db.from('billing_charge_reminders').select('patient_id,status,attempted_at').eq('organization_id', organizationId).gte('attempted_at', dayStart),
            PatientReceivableService.partials(organizationId, chargeIds),
            // If the proofs cannot be read nobody is reminded.
            PixProofService.awaiting(organizationId, { patientIds }, now),
            PatientReceivableService.statements(organizationId),
        ]);
        if (recent.error || !Array.isArray(recent.data)) throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');
        const tried = new Set(history
            .filter((item) => item.status !== 'skipped').map((item) => `${item.charge_id}:${item.kind}:${item.sequence}`));
        // At most one message per patient per day.
        const reminded = new Set((recent.data as Array<{ patient_id: string; status: string; attempted_at: string }>)
            .filter((item) => item.status !== 'skipped' && localDay(timeZone, Date.parse(item.attempted_at)) === today)
            .map((item) => item.patient_id));
        const waiting = new Set(proofs.map((proof) => proof.patientId));
        const unconfirmed = await PatientReceivableService.unconfirmedCredits(organizationId,
            due.map(({ charge }) => ({ id: charge.id, balanceCents: charge.amount_cents })), today);

        for (const { charge, step } of due) {
            if (counts.sent + counts.failed >= SENDS_PER_RUN) break;
            if (tried.has(`${charge.id}:${step.kind}:${step.sequence}`) || reminded.has(charge.patient_id)
                || waiting.has(charge.patient_id) || partials.has(charge.id) || unconfirmed.has(charge.id)) continue;
            if (step.kind === 'after') {
                // A charge issued after its due date needs the statements up to the day it was issued.
                const [from, to] = [localDay(timeZone, Date.parse(charge.created_at)), charge.due_on].sort();
                if (!statementCovers(statements.periods, statements.accountIds, from, to)) continue;
            }
            if (await PaymentReminderService.hasPaidSession(organizationId, charge.appointment_ids)) continue;

            const key = { organization_id: organizationId, charge_id: charge.id, kind: step.kind, sequence: step.sequence };
            if (!await PaymentReminderService.claim(key, charge.patient_id, now)) continue;
            const sent = await WhatsAppService.sendBillingMessage(organizationId, charge.patient_id,
                (contact) => reminderMessage(rules, step, { amountCents: charge.amount_cents, dueOn: charge.due_on, sessions: charge.appointment_ids.length, payload: charge.pix_payload }, contact),
                { userId: null, metadata: { automation: 'payment_reminder', pix_reminder_charge_id: charge.id } })
                .catch(() => ({ ok: false as const, code: 'provider_send_failed' as const, attempted: true }));
            const status = sent.ok ? 'sent' : sent.attempted ? 'failed' : 'skipped';
            await db.from('billing_charge_reminders').update({ status, detail: sent.ok ? null : sent.code })
                .eq('organization_id', organizationId).eq('charge_id', charge.id).eq('kind', step.kind).eq('sequence', step.sequence);
            if (status === 'skipped') { counts.skipped++; continue; }
            reminded.add(charge.patient_id);
            counts[status]++;
        }
        return counts;
    }

    private static async history(organizationId: string, chargeIds: string[]) {
        const rows: Array<{ charge_id: string; kind: string; sequence: number; status: string }> = [];
        const db = createAdminClient();
        // In blocks: a long list of ids does not fit in one request address.
        for (let index = 0; index < chargeIds.length; index += 200) {
            const { data, error } = await db.from('billing_charge_reminders').select('charge_id,kind,sequence,status')
                .eq('organization_id', organizationId).in('charge_id', chargeIds.slice(index, index + 200));
            if (error || !Array.isArray(data)) throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');
            rows.push(...data as typeof rows);
        }
        return rows;
    }

    private static async claim(key: { organization_id: string; charge_id: string; kind: string; sequence: number }, patientId: string, now: number): Promise<boolean> {
        const db = createAdminClient();
        const attempt = { status: 'sending', detail: null, attempted_at: new Date(now).toISOString() };
        const inserted = await db.from('billing_charge_reminders').insert({ ...key, patient_id: patientId, ...attempt });
        if (!inserted.error) return true;
        if (inserted.error.code !== '23505') throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');
        // Only an attempt that sent nothing may be taken again.
        const retaken = await db.from('billing_charge_reminders').update(attempt).eq('organization_id', key.organization_id)
            .eq('charge_id', key.charge_id).eq('kind', key.kind).eq('sequence', key.sequence).eq('status', 'skipped').select('charge_id');
        if (retaken.error) throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');
        return Boolean(retaken.data?.length);
    }

    private static async hasPaidSession(organizationId: string, appointmentIds: string[]): Promise<boolean> {
        const { data, error } = await createAdminClient().from('appointments').select('id')
            .eq('organization_id', organizationId).eq('payment_status', 'paid').in('id', appointmentIds).limit(1);
        if (error || !Array.isArray(data)) throw new Error('PAYMENT_REMINDERS_UNAVAILABLE');
        return data.length > 0;
    }
}
