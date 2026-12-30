import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const fixture = vi.hoisted(() => ({
    role: 'finance',
    tables: {} as Record<string, Record<string, unknown>[]>,
    preview: null as unknown,
    proofs: [] as { patientId: string }[],
    connected: true,
    kind: 'evolution' as 'evolution' | 'cloud',
    sendFails: false,
    sends: [] as { to: string; text: string; template: string | null }[],
    messages: [] as Record<string, unknown>[],
    audit: [] as string[],
    jobs: [] as boolean[],
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server-authorization', async () => {
    const { roleAllowsPermission } = await import('@/lib/permission-matrix');
    return { requirePermission: async (permission: Parameters<typeof roleAllowsPermission>[1]) => {
        if (!roleAllowsPermission(fixture.role, permission)) throw new Error('forbidden');
        return { organizationId: 'org', userId: 'user', role: fixture.role };
    } };
});
vi.mock('@/lib/financial-audit', () => ({
    requireFinancialAudit: async (_context: unknown, action: string) => { fixture.audit.push(action); },
    financialAuditBlock: async (_context: unknown, action: string) => { fixture.audit.push(action); return null; },
}));
vi.mock('@/services/MonthlyBillingPreviewService', () => ({ MonthlyBillingPreviewService: { preview: async () => fixture.preview } }));
vi.mock('@/services/PixProofService', () => ({ PixProofService: { awaiting: async () => fixture.proofs } }));
vi.mock('@/services/AlertService', () => ({ AlertService: {
    reportBillingJob: async (_org: string, _job: string, failed: boolean) => { fixture.jobs.push(failed); }, tryRaise: async () => undefined,
} }));
vi.mock('@/services/ChannelConnectionService', () => ({ ChannelConnectionService: {} }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
        const filters: ((row: Row) => boolean)[] = [];
        let write: { kind: 'insert' | 'update'; value: Row } | null = null;
        const rows = () => (fixture.tables[table] ??= []);
        const run = () => {
            if (write?.kind === 'insert') {
                const value = Array.isArray(write.value) ? write.value[0] as Row : write.value;
                if (table === 'billing_charge_reminders' && rows().some((row) => ['organization_id', 'charge_id', 'kind', 'sequence'].every((key) => row[key] === value[key]))) {
                    return { data: null, error: { code: '23505' } };
                }
                const stored = { id: `new-${rows().length}`, ...value };
                rows().push(stored);
                return { data: [stored], error: null };
            }
            const found = rows().filter((row) => filters.every((filter) => filter(row)));
            if (write) for (const row of found) Object.assign(row, write.value);
            return { data: found, error: null };
        };
        const query = {
            select: () => query,
            insert: (value: Row) => { write = { kind: 'insert', value }; return query; },
            update: (value: Row) => { write = { kind: 'update', value }; return query; },
            eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return query; },
            is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return query; },
            in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return query; },
            gte: (column: string, value: string) => { filters.push((row) => String(row[column]) >= value); return query; },
            lte: (column: string, value: string) => { filters.push((row) => String(row[column]) <= value); return query; },
            lt: (column: string, value: string) => { filters.push((row) => String(row[column]) < value); return query; },
            order: () => query,
            limit: () => query,
            single: async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
            maybeSingle: async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
            then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
        };
        return query;
    },
}) }));

import { StatementPdf } from '../src/components/financeiro/StatementPdf';
import { sendPatientStatement } from '../src/app/(dashboard)/financeiro/extrato/actions';
import { sanitizePaymentSettings } from '../src/config/payment';
import { delinquencyCsv } from '../src/lib/finance/delinquency-csv';
import { delinquencyFilter, filterDelinquency, overdueOf, patientBalance } from '../src/lib/finance/receivables';
import { reminderStep, statementCovers } from '../src/lib/finance/reminders';
import { statementText } from '../src/lib/finance/statement';
import { PatientReceivableService } from '../src/services/PatientReceivableService';
import { PaymentReminderService } from '../src/services/PaymentReminderService';
import { WhatsAppService } from '../src/services/WhatsAppService';
import type { MonthlyBillingPreviewPatient } from '../src/services/MonthlyBillingPreviewService';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = 'org';
const patient = id(1), otherPatient = id(2), charge = id(11), secondCharge = id(12);
/** 2027-03-20, 11:00 in São Paulo. */
const NOW = Date.parse('2027-03-20T14:00:00Z');
const PHONE = '5511988887777';

const chargeRow = (patch: Row = {}): Row => ({
    organization_id: ORG, id: charge, patient_id: patient, status: 'open', amount_cents: 15000, due_on: '2027-03-17',
    pix_payload: 'PIXCODE-0001', created_at: '2027-03-10T12:00:00Z', appointment_ids: [id(31)],
    whatsapp_notification_status: 'sent_automatic', whatsapp_notification_sent_at: '2027-03-10T12:00:00Z', ...patch,
});
const rules = (patch: Row = {}) => ({ organization_id: ORG, key: 'payment_policy', value: { monthlyBilling: { reminders: { enabled: true, ...patch } } } });
const reminderRows = () => fixture.tables.billing_charge_reminders ?? [];

beforeEach(() => {
    Object.assign(fixture, { role: 'finance', preview: null, proofs: [], connected: true, kind: 'evolution', sendFails: false, sends: [], messages: [], audit: [], jobs: [] });
    fixture.tables = {
        app_settings: [rules()],
        monthly_billing_charges: [chargeRow()],
        appointments: [],
        leads: [{ organization_id: ORG, id: patient, contact_name: 'Ana Souza', company: '', phone: null, mobile_phone: PHONE }],
        patient_monthly_due_preferences: [{ organization_id: ORG, lead_id: patient, whatsapp_billing_opt_in: true, whatsapp_billing_opt_in_phone: PHONE }],
        patient_financial_guardians: [],
        pix_bank_accounts: [{ organization_id: ORG, id: 'account', is_active: true }],
        pix_bank_statement_imports: [{ organization_id: ORG, bank_account_id: 'account', statement_start_on: '2027-03-01', statement_end_on: '2027-03-19' }],
        pix_bank_statement_credits: [],
        monthly_billing_charge_partials: [],
        billing_charge_reminders: [],
        omnichannel_conversations: [],
        omnichannel_messages: [],
    };
    vi.spyOn(WhatsAppService as unknown as { line: () => Promise<unknown> }, 'line').mockImplementation(async () => fixture.connected
        ? { kind: fixture.kind, evolution: { allowed: [PHONE] }, phoneNumberId: 'n', accessToken: 't' } : null);
    const sender = WhatsAppService as unknown as Record<'sendTextOn' | 'sendTemplateOn', (...args: unknown[]) => Promise<{ id: string }>>;
    vi.spyOn(sender, 'sendTextOn').mockImplementation(async (_line, to, text) => {
        if (fixture.sendFails) throw new Error('provider down');
        fixture.sends.push({ to: to as string, text: text as string, template: null });
        return { id: `m-${fixture.sends.length}` };
    });
    vi.spyOn(sender, 'sendTemplateOn').mockImplementation(async (_line, to, template, text) => {
        fixture.sends.push({ to: to as string, text: text as string, template: (template as { name: string }).name });
        return { id: `m-${fixture.sends.length}` };
    });
});

describe('when a reminder goes out', () => {
    const settings = sanitizePaymentSettings({ monthlyBilling: { reminders: { enabled: true, daysBefore: 2, afterEveryDays: 3, afterTimes: 2 } } }).monthlyBilling.reminders;

    it('R1/R2: before the due date once, then each interval after it, never on the day itself', () => {
        expect(reminderStep(settings, '2027-03-25', '2027-03-20')).toBeNull();
        expect(reminderStep(settings, '2027-03-22', '2027-03-20')).toEqual({ kind: 'before', sequence: 1 });
        expect(reminderStep(settings, '2027-03-20', '2027-03-20')).toBeNull();
        expect(reminderStep(settings, '2027-03-18', '2027-03-20')).toBeNull();
        expect(reminderStep(settings, '2027-03-17', '2027-03-20')).toEqual({ kind: 'after', sequence: 1 });
        expect(reminderStep(settings, '2027-03-01', '2027-03-20')).toEqual({ kind: 'after', sequence: 2 });
        expect(reminderStep(settings, '2026-12-01', '2027-03-20')).toBeNull();
    });

    it('is off until turned on, and refuses values out of range', () => {
        const off = sanitizePaymentSettings({}).monthlyBilling.reminders;
        expect(off.enabled).toBe(false);
        expect(sanitizePaymentSettings({ monthlyBilling: { reminders: { daysBefore: 99, afterTimes: 9, afterEveryDays: 0, templateName: 'Não vale' } } }).monthlyBilling.reminders)
            .toMatchObject({ daysBefore: 2, afterTimes: 2, afterEveryDays: 3, templateName: null });
    });

    it('R3: a statement covers a day only when every account reaches past it without a gap', () => {
        const periods = [{ accountId: 'a', startOn: '2027-03-01', endOn: '2027-03-10' }, { accountId: 'a', startOn: '2027-03-10', endOn: '2027-03-18' }];
        expect(statementCovers(periods, ['a'], '2027-03-05', '2027-03-17')).toBe(true);
        expect(statementCovers(periods, ['a'], '2027-03-05', '2027-03-18')).toBe(false);
        expect(statementCovers([{ accountId: 'a', startOn: '2027-03-01', endOn: '2027-03-05' }, { accountId: 'a', startOn: '2027-03-08', endOn: '2027-03-30' }], ['a'], '2027-03-02', '2027-03-17')).toBe(false);
        expect(statementCovers(periods, ['a', 'b'], '2027-03-05', '2027-03-12')).toBe(false);
        expect(statementCovers(periods, [], '2027-03-05', '2027-03-12')).toBe(false);
    });
});

describe('sending the reminders', () => {
    it('R2: sends one message with the code to who is billed, and only once', async () => {
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 1, failed: 0 });
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 0 });
        expect(fixture.sends).toHaveLength(1);
        expect(fixture.sends[0].to).toBe(PHONE);
        expect(fixture.sends[0].text).toContain('venceu em 17 de março de 2027');
        expect(fixture.sends[0].text).toContain('PIXCODE-0001');
        expect(reminderRows()).toEqual([expect.objectContaining({ kind: 'after', sequence: 1, status: 'sent' })]);
        // Never the key the manual send uses to refuse a second Pix message.
        expect(fixture.tables.omnichannel_messages[0].metadata).not.toHaveProperty('monthly_pix_charge_id');
    });

    it('sends nothing while the clinic has not turned it on', async () => {
        fixture.tables.app_settings = [rules({ enabled: false })];
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ organizations: 0, sent: 0 });
        expect(fixture.sends).toHaveLength(0);
    });

    it('sends nothing outside the daytime', async () => {
        await PaymentReminderService.run(Date.parse('2027-03-20T05:00:00Z'));
        expect(fixture.sends).toHaveLength(0);
    });

    it.each<[string, () => void]>([
        ['R3: the statement does not reach the due date', () => { fixture.tables.pix_bank_statement_imports[0].statement_end_on = '2027-03-16'; }],
        ['R4: the charge was never sent', () => { fixture.tables.monthly_billing_charges = [chargeRow({ whatsapp_notification_status: 'suppressed' })]; }],
        ['a proof waits for the statement', () => { fixture.proofs = [{ patientId: patient }]; }],
        ['part of it was already paid', () => { fixture.tables.monthly_billing_charge_partials = [{ organization_id: ORG, charge_id: charge, credit_id: 'c', amount_cents: 5000 }]; }],
        ['an unconfirmed credit has the same value', () => { fixture.tables.pix_bank_statement_credits = [{ organization_id: ORG, id: 'c', amount_cents: 15000, posted_on: '2027-03-18', matched_charge_id: null }]; }],
        ['one of its consultations is already paid', () => { fixture.tables.appointments = [{ organization_id: ORG, id: id(31), payment_status: 'paid' }]; }],
    ])('holds the reminder when %s', async (_name, arrange) => {
        arrange();
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 0, failed: 0 });
        expect(fixture.sends).toHaveLength(0);
    });

    it('a charge issued after its due date is not chased before the patient had a chance to pay it', async () => {
        fixture.tables.monthly_billing_charges = [chargeRow({ due_on: '2027-03-10', created_at: '2027-03-20T12:00:00Z', whatsapp_notification_sent_at: '2027-03-20T12:30:00Z' })];
        await PaymentReminderService.run(NOW);
        // The next day the statement still does not reach the day the code was issued.
        await PaymentReminderService.run(NOW + 86_400_000);
        expect(fixture.sends).toHaveLength(0);
        fixture.tables.pix_bank_statement_imports[0].statement_end_on = '2027-03-21';
        await PaymentReminderService.run(NOW + 86_400_000);
        expect(fixture.sends).toHaveLength(1);
    });

    it('a run with nothing to send leaves an earlier failure alert open', async () => {
        fixture.tables.monthly_billing_charges = [];
        await PaymentReminderService.run(NOW);
        expect(fixture.jobs).toEqual([]);
    });

    it('R5: records why nothing left and sends once it is fixed', async () => {
        fixture.tables.patient_monthly_due_preferences[0].whatsapp_billing_opt_in = false;
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 0, skipped: 1 });
        expect(reminderRows()).toEqual([expect.objectContaining({ status: 'skipped', detail: 'consent_missing_or_revoked' })]);
        fixture.tables.patient_monthly_due_preferences[0].whatsapp_billing_opt_in = true;
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 1 });
        expect(reminderRows()).toEqual([expect.objectContaining({ status: 'sent', detail: null })]);
    });

    it('R5: outside the 24-hour window of the official API only the approved template goes', async () => {
        fixture.kind = 'cloud';
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 0, skipped: 1 });
        fixture.tables.app_settings = [rules({ templateName: 'lembrete_pix' })];
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 1 });
        expect(fixture.sends).toEqual([expect.objectContaining({ template: 'lembrete_pix' })]);
    });

    it('R6: a failure after the attempt is kept, reported and never retried', async () => {
        fixture.sendFails = true;
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ failed: 1 });
        fixture.sendFails = false;
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 0, failed: 0 });
        expect(reminderRows()).toEqual([expect.objectContaining({ status: 'failed', detail: 'provider_send_failed' })]);
        expect(fixture.jobs[0]).toBe(true);
    });

    it('R7: at most one message per patient per day', async () => {
        // The database answers oldest due date first.
        fixture.tables.monthly_billing_charges.unshift(chargeRow({ id: secondCharge, due_on: '2027-03-14', amount_cents: 20000 }));
        expect(await PaymentReminderService.run(NOW)).toMatchObject({ sent: 1 });
        expect(await PaymentReminderService.run(NOW + 3_600_000)).toMatchObject({ sent: 0 });
        expect(reminderRows()).toEqual([expect.objectContaining({ charge_id: secondCharge })]);
    });

    it('bills the enabled guardian with their own consent and names the patient', async () => {
        fixture.tables.patient_financial_guardians = [{ organization_id: ORG, lead_id: patient, enabled: true, name: 'Carlos Souza', phone: PHONE, whatsapp_billing_opt_in: true, whatsapp_billing_opt_in_phone: PHONE }];
        fixture.tables.patient_monthly_due_preferences = [];
        await PaymentReminderService.run(NOW);
        expect(fixture.sends[0].text).toContain('Olá, Carlos!');
        expect(fixture.sends[0].text).toContain('de Ana');
    });
});

const previewPatient = (patch: Partial<MonthlyBillingPreviewPatient> = {}): MonthlyBillingPreviewPatient => ({
    patientId: patient, patientName: 'Ana Souza', planName: 'Semanal', dayKind: 'week', creditCents: 0, status: 'ready', issues: [], replacedCharges: [],
    charges: [{
        id: charge, status: 'open', amountCents: 14000, dueOn: '2027-02-10', txid: 't', payload: 'PIXCODE-0001', qrCodeDataUrl: null,
        createdAt: '2027-02-01T12:00:00Z', createdVia: 'manual', replacedAt: null, replacedReason: null, whatsappNotificationStatus: 'not_queued',
        whatsappNotificationDetail: null, whatsappNotificationSentAt: null, appointmentIds: [id(31)], reservedCreditCents: 1000,
        items: [{ appointmentId: id(31), startsAt: '2027-02-01T13:00:00Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Bia', amountCents: 15000, coverageLabel: 'Particular', outcome: 'Presença' }],
    }],
    items: [
        { appointmentId: id(31), startsAt: '2027-02-01T13:00:00Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Bia', amountCents: 15000, coverageLabel: 'Particular', selectable: true, openChargeId: charge, chargeOn: '2027-02-05', dueOn: '2027-02-10', automaticKey: null },
        { appointmentId: id(32), startsAt: '2027-03-08T13:00:00Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Bia', amountCents: 15000, coverageLabel: 'Particular', selectable: true, openChargeId: null, chargeOn: '2027-03-12', dueOn: '2027-03-15', automaticKey: null, outcome: 'Falta sem aviso' },
        { appointmentId: id(33), startsAt: '2027-03-18T13:00:00Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Bia', amountCents: 15000, coverageLabel: 'Particular', selectable: true, openChargeId: null, chargeOn: '2027-03-26', dueOn: '2027-03-29', automaticKey: null },
        { appointmentId: id(34), startsAt: '2027-03-19T13:00:00Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Bia', amountCents: null, coverageLabel: '', selectable: true, openChargeId: null, chargeOn: '2027-03-26', dueOn: '2027-03-29', automaticKey: null },
        { appointmentId: id(35), startsAt: '2027-03-19T14:00:00Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Bia', amountCents: 15000, coverageLabel: '', selectable: false, openChargeId: null, chargeOn: '2027-03-26', dueOn: '2027-03-29', automaticKey: null },
    ],
    ...patch,
});
const preview = (patients = [previewPatient()]) => ({
    startsOn: '2027-01-01', timeZone: 'America/Sao_Paulo', preparedAt: '', complete: true, pixRecipientReady: true, globalIssues: [], patients, reviews: [],
});

describe('what a patient owes', () => {
    it('D1: counts the open charge without what was already received, and each loose consultation once', () => {
        const balance = patientBalance(previewPatient(), new Map([[charge, 4000]]));
        expect(balance.sessions.map((session) => session.appointmentId)).toEqual([id(31), id(32), id(33)]);
        expect(balance).toMatchObject({ totalCents: 10000 + 15000 + 15000, abatedCents: 5000, unpricedSessions: 1 });
        expect(balance.charges[0]).toMatchObject({ balanceCents: 10000, payload: null, sent: false });
        expect(overdueOf(balance, '2027-03-20')).toMatchObject({
            overdueCents: 25000, oldestDueOn: '2027-02-10', daysLate: 38, pixCount: 1, unsentPixCount: 1, looseSessions: 1, oldestSessionAt: '2027-02-01T13:00:00Z',
        });
        // Due today is not late yet.
        expect(overdueOf(balance, '2027-02-10')).toBeNull();
    });

    it('D1: the panel lists who is late, filters and exports', async () => {
        fixture.preview = preview([previewPatient(), previewPatient({ patientId: otherPatient, patientName: 'Bruno Lima', planName: 'Mensal', charges: [], items: [previewPatient().items[2]] })]);
        const report = await PatientReceivableService.delinquency(ORG, NOW);
        expect(report.rows.map((row) => [row.patientName, row.overdueCents, row.daysLate])).toEqual([['Ana Souza', 29000, 38]]);
        expect(report.statementThrough).toBe('2027-03-18');
        expect(filterDelinquency(report.rows, delinquencyFilter({ faixa: '31-60', plano: 'Semanal', busca: 'ana' }))).toHaveLength(1);
        expect(filterDelinquency(report.rows, delinquencyFilter({ faixa: '90+' }))).toHaveLength(0);
        expect(filterDelinquency(report.rows, delinquencyFilter({ faixa: 'x', busca: 'bruno' }))).toHaveLength(0);
        const csv = delinquencyCsv(report.rows);
        expect(csv).toContain('"Ana Souza";"";"Semanal";"290,00";"10/02/2027";"38";"1";"1";"Não"');
    });
});

describe('patient statement', () => {
    it('S1: text for WhatsApp has dates, values, total and the code, never service or professional', () => {
        const balance = patientBalance(previewPatient(), new Map());
        const text = statementText({ balance, today: '2027-03-20', timeZone: 'America/Sao_Paulo' }, { name: 'Ana Souza', patientName: 'Ana Souza', forGuardian: false });
        expect(text).toContain('01/02/2027');
        expect(text).toContain('(falta)');
        expect(text).toContain('venceu em 15/03/2027');
        expect(text).toContain('vence em 29/03/2027');
        expect(text).toContain('PIXCODE-0001');
        expect(text).not.toMatch(/Psicoterapia|Bia/);
    });

    it('S1: sends to the patient when asked, by someone who may confirm billing', async () => {
        fixture.preview = preview();
        expect(await sendPatientStatement(patient)).toEqual({ ok: true, mode: 'crm' });
        expect(fixture.audit).toEqual(['statement.send']);
        expect(fixture.sends).toHaveLength(1);
        fixture.role = 'manager';
        await expect(sendPatientStatement(patient)).rejects.toThrow('forbidden');
    });

    it('S1: without a connection offers the reviewed link instead', async () => {
        fixture.preview = preview();
        fixture.connected = false;
        const result = await sendPatientStatement(patient);
        expect(result).toMatchObject({ ok: true, mode: 'manual' });
        expect(result.ok && result.mode === 'manual' && result.url.startsWith(`https://wa.me/${PHONE}?text=`)).toBe(true);
    });

    it('S1: does not send while the patient has something to review, or without consent', async () => {
        fixture.preview = preview([previewPatient({ status: 'review' })]);
        expect(await sendPatientStatement(patient)).toMatchObject({ ok: false });
        fixture.preview = preview();
        fixture.tables.patient_monthly_due_preferences = [];
        expect(await sendPatientStatement(patient)).toMatchObject({ ok: false, message: expect.stringContaining('autorização') });
        expect(fixture.sends).toHaveLength(0);
    });

    it('S1: builds the statement of the patient and its PDF', async () => {
        fixture.preview = preview();
        const statement = await PatientReceivableService.statement(ORG, patient, 6, NOW);
        expect(statement).toMatchObject({ patientName: 'Ana Souza', planName: 'Semanal', months: 6, balance: { totalCents: 44000 }, paid: [] });
        expect(await PatientReceivableService.statement(ORG, id(99), 3, NOW)).toBeNull();
        const pdf = await renderToBuffer(React.createElement(StatementPdf, { statement: statement! }) as Parameters<typeof renderToBuffer>[0]);
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }, 30_000);
});
