import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const fixture = vi.hoisted(() => ({
    role: 'finance',
    organization: 'org',
    tables: {} as Record<string, Record<string, unknown>[]>,
    read: [] as string[],
    evolution: true,
    sent: [] as { kind: string; to: string; text: string; values?: string[] }[],
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server-authorization', async () => {
    const { roleAllowsPermission } = await import('@/lib/permission-matrix');
    return { requirePermission: async (permission: Parameters<typeof roleAllowsPermission>[1]) => {
        if (!roleAllowsPermission(fixture.role, permission)) throw new Error('Forbidden');
        return { organizationId: fixture.organization, userId: 'actor' };
    } };
});
// No message leaves the test: both providers record what they were asked to send.
vi.mock('@/services/EvolutionService', async (original) => ({
    ...await original<object>(),
    EvolutionService: {
        line: async () => (fixture.evolution ? { allowed: [] } : null),
        sendText: async (_line: unknown, to: string, text: string) => {
            fixture.sent.push({ kind: 'text', to, text });
            return { id: `evo-${fixture.sent.length}` };
        },
        sendImage: async (_line: unknown, to: string, _image: string, text: string) => {
            fixture.sent.push({ kind: 'image', to, text });
            return { id: `evo-${fixture.sent.length}` };
        },
    },
}));
vi.mock('@/services/ChannelConnectionService', () => ({
    ChannelConnectionService: {
        row: async () => ({ external_id: '123456789012345', enabled: true }),
        secrets: () => ({ accessToken: 'fixture' }),
    },
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === 'begin_charge_manual_delivery' || name === 'resolve_charge_manual_delivery') {
            const row = (fixture.tables.monthly_billing_charges ?? []).find((c) => c.id === args.p_charge && c.organization_id === args.p_org && c.status === 'open' && !c.source_request_id);
            if (!row) return { data: false, error: null };
            if (name === 'begin_charge_manual_delivery') {
                if (['sending', 'sent_manual', 'sent_automatic'].includes(String(row.whatsapp_notification_status)) || row.whatsapp_notification_detail === 'manual_link_pending') return { data: false, error: null };
                Object.assign(row, { whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'manual_link_pending' });
            } else {
                if (row.whatsapp_notification_detail !== 'manual_link_pending') return { data: false, error: null };
                Object.assign(row, { whatsapp_notification_status: args.p_sent ? 'sent_manual' : 'suppressed', whatsapp_notification_detail: args.p_sent ? 'operator_confirmed_manual_send' : 'operator_confirmed_not_sent' });
            }
            return { data: true, error: null };
        }
        return { data: true, error: null };
    },
    from: (table: string) => {
        const filters: ((row: Record<string, unknown>) => boolean)[] = [];
        let patch: Record<string, unknown> | null = null;
        let inserted: Record<string, unknown>[] | null = null;
        let limit = Infinity;
        // Filtering and writing happen in one step, like a conditional UPDATE in the database.
        const run = () => {
            fixture.read.push(table);
            const all = (fixture.tables[table] ??= []);
            if (inserted) { all.push(...inserted); return inserted; }
            const found = all.filter((row) => filters.every((filter) => filter(row))).slice(0, limit);
            if (patch) found.forEach((row) => Object.assign(row, patch));
            return found.map((row) => ({ ...row }));
        };
        const where = (column: string, test: (value: unknown) => boolean) => { filters.push((row) => test(row[column] ?? null)); return query; };
        const query = {
            select: () => query,
            update: (value: Record<string, unknown>) => { patch = value; return query; },
            insert: (values: Record<string, unknown>[] | Record<string, unknown>) => {
                inserted = [values].flat().map((value, index) => ({ id: `${table}-${(fixture.tables[table]?.length ?? 0) + index}`, ...value }));
                return query;
            },
            eq: (column: string, value: unknown) => where(column, (current) => current === value),
            in: (column: string, values: unknown[]) => where(column, (current) => values.includes(current)),
            gte: (column: string, value: string) => where(column, (current) => String(current) >= value),
            lt: (column: string, value: string) => where(column, (current) => String(current) < value),
            lte: (column: string, value: string) => where(column, (current) => current !== null && String(current) <= value),
            contains: (column: string, value: Record<string, unknown>) => where(column, (current) =>
                Object.entries(value).every(([key, expected]) => (current as Record<string, unknown> | null)?.[key] === expected)),
            or: () => where('whatsapp_notification_detail', (current) => current !== 'manual_link_pending'),
            order: () => query,
            limit: (count: number) => { limit = count; return query; },
            single: async () => ({ data: run()[0] ?? null, error: null }),
            maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
            then: (resolve: (value: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve),
        };
        return query;
    },
}) }));

import { AlertService } from '../src/services/AlertService';
import { MonthlyPixWhatsAppService } from '../src/services/MonthlyPixWhatsAppService';
import { cloudApiProvider, WhatsAppService } from '../src/services/WhatsAppService';
import { cancelMonthlyPixManualDelivery, confirmMonthlyPixManualDelivery, sendMonthlyPixChargeWhatsApp } from '../src/app/(dashboard)/financeiro/saldos/actions';
import { whatsappDigits } from '../src/utils/whatsapp';

const NOW = Date.parse('2027-01-05T15:00:00Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const payload = (n: number) => `00020126${String(n).padStart(52, '0')}`;
const PHONE = '11988887777';

/** What each plan trigger leaves in the charge table: only the cycle and the content differ. */
const TRIGGERS = [
    { name: 'at booking', cycle_key: `appt:${id(901)}`, appointments: 1, amount: 7000 },
    { name: 'after each consultation', cycle_key: `appt:${id(902)}`, appointments: 1, amount: 7100 },
    { name: 'every N days', cycle_key: 'date:2027-01-05', appointments: 2, amount: 14200 },
    { name: 'weekly', cycle_key: 'date:2027-01-04', appointments: 3, amount: 21300 },
    { name: 'monthly', cycle_key: 'date:2027-01-03', appointments: 4, amount: 28400 },
    { name: 'every N consultations', cycle_key: `appt:${id(903)}`, appointments: 5, amount: 35500 },
    { name: 'rebuilt', cycle_key: `rebuild:${id(904)}`, appointments: 1, amount: 7200 },
];

const patientId = (n: number) => id(100 + n);
const chargeId = (n: number) => id(200 + n);
const appointmentIds = (n: number, count: number) => Array.from({ length: count }, (_, index) => id(1000 + n * 10 + index));

function charge(n: number, patch: Row = {}): Row {
    const trigger = TRIGGERS[n % TRIGGERS.length];
    return {
        organization_id: 'org', id: chargeId(n), patient_id: patientId(n), status: 'open', amount_cents: trigger.amount,
        due_on: '2027-01-07', pix_payload: payload(n), created_at: '2027-01-05T12:00:00.000Z', created_via: 'automatic',
        cycle_key: trigger.cycle_key, appointment_ids: appointmentIds(n, trigger.appointments), source_request_id: null,
        whatsapp_notification_status: 'not_queued', whatsapp_notification_detail: null, ...patch,
    };
}

const lead = (n: number) => ({ organization_id: 'org', id: patientId(n), contact_name: 'Ana Teste', company: null, mobile_phone: PHONE, phone: null });
const consent = (n: number, patch: Row = {}) => ({
    organization_id: 'org', lead_id: patientId(n), whatsapp_billing_opt_in: true, whatsapp_billing_opt_in_phone: whatsappDigits(PHONE), ...patch,
});

const settings = (organization: string, patch: Row = {}) => ({
    organization_id: organization, key: 'payment_policy',
    value: { monthlyBilling: {
        startsOn: '2027-01-01', automaticPixIssuanceEnabled: true, automaticPixWhatsAppEnabled: true,
        pixRecipient: { key: 'fixture', name: 'TEST', city: 'TEST' }, ...patch,
    } },
});

function seed(charges: Row[], extra: Partial<Record<string, Row[]>> = {}) {
    const numbers = charges.map((_, index) => index);
    fixture.tables = {
        app_settings: [settings('org')],
        monthly_billing_charges: charges,
        leads: numbers.map(lead),
        patient_monthly_due_preferences: numbers.map((n) => consent(n)),
        appointments: [],
        omnichannel_conversations: [],
        omnichannel_messages: [],
        ...extra,
    } as Record<string, Row[]>;
}

const stored = (n: number) => fixture.tables.monthly_billing_charges[n];
const run = () => MonthlyPixWhatsAppService.runAutomaticNotifications(NOW);
const manual = (n: number, organization = 'org') => WhatsAppService.sendPixCharge(organization, 'actor', chargeId(n), true);
const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

beforeEach(() => {
    vi.restoreAllMocks();
    fixture.role = 'finance'; fixture.organization = 'org'; fixture.read = []; fixture.sent = []; fixture.evolution = true;
    seed([charge(0)]);
});

describe('automatic billing notice of any plan', () => {
    it('sends the charge of every trigger once, with what it contains, without asking which plan it is', async () => {
        seed(TRIGGERS.map((_, n) => charge(n)));
        expect(await run()).toMatchObject({ queued: TRIGGERS.length, sent: TRIGGERS.length, needsReview: 0, failed: 0 });
        TRIGGERS.forEach((trigger, n) => {
            const message = fixture.sent.find((entry) => entry.text.includes(payload(n)))!;
            expect(message.text).toContain(`${trigger.appointments} consulta(s)`);
            expect(message.text).toContain(money(trigger.amount));
            expect(message.text).toContain('7 de janeiro de 2027');
            expect(message.text).not.toMatch(/mensal|mensalidade|semanal|do mês|da semana/i);
            expect(stored(n).whatsapp_notification_status).toBe('sent_automatic');
        });
        for (const table of ['payment_policy_activation', 'payment_policies', 'patient_payment_policies']) {
            expect(fixture.read).not.toContain(table);
        }
        expect(await run()).toMatchObject({ queued: 0, sent: 0 });
        expect(fixture.sent).toHaveLength(TRIGGERS.length);
    });

    it('sends once when two runs overlap', async () => {
        await Promise.all([run(), run()]);
        expect(fixture.sent).toHaveLength(1);
    });

    it('delivers what waited from an earlier day even when nothing new was charged today', async () => {
        seed([charge(0, { created_at: '2027-01-04T12:00:00.000Z', whatsapp_notification_status: 'pending' })]);
        expect(await run()).toMatchObject({ queued: 0, sent: 1 });
        expect(stored(0).whatsapp_notification_status).toBe('sent_automatic');
    });

    it('sends an interrupted attempt to review and warns the Financeiro, without trying again', async () => {
        seed([charge(0, { whatsapp_notification_status: 'sending', whatsapp_notification_attempted_at: '2027-01-05T12:00:00.000Z' })]);
        const alert = vi.spyOn(AlertService, 'tryRaise').mockResolvedValue();
        expect(await run()).toMatchObject({ sent: 0, needsReview: 1 });
        expect(fixture.sent).toHaveLength(0);
        expect(alert).toHaveBeenCalledWith('org', 'charge_send_failed', { ref: chargeId(0), leadId: patientId(0) });
    });

    it('is off by default and suppresses what was waiting when turned off', async () => {
        seed([charge(0, { whatsapp_notification_status: 'pending' })], { app_settings: [settings('org', { automaticPixWhatsAppEnabled: undefined })] });
        await run();
        expect(fixture.sent).toHaveLength(0);
        expect(stored(0)).toMatchObject({ whatsapp_notification_status: 'suppressed', whatsapp_notification_detail: 'automatic_delivery_disabled' });
    });

    it.each([
        ['no record', [], 'patient_consent_missing'],
        ['revoked', [consent(0, { whatsapp_billing_opt_in: false, whatsapp_billing_opt_in_phone: null })], 'patient_consent_missing'],
        ['another number', [consent(0, { whatsapp_billing_opt_in_phone: '5511900000000' })], 'phone_changed_since_consent'],
        ['given to another organization', [consent(0, { organization_id: 'other' })], 'patient_consent_missing'],
    ])('refuses without authorization: %s', async (_case, preferences, detail) => {
        seed([charge(0)], { patient_monthly_due_preferences: preferences });
        await run();
        expect(fixture.sent).toHaveLength(0);
        expect(stored(0)).toMatchObject({ whatsapp_notification_status: 'suppressed', whatsapp_notification_detail: detail });
    });

    it.each([
        ['replaced', { status: 'replaced' }],
        ['paid', { status: 'paid' }],
        ['issued by the team', { created_via: 'manual' }],
        ['with a bank code', { created_via: 'bank' }],
    ])('never sends a charge that is %s', async (_case, patch) => {
        for (const status of ['not_queued', 'pending']) {
            seed([charge(0, { ...patch, whatsapp_notification_status: status })]);
            await run();
        }
        expect(fixture.sent).toHaveLength(0);
    });

    it('does not ask for a consultation already marked as paid while the charge stayed open', async () => {
        seed([charge(3)], {
            leads: [lead(3)].map((value) => ({ ...value, id: patientId(3) })), patient_monthly_due_preferences: [consent(3)],
            appointments: [{ organization_id: 'org', id: appointmentIds(3, 3)[2], payment_status: 'paid' }],
        });
        expect(await run()).toMatchObject({ sent: 0, needsReview: 1 });
        expect(fixture.sent).toHaveLength(0);
        expect(stored(0).whatsapp_notification_detail).toBe('charge_has_paid_sessions');
    });

    it('reaches only the organization that turned it on', async () => {
        seed([charge(0, { organization_id: 'other' })], {
            app_settings: [settings('org'), settings('other', { automaticPixWhatsAppEnabled: false })],
        });
        await run();
        expect(fixture.sent).toHaveLength(0);
        expect(stored(0).whatsapp_notification_status).toBe('not_queued');
    });

    it('uses the approved template outside the official 24-hour window, and nothing without one', async () => {
        fixture.evolution = false;
        const template = vi.spyOn(cloudApiProvider, 'sendTemplate').mockResolvedValue({ id: 'wamid.T' });
        const text = vi.spyOn(cloudApiProvider, 'sendText').mockResolvedValue({ id: 'wamid.X' });
        await run();
        expect(stored(0)).toMatchObject({ whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'approved_template_required_outside_24h' });
        expect(template).not.toHaveBeenCalled();

        seed([charge(2)], { leads: [lead(2)], patient_monthly_due_preferences: [consent(2)], app_settings: [settings('org', { pixWhatsAppTemplateName: 'cobranca_pix' })] });
        await run();
        expect(template).toHaveBeenCalledWith('123456789012345', 'fixture', whatsappDigits(PHONE), {
            name: 'cobranca_pix', language: 'pt_BR', values: ['Ana', '2', money(14200), '7 de janeiro de 2027', payload(2)],
        });
        expect(text).not.toHaveBeenCalled();
    });
});

describe('billing notice sent by the team', () => {
    it.each(TRIGGERS.map((trigger, n) => [trigger.name, n] as const))('sends the open charge of a plan charged %s', async (_name, n) => {
        seed(TRIGGERS.map((_, index) => charge(index, { created_via: 'manual' })));
        expect(await manual(n)).toEqual({ ok: true, mode: 'crm' });
        expect(fixture.sent).toHaveLength(1);
        expect(fixture.sent[0].text).toContain(payload(n));
        expect(fixture.sent[0].text).toContain(money(TRIGGERS[n].amount));
        expect(stored(n).whatsapp_notification_status).toBe('sent_manual');
    });

    it('sends once on a double click or a later retry', async () => {
        const results = await Promise.all([manual(0), manual(0)]);
        expect(results.filter((result) => result.ok)).toHaveLength(1);
        expect((await manual(0)).ok).toBe(false);
        expect(fixture.sent).toHaveLength(1);
    });

    it('needs the confirmation of number and authorization', async () => {
        expect((await WhatsAppService.sendPixCharge('org', 'actor', chargeId(0), false)).ok).toBe(false);
        expect((await sendMonthlyPixChargeWhatsApp(chargeId(0), 'yes')).ok).toBe(false);
        expect(fixture.sent).toHaveLength(0);
    });

    it.each([
        ['no record', [], 'registre'],
        ['revoked', [consent(0, { whatsapp_billing_opt_in: false, whatsapp_billing_opt_in_phone: null })], 'registre'],
        ['another number', [consent(0, { whatsapp_billing_opt_in_phone: '5511900000000' })], 'telefone mudou'],
        ['given to another organization', [consent(0, { organization_id: 'other' })], 'registre'],
    ])('refuses without the recorded authorization, even confirmed: %s', async (_case, preferences, reason) => {
        for (const evolution of [true, false]) {
            seed([charge(0)], { patient_monthly_due_preferences: preferences });
            fixture.evolution = evolution;
            expect(await manual(0)).toMatchObject({ ok: false, message: expect.stringContaining(reason) });
        }
        expect(fixture.sent).toHaveLength(0);
        expect(stored(0).whatsapp_notification_status).toBe('not_queued');
    });

    it('requires authorization for the current number before preparing a manual draft', async () => {
        fixture.evolution = false;
        seed([charge(0)], {
            patient_monthly_due_preferences: [consent(0, { whatsapp_billing_opt_in_phone: '5511900000000' })],
        });
        expect(await manual(0)).toMatchObject({ ok: false, message: expect.stringContaining('telefone mudou') });
        fixture.tables.patient_monthly_due_preferences = [consent(0)];
        expect(await manual(0)).toMatchObject({ ok: true, mode: 'manual' });
        expect(fixture.sent).toHaveLength(0);
    });

    it.each([
        ['replaced', { status: 'replaced' }],
        ['paid', { status: 'paid' }],
        ['already sent automatically', { whatsapp_notification_status: 'sent_automatic' }],
        ['already sent by the team', { whatsapp_notification_status: 'sent_manual' }],
        ['being sent', { whatsapp_notification_status: 'sending' }],
    ])('refuses a charge that is %s, through the connection or as a draft', async (_case, patch) => {
        for (const evolution of [true, false]) {
            seed([charge(0, patch)]);
            fixture.evolution = evolution;
            expect((await manual(0)).ok).toBe(false);
        }
        expect(fixture.sent).toHaveLength(0);
    });

    it('refuses a charge with a consultation already marked as paid', async () => {
        fixture.tables.appointments = [{ organization_id: 'org', id: appointmentIds(0, 1)[0], payment_status: 'paid' }];
        expect(await manual(0)).toMatchObject({ ok: false, message: expect.stringContaining('paga') });
        expect(fixture.sent).toHaveLength(0);
    });

    it('prepares a draft with the same content when the official window is closed', async () => {
        fixture.evolution = false;
        const result = await manual(0);
        expect(result).toMatchObject({ ok: true, mode: 'manual' });
        const draft = decodeURIComponent((result as { url: string }).url);
        for (const text of [payload(0), money(7000), '7 de janeiro de 2027']) expect(draft).toContain(text);
    });

    it('records a pending draft once and only marks it sent after the operator confirms', async () => {
        fixture.evolution = false;
        const attempts = await Promise.all([manual(0), manual(0)]);
        expect(attempts.filter((result) => result.ok)).toHaveLength(1);
        expect(stored(0)).toMatchObject({ whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'manual_link_pending', status: 'open' });
        fixture.evolution = true;
        expect((await manual(0)).ok).toBe(false);
        expect(fixture.sent).toHaveLength(0);
        expect(await confirmMonthlyPixManualDelivery(chargeId(0))).toEqual({ success: true });
        expect(stored(0)).toMatchObject({ whatsapp_notification_status: 'sent_manual', status: 'open' });
        expect((await manual(0)).ok).toBe(false);
    });

    it('allows an explicitly not-sent draft to be prepared again', async () => {
        fixture.evolution = false;
        expect((await manual(0)).ok).toBe(true);
        expect(await cancelMonthlyPixManualDelivery(chargeId(0))).toEqual({ success: true });
        expect(stored(0)).toMatchObject({ whatsapp_notification_status: 'suppressed', whatsapp_notification_detail: 'operator_confirmed_not_sent', status: 'open' });
        expect((await manual(0)).ok).toBe(true);
        expect(fixture.sent).toHaveLength(0);
    });

    it('requires conversation review before retrying an uncertain prior send', async () => {
        fixture.evolution = false;
        seed([charge(0, { whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'manual_send_state_uncertain' })]);
        expect(await manual(0)).toMatchObject({ ok: false, message: expect.stringContaining('Confira a conversa') });
        expect(await WhatsAppService.sendPixCharge('org', 'actor', chargeId(0), true, true)).toMatchObject({ ok: true, mode: 'manual' });
    });

    it('does not reach the charge of another organization', async () => {
        expect((await manual(0, 'other')).ok).toBe(false);
        expect(fixture.sent).toHaveLength(0);
        expect(stored(0).whatsapp_notification_status).toBe('not_queued');
    });

    it.each(['admin', 'finance'])('lets %s send', async (role) => {
        fixture.role = role;
        expect(await sendMonthlyPixChargeWhatsApp(chargeId(0), true)).toMatchObject({ ok: true });
    });

    it.each(['manager', 'vendedor'])('refuses %s', async (role) => {
        fixture.role = role;
        await expect(sendMonthlyPixChargeWhatsApp(chargeId(0), true)).rejects.toThrow('Forbidden');
        await expect(confirmMonthlyPixManualDelivery(chargeId(0))).rejects.toThrow('Forbidden');
        await expect(cancelMonthlyPixManualDelivery(chargeId(0))).rejects.toThrow('Forbidden');
        expect(fixture.sent).toHaveLength(0);
    });
});
