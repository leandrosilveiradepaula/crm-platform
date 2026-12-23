import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_PAYMENT_SETTINGS, cancellationCharged, cancellationRuleText, isMonthlyBillingStartDate, paymentAgentNote, paymentDueAt, sanitizePaymentSettings,
} from '../src/config/payment';
import { retryOnCreditLock } from '../src/lib/supabase/credit-retry';

const HOUR = 3_600_000;
const now = Date.parse('2026-12-03T12:00:00Z');
const at = (hours: number) => new Date(now + hours * HOUR).toISOString();

describe('Pagamento', () => {
    it('starts with the clinic rule: three payment methods, first appointment on the day, cancellation free with 48 hours', () => {
        const settings = sanitizePaymentSettings(null);
        expect(settings.methods).toEqual(['Ao final de cada consulta', 'No agendamento', 'Mensal']);
        expect(settings.firstVisit.mode).toBe('on_day');
        expect(settings.cancellation).toEqual({ enabled: true, freeHours: 48 });
        expect(settings.monthlyBilling.startsOn).toBeNull();
        expect(DEFAULT_PAYMENT_SETTINGS.methods).toHaveLength(3);
    });

    it('stores only a real calendar date for the future monthly billing boundary', () => {
        expect(isMonthlyBillingStartDate(null)).toBe(true);
        expect(isMonthlyBillingStartDate('2027-01-05')).toBe(true);
        expect(isMonthlyBillingStartDate('2027-02-29')).toBe(false);
        expect(isMonthlyBillingStartDate('2027-1-05')).toBe(false);
        expect(sanitizePaymentSettings({ monthlyBilling: { startsOn: '2027-01-05' } }).monthlyBilling.startsOn).toBe('2027-01-05');
        expect(sanitizePaymentSettings({ monthlyBilling: { startsOn: '2027-02-29' } }).monthlyBilling.startsOn).toBeNull();
        const ui = readFileSync('src/components/settings/PaymentSettings.tsx', 'utf8');
        expect(ui).toContain('Primeiro dia elegível');
        expect(ui).toContain('a automação ainda não está ativa');
    });

    it('cleans the methods: trims, drops blanks and repeats, caps the list', () => {
        const settings = sanitizePaymentSettings({ methods: ['  Mensal ', 'mensal', '', 7, ...Array.from({ length: 20 }, (_, i) => `Forma ${i}`)] });
        expect(settings.methods[0]).toBe('Mensal');
        expect(settings.methods).toHaveLength(10);
        expect(new Set(settings.methods.map((item) => item.toLowerCase())).size).toBe(10);
    });

    it('only asks for payment in advance when there are instructions to send', () => {
        expect(sanitizePaymentSettings({ firstVisit: { mode: 'advance', instructions: '  ' } }).firstVisit.mode).toBe('on_day');
        const advance = sanitizePaymentSettings({ firstVisit: { mode: 'advance', instructions: 'Pix 123, R$ 150', holdHours: 6 } });
        expect(advance.firstVisit).toEqual({ mode: 'advance', instructions: 'Pix 123, R$ 150', holdHours: 6 });
        // Values outside the lists fall back to the defaults.
        expect(sanitizePaymentSettings({ firstVisit: { mode: 'later', holdHours: 5 }, cancellation: { freeHours: 30 } })).toMatchObject({
            firstVisit: { mode: 'on_day', holdHours: 24 }, cancellation: { freeHours: 48 },
        });
    });

    it('charges a cancellation made with less notice than the free period, configurable', () => {
        const rule = sanitizePaymentSettings(null);
        expect(cancellationCharged(rule, at(47), now)).toBe(true);
        expect(cancellationCharged(rule, at(48), now)).toBe(false);
        expect(cancellationCharged(rule, at(72), now)).toBe(false);
        const day = sanitizePaymentSettings({ cancellation: { enabled: true, freeHours: 24 } });
        expect(cancellationCharged(day, at(30), now)).toBe(false);
        expect(cancellationCharged(day, at(10), now)).toBe(true);
        const off = sanitizePaymentSettings({ cancellation: { enabled: false } });
        expect(cancellationCharged(off, at(1), now)).toBe(false);
        expect(cancellationRuleText(off)).toBeNull();
        expect(cancellationRuleText(rule)).toContain('48 horas');
    });

    it('holds an unpaid first appointment for the chosen hours, never later than two hours before it', () => {
        const settings = sanitizePaymentSettings({ firstVisit: { mode: 'advance', instructions: 'Pix', holdHours: 24 } });
        expect(paymentDueAt(settings, at(72), now)).toBe(at(24));
        expect(paymentDueAt(settings, at(10), now)).toBe(at(8));
        // A slot starting very soon still gives half an hour.
        expect(paymentDueAt(settings, at(1), now)).toBe(at(0.5));
    });

    it('tells the assistant the methods, the first appointment and the cancellation rule', () => {
        const note = paymentAgentNote(sanitizePaymentSettings({ firstVisit: { mode: 'advance', instructions: 'Pix' } }));
        expect(note).toContain('Mensal');
        expect(note).toContain('antecipadamente');
        expect(note).toContain('Regra de cancelamento');
        expect(note).toContain('nunca fale de cobrança ou isenção');
        expect(note).not.toContain('Informe a regra');
        expect(paymentAgentNote(sanitizePaymentSettings({ firstVisit: { mode: 'free' }, cancellation: { enabled: false } }))).not.toContain('cancelamento');
    });

    it('keeps payment writes inside the organization and behind the right permissions', () => {
        const service = readFileSync('src/services/PaymentService.ts', 'utf8');
        for (const statement of service.split(/(?=supabase\.from\()/).slice(1)) {
            if (statement.includes(".eq('payment_status', 'pending').eq('status', 'confirmed')")) continue; // overdue(): the cron job across organizations
            expect(statement.includes(".eq('organization_id', organizationId)") || statement.includes('organization_id: organizationId')).toBe(true);
        }
        const settingsActions = readFileSync('src/app/(dashboard)/settings/scheduling-actions.ts', 'utf8');
        expect(settingsActions).toContain("requireAuditedAdminAction('payment.save')");
        expect(readFileSync('src/lib/admin-audit.ts', 'utf8')).toContain("'payment.save': 'settings:manage_organization'");
        const agenda = readFileSync('src/app/(dashboard)/agenda/actions.ts', 'utf8');
        const paid = agenda.slice(agenda.indexOf('export async function markAppointmentPaid'));
        expect(paid).toContain("requirePermission('billing:confirm')");
        expect(paid).toContain('PaymentService.markPaid(organizationId, appointmentId, userId, amountCents ?? null)');
        expect(readFileSync('src/components/agenda/AgendaView.tsx', 'utf8')).toContain("can('billing:confirm') && <Button");
        expect(readFileSync('src/components/inbox/SchedulingSheet.tsx', 'utf8')).toContain("item.payment === 'pending' && can('billing:confirm')");
        // Reschedules require a server decision. The system can only release overdue pending payments.
        const scheduling = readFileSync('src/services/SchedulingService.ts', 'utf8');
        expect(scheduling).not.toContain('skipCharge');
        expect(scheduling).toContain('originalId: old.id, reason: input.reason ?? null, confirmation: input.confirmation');
        expect(service).toContain("rpc('decide_appointment_change'");
        expect(readFileSync('supabase/migrations/20270108000000_platform_charge_rule.sql', 'utf8')).toContain("a.payment_status IS DISTINCT FROM 'pending'");
        expect(scheduling).toContain("'Pagamento não confirmado', { by: { type: 'system' }, leadId: row.lead_id }");
    });

    it('adds the payment columns in a migration', () => {
        const sql = readFileSync('supabase/migrations/20261212000000_platform_payment_policy.sql', 'utf8');
        for (const column of ['payment_method', 'payment_status', 'payment_due_at', 'paid_at', 'paid_by', 'cancel_charged']) expect(sql).toContain(column);
    });

    it('retries boundedly only on PATIENT_CREDIT_RETRY', async () => {
        let attempts = 0;
        const recovered = await retryOnCreditLock(async () => {
            attempts += 1;
            return attempts < 3 ? { data: null, error: { message: 'PATIENT_CREDIT_RETRY' } } : { data: true, error: null };
        });
        expect(attempts).toBe(3);
        expect(recovered).toEqual({ data: true, error: null });

        let otherAttempts = 0;
        const failed = await retryOnCreditLock(async () => {
            otherAttempts += 1;
            return { data: null, error: { message: 'OTHER_ERROR' } };
        });
        expect(otherAttempts).toBe(1);
        expect(failed).toEqual({ data: null, error: { message: 'OTHER_ERROR' } });
    });
});
