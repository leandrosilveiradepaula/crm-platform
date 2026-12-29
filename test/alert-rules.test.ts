import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
/** Every `.eq` / `.in` of every query, so the tests can prove each read is scoped to the organization. */
const queries: Array<{ table: string; eq: Record<string, unknown>; ins: Record<string, unknown[]> }> = [];
let rpcResult: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown } = () => ({ data: null, error: null });
let appointmentRows: Row[] = [];
const attendanceCalls: Array<{ org: string; from: string; options: unknown }> = [];

vi.mock('@/lib/supabase/admin', () => ({
    createAdminClient: () => ({
        rpc: (name: string, args: Record<string, unknown>) => { rpcCalls.push({ name, args }); return Promise.resolve(rpcResult(name, args)); },
        from: (table: string) => {
            const record = { table, eq: {} as Record<string, unknown>, ins: {} as Record<string, unknown[]> };
            queries.push(record);
            const chain: Record<string, unknown> = {};
            for (const name of ['select', 'is', 'order', 'limit', 'lte', 'gte']) chain[name] = () => chain;
            chain.eq = (column: string, value: unknown) => { record.eq[column] = value; return chain; };
            chain.in = (column: string, values: unknown[]) => { record.ins[column] = values; return chain; };
            chain.then = (resolveFn: (value: unknown) => unknown) => resolveFn({ data: tables[table] || [], error: null });
            return chain;
        },
    }),
}));
vi.mock('@/lib/alert-dispatch-trigger', () => ({ queueAlertDispatch: vi.fn() }));
vi.mock('../src/services/SchedulingService', () => ({
    SchedulingService: { attendanceRows: async (org: string, from: string, options: unknown) => { attendanceCalls.push({ org, from, options }); return appointmentRows; } },
}));
vi.mock('../src/services/SettingsService', () => ({ SettingsService: { getLeadFunnelSettings: async () => null } }));

import { queueAlertDispatch } from '@/lib/alert-dispatch-trigger';
import { AlertRuleService } from '../src/services/AlertRuleService';
import {
    ALERT_RULE_TRIGGERS, ALERT_RULE_TRIGGER_KEYS, absentPatients, alertRuleSentence, missedStreaks, parseRuleRef, patientCancellations, receiptsWaiting, ruleFromRow,
    ruleHref, ruleRef, sanitizeAlertRuleInput, unansweredConversations,
} from '../src/config/alert-rules';
import { INBOX_TEAM_QUEUE } from '../src/config/service-inbox';
import type { AttendanceRow } from '../src/config/attendance-insights';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '99999999-9999-4999-8999-999999999999';
const RULE = '22222222-2222-4222-8222-222222222222';
const LEAD = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';
const NOW = Date.parse('2027-03-01T15:00:00Z');
const DAY = 86_400_000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let seq = 100;
function appointment(daysAgo: number, attendance: 'attended' | 'no_show' | null, extra: Partial<AttendanceRow> = {}): AttendanceRow {
    return {
        id: id(seq++), lead_id: LEAD, professional_id: 'p1', professional_name: 'Pro', starts_at: new Date(NOW - daysAgo * DAY).toISOString(),
        status: 'confirmed', attendance, cancel_reason: null, rescheduled_from: null, ...extra,
    };
}

beforeEach(() => {
    for (const key of Object.keys(tables)) delete tables[key];
    rpcCalls.length = 0; queries.length = 0; attendanceCalls.length = 0; appointmentRows = [];
    rpcResult = () => ({ data: null, error: null });
    vi.mocked(queueAlertDispatch).mockClear();
    seq = 100;
});

describe('rule input', () => {
    const valid = { kind: 'missed_streak', threshold: 2, audience: ['vendedor'], severity: 'warning', escalateMinutes: 240 };
    it('accepts a rule from the closed lists and normalises it', () => {
        const result = sanitizeAlertRuleInput({ ...valid, audience: ['vendedor', 'vendedor', 'admin'], enabled: false, id: RULE });
        expect(result).toEqual({ success: true, value: { id: RULE, kind: 'missed_streak', threshold: 2, windowDays: null, audience: ['vendedor', 'admin'], severity: 'warning', escalateMinutes: 240, enabled: false } });
    });
    it('rejects what the closed lists do not hold', () => {
        expect(sanitizeAlertRuleInput({ ...valid, kind: 'drop_table' }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, threshold: 1 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, threshold: 11 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, threshold: 2.5 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, kind: 'absent_days', threshold: 6 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, kind: 'receipt_waiting', threshold: 169 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, audience: [] }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, audience: ['therapist'] }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, escalateMinutes: 4 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, escalateMinutes: 1441 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...valid, id: 'not-a-uuid' }).success).toBe(false);
        expect(sanitizeAlertRuleInput(null).success).toBe(false);
    });
    it('turns an unknown severity into warning and never lets free text through', () => {
        const result = sanitizeAlertRuleInput({ ...valid, severity: 'catastrophic', title: 'Maria Silva faltou', body: 'segredo' });
        expect(result.success && result.value.severity).toBe('warning');
        expect(JSON.stringify(result)).not.toContain('Maria');
    });
    it('ignores stored rows outside the closed lists', () => {
        const row = { id: RULE, kind: 'missed_streak', threshold: 3, audience: ['vendedor', 'therapist'], severity: 'urgent', escalate_minutes: 60, enabled: true };
        expect(ruleFromRow(row)).toEqual({ id: RULE, kind: 'missed_streak', threshold: 3, windowDays: null, audience: ['vendedor'], severity: 'urgent', escalateMinutes: 60, enabled: true });
        expect(ruleFromRow({ ...row, kind: 'other' })).toBeNull();
        expect(ruleFromRow({ ...row, threshold: 99 })).toBeNull();
        expect(ruleFromRow({ ...row, audience: ['therapist'] })).toBeNull();
        expect(ruleFromRow({ ...row, id: 'x' })).toBeNull();
    });
});

describe('texts and links', () => {
    it('keep every trigger text generic, short and in-app', () => {
        for (const key of ALERT_RULE_TRIGGER_KEYS) {
            const trigger = ALERT_RULE_TRIGGERS[key];
            expect(trigger.title.length).toBeLessThanOrEqual(160);
            expect(trigger.body.length).toBeLessThanOrEqual(400);
            expect(`${trigger.title} ${trigger.body}`).not.toMatch(/R\$|\d{2,}/);
            expect(ruleHref(key, LEAD)).toMatch(/^\/(?!\/)/);
        }
        expect(ruleHref('missed_streak', LEAD)).toBe(`/leads?lead=${LEAD}`);
    });
    it('writes and reads the situation of an alert', () => {
        const ref = ruleRef(RULE, LEAD, id(1));
        expect(ref.length).toBeLessThanOrEqual(120);
        expect(parseRuleRef(ref)).toEqual({ ruleId: RULE, subject: LEAD, anchor: id(1) });
        expect(parseRuleRef(`${RULE}:${LEAD}`)).toEqual({ ruleId: RULE, subject: LEAD, anchor: null });
        expect(parseRuleRef('rule:lead')).toBeNull();
        expect(parseRuleRef(`${RULE}:${LEAD}:nope`)).toBeNull();
    });
});

describe('missed sessions in a row', () => {
    it('finds a streak and anchors it at the first miss', () => {
        const first = appointment(20, 'no_show'); const second = appointment(10, 'no_show');
        expect(missedStreaks([appointment(30, 'attended'), first, second], 2, NOW)).toEqual([{ leadId: LEAD, anchorId: first.id }]);
    });
    it('keeps the same situation when the streak grows', () => {
        const first = appointment(30, 'no_show');
        const rows = [first, appointment(20, 'no_show'), appointment(10, 'no_show')];
        expect(missedStreaks(rows, 2, NOW)).toEqual([{ leadId: LEAD, anchorId: first.id }]);
    });
    it('is ended by a held session and needs the number asked', () => {
        expect(missedStreaks([appointment(30, 'no_show'), appointment(20, 'no_show'), appointment(10, 'attended')], 2, NOW)).toEqual([]);
        expect(missedStreaks([appointment(20, 'attended'), appointment(10, 'no_show')], 2, NOW)).toEqual([]);
        expect(missedStreaks([appointment(30, 'no_show'), appointment(20, 'no_show')], 3, NOW)).toEqual([]);
    });
    it('does not count what is not a session of the patient', () => {
        const first = appointment(40, 'no_show');
        const rows = [
            first,
            // the clinic called it off, it is in the future, and it was moved: none of them breaks or feeds the streak
            appointment(30, null, { status: 'cancelled', cancel_reason: 'Profissional indisponível' }),
            appointment(-5, null),
            appointment(20, 'no_show'),
        ];
        const result = missedStreaks(rows, 2, NOW);
        expect(result).toHaveLength(1);
        expect(result[0].anchorId).toBe(first.id);
    });
    it('keeps patients apart', () => {
        const other = '55555555-5555-4555-8555-555555555555';
        const rows = [appointment(20, 'no_show'), appointment(10, 'no_show', { lead_id: other }), appointment(5, 'attended', { lead_id: other })];
        expect(missedStreaks(rows, 2, NOW)).toEqual([]);
    });
});

describe('patient away for a while', () => {
    it('finds who has not come for the number of days and has nothing booked', () => {
        const last = appointment(40, 'attended');
        expect(absentPatients([appointment(80, 'attended'), last], 30, NOW)).toEqual([{ leadId: LEAD, anchorId: last.id }]);
        expect(absentPatients([last], 41, NOW)).toEqual([]);
    });
    it('is silent with an appointment booked, and after 90 days past the number', () => {
        expect(absentPatients([appointment(40, 'attended'), appointment(-3, null)], 30, NOW)).toEqual([]);
        expect(absentPatients([appointment(121, 'attended')], 30, NOW)).toEqual([]);
        expect(absentPatients([appointment(120, 'attended')], 30, NOW)).toHaveLength(1);
    });
    it('needs a session that was held', () => {
        expect(absentPatients([appointment(60, 'no_show')], 30, NOW)).toEqual([]);
    });
});

describe('receipts waiting', () => {
    it('keeps open charges whose receipt waited the hours asked', () => {
        const rows = [
            { id: 'a', received_at: new Date(NOW - 30 * 3_600_000).toISOString(), charge_status: 'open', patient_id: LEAD },
            { id: 'b', received_at: new Date(NOW - 5 * 3_600_000).toISOString(), charge_status: 'open', patient_id: LEAD },
            { id: 'c', received_at: new Date(NOW - 30 * 3_600_000).toISOString(), charge_status: 'paid', patient_id: LEAD },
        ];
        expect(receiptsWaiting(rows, 24, NOW).map((row) => row.id)).toEqual(['a']);
    });
});

describe('AlertRuleService', () => {
    const rule = (extra: Row = {}) => ({ id: RULE, kind: 'missed_streak', threshold: 2, audience: ['vendedor'], severity: 'warning', escalate_minutes: 240, enabled: true, ...extra });

    it('opens one alert per situation with the trigger text, the rule audience owner and a link to the patient', async () => {
        tables.alert_rules = [rule()];
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        appointmentRows = [appointment(20, 'no_show'), appointment(10, 'no_show')];
        rpcResult = (name) => ({ data: name === 'raise_rule_alert' ? id(900) : null, error: null });
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(1);
        const raise = rpcCalls.find((call) => call.name === 'raise_rule_alert')!;
        expect(raise.args).toMatchObject({
            p_org: ORG, p_rule: RULE, p_lead: LEAD, p_title: ALERT_RULE_TRIGGERS.missed_streak.title, p_body: ALERT_RULE_TRIGGERS.missed_streak.body,
            p_href: `/leads?lead=${LEAD}`,
        });
        expect(String(raise.args.p_ref)).toMatch(new RegExp(`^${RULE}:${LEAD}:`));
        expect(queueAlertDispatch).toHaveBeenCalledWith(ORG, { urgent: false });
    });

    it('does not raise a situation that already has an alert, open or handled', async () => {
        tables.alert_rules = [rule()];
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        const first = appointment(20, 'no_show');
        appointmentRows = [first, appointment(10, 'no_show')];
        tables.alerts = [{ ref: ruleRef(RULE, LEAD, first.id) }];
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(0);
        expect(rpcCalls.filter((call) => call.name === 'raise_rule_alert')).toHaveLength(0);
    });

    it('leaves out patients who left the journey or were erased', async () => {
        tables.alert_rules = [rule()];
        tables.leads = [{ id: LEAD, status: 'perdido', erased_at: null }];
        appointmentRows = [appointment(20, 'no_show'), appointment(10, 'no_show')];
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(0);
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: '2027-01-01T00:00:00Z' }];
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(0);
    });

    it('opens at most the cap per rule and per check', async () => {
        tables.alert_rules = [rule({ kind: 'absent_days', threshold: 30 })];
        const leads = Array.from({ length: 80 }, (_, index) => id(2000 + index));
        tables.leads = leads.map((leadId) => ({ id: leadId, status: 'novo', erased_at: null }));
        appointmentRows = leads.map((leadId) => appointment(40, 'attended', { lead_id: leadId }));
        rpcResult = (name) => ({ data: name === 'raise_rule_alert' ? id(901) : null, error: null });
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(50);
    });

    it('is silent without rules and looks at most every few minutes', async () => {
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(0);
        expect(attendanceCalls).toHaveLength(0);
        tables.alert_rules = [rule()];
        const org = '66666666-6666-4666-8666-666666666666';
        await AlertRuleService.evaluate(org, { now: NOW });
        const calls = attendanceCalls.length;
        await AlertRuleService.evaluate(org, { now: NOW + 60_000 });
        expect(attendanceCalls.length).toBe(calls);
        await AlertRuleService.evaluate(org, { now: NOW + 11 * 60_000 });
        expect(attendanceCalls.length).toBeGreaterThan(calls);
    });

    it('keeps going when one rule fails', async () => {
        tables.alert_rules = [rule({ id: RULE }), rule({ id: '77777777-7777-4777-8777-777777777777', kind: 'absent_days', threshold: 30 })];
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        appointmentRows = [appointment(90, 'attended'), appointment(20, 'no_show'), appointment(10, 'no_show')];
        rpcResult = (name) => (name === 'raise_rule_alert' ? { data: null, error: { message: 'boom' } } : { data: null, error: null });
        const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(0);
        expect(errors).toHaveBeenCalledTimes(2);
        errors.mockRestore();
    });

    it('closes an alert when the rule is gone, off, or the situation ended — and keeps it while it holds', async () => {
        const first = appointment(20, 'no_show');
        const ref = ruleRef(RULE, LEAD, first.id);
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        tables.alert_rules = [rule()];
        appointmentRows = [first, appointment(10, 'no_show')];
        expect((await AlertRuleService.stillOpen(ORG, [ref], NOW)).has(ref)).toBe(true);
        // the patient came: the streak ended
        appointmentRows = [first, appointment(10, 'no_show'), appointment(2, 'attended')];
        expect((await AlertRuleService.stillOpen(ORG, [ref], NOW)).has(ref)).toBe(false);
        // the rule was turned off or deleted: nothing of it is still true
        tables.alert_rules = [];
        appointmentRows = [first, appointment(10, 'no_show')];
        expect((await AlertRuleService.stillOpen(ORG, [ref], NOW)).has(ref)).toBe(false);
        // a ref this engine did not write
        expect((await AlertRuleService.stillOpen(ORG, ['whatever'], NOW)).size).toBe(0);
    });

    it('keeps the alerts when the rules cannot be read', async () => {
        // reconcile treats a throw as "keep everything": the service must throw, not answer an empty set
        const failing = vi.spyOn(AlertRuleService as unknown as { enabledRules: () => Promise<unknown> }, 'enabledRules').mockRejectedValue(new Error('rules unavailable'));
        await expect(AlertRuleService.stillOpen(ORG, [ruleRef(RULE, LEAD, id(1))], NOW)).rejects.toThrow();
        failing.mockRestore();
    });

    it('checks receipts by their own ids and the charge status', async () => {
        const receipt = id(500);
        const ref = ruleRef(RULE, receipt);
        tables.alert_rules = [rule({ kind: 'receipt_waiting', threshold: 24 })];
        tables.monthly_pix_receipts = [{ id: receipt, charge_id: id(501), received_at: new Date(NOW - 30 * 3_600_000).toISOString() }];
        tables.monthly_billing_charges = [{ id: id(501), status: 'open', patient_id: LEAD }];
        expect((await AlertRuleService.stillOpen(ORG, [ref], NOW)).has(ref)).toBe(true);
        tables.monthly_billing_charges = [{ id: id(501), status: 'paid', patient_id: LEAD }];
        expect((await AlertRuleService.stillOpen(ORG, [ref], NOW)).has(ref)).toBe(false);
    });

    it('scopes every read to the organization of the session', async () => {
        tables.alert_rules = [rule(), rule({ id: '88888888-8888-4888-8888-888888888888', kind: 'receipt_waiting', threshold: 24 })];
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        tables.monthly_pix_receipts = [{ id: id(500), charge_id: id(501), received_at: new Date(NOW - 30 * 3_600_000).toISOString() }];
        tables.monthly_billing_charges = [{ id: id(501), status: 'open', patient_id: LEAD }];
        appointmentRows = [appointment(20, 'no_show'), appointment(10, 'no_show')];
        await AlertRuleService.evaluate(OTHER_ORG, { now: NOW, force: true });
        await AlertRuleService.stillOpen(OTHER_ORG, [ruleRef(RULE, LEAD, id(1)), ruleRef('88888888-8888-4888-8888-888888888888', id(500))], NOW);
        await AlertRuleService.list(OTHER_ORG);
        expect(queries.length).toBeGreaterThan(5);
        for (const query of queries) expect(query.eq.organization_id, `table ${query.table}`).toBe(OTHER_ORG);
        expect(attendanceCalls.every((call) => call.org === OTHER_ORG)).toBe(true);
        for (const call of rpcCalls) expect(call.args.p_org, `rpc ${call.name}`).toBe(OTHER_ORG);
    });

    it('saves through the function and explains the refusals', async () => {
        const input = { kind: 'missed_streak', threshold: 2, audience: ['vendedor'], severity: 'warning', escalateMinutes: 240 };
        rpcResult = () => ({ data: RULE, error: null });
        expect(await AlertRuleService.save(ORG, USER, input)).toEqual({ success: true, id: RULE });
        expect(rpcCalls[0]).toMatchObject({ name: 'save_alert_rule', args: { p_org: ORG, p_user: USER, p_id: null, p_kind: 'missed_streak', p_threshold: 2, p_window: null } });
        rpcResult = () => ({ data: null, error: { message: 'ALERT_RULE_LIMIT' } });
        expect(await AlertRuleService.save(ORG, USER, input)).toMatchObject({ success: false, error: expect.stringContaining('20') });
        rpcResult = () => ({ data: null, error: { code: '23505', message: 'dup' } });
        expect(await AlertRuleService.save(ORG, USER, input)).toMatchObject({ success: false, error: expect.stringContaining('Já existe') });
        const before = rpcCalls.length;
        expect(await AlertRuleService.save(ORG, USER, { ...input, kind: 'nope' })).toMatchObject({ success: false });
        expect(rpcCalls.length).toBe(before);
    });

    it('deletes only a valid id', async () => {
        rpcResult = () => ({ data: true, error: null });
        expect(await AlertRuleService.remove(ORG, 'x')).toBe(false);
        expect(rpcCalls).toHaveLength(0);
        expect(await AlertRuleService.remove(ORG, RULE)).toBe(true);
        expect(rpcCalls[0]).toMatchObject({ name: 'delete_alert_rule', args: { p_org: ORG, p_id: RULE } });
    });
});

describe('wiring', () => {
    it('lets only the audited administrator change rules', () => {
        const actions = source('src/app/(dashboard)/settings/alert-rule-actions.ts');
        expect(actions).toContain("requirePermission('settings:manage_organization')");
        expect(actions).toContain("requireAuditedAdminAction('alert_rules.save')");
        expect(actions).toContain("requireAuditedAdminAction('alert_rules.delete')");
        // the organization and the author come from the session: no action takes them as a parameter
        expect(actions).not.toMatch(/export async function \w+\([^)]*(organization|userId)/i);
        for (const event of ['alert_rules.save', 'alert_rules.delete']) {
            expect(source('src/lib/admin-audit.ts')).toContain(`'${event}'`);
            expect(source('src/config/audit-labels.ts')).toContain(`'${event}'`);
        }
    });
    it('runs the rules in the central check and closes their alerts with the others', () => {
        expect(source('src/services/AlertCenterService.ts')).toContain('AlertRuleService');
        expect(source('src/services/AlertService.ts')).toContain('AlertRuleService.stillOpen');
        expect(source('src/services/AlertService.ts')).toContain('alertShowsPatient');
    });
    it('keeps the database function the only writer of rules and rule alerts', () => {
        const sql = source('supabase/migrations/20270203000000_platform_alert_rules.sql');
        expect(sql).toContain('ALTER TABLE public.alert_rules ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('GRANT SELECT ON TABLE public.alert_rules TO service_role');
        expect(sql.match(/SECURITY DEFINER SET search_path = ''/g)).toHaveLength(3);
        expect(sql.match(/TO service_role;/g)).toHaveLength(4);
        expect(sql).toContain("ALERT_RULE_LIMIT");
        expect(source('src/services/AlertRuleService.ts')).not.toMatch(/\.from\('alert_rules'\)\s*\.(insert|update|delete|upsert)/);
    });
});

describe('rule preview', () => {
    const input = { kind: 'missed_streak', threshold: 2, audience: ['vendedor'], severity: 'warning', escalateMinutes: 240 };
    it('counts the patients without creating anything or returning a name', async () => {
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        appointmentRows = [appointment(20, 'no_show'), appointment(10, 'no_show')];
        const result = await AlertRuleService.preview(ORG, input, NOW);
        expect(result).toEqual({ success: true, count: 1 });
        expect(rpcCalls).toHaveLength(0);
        expect(JSON.stringify(result)).not.toContain(LEAD);
        for (const query of queries) expect(query.eq.organization_id).toBe(ORG);
    });
    it('refuses a value outside the closed lists and survives a failed read', async () => {
        expect(await AlertRuleService.preview(ORG, { ...input, threshold: 99 }, NOW)).toMatchObject({ success: false });
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        appointmentRows = [appointment(20, 'no_show'), appointment(10, 'no_show')];
        const failing = vi.spyOn(AlertRuleService as unknown as { findings: () => Promise<unknown> }, 'findings').mockRejectedValue(new Error('x'));
        expect(await AlertRuleService.preview(ORG, input, NOW)).toMatchObject({ success: false, error: expect.stringContaining('Tente de novo') });
        failing.mockRestore();
    });
});

describe('cancelled several times', () => {
    const cancel = (daysAgo: number, extra: Partial<AttendanceRow> = {}) => appointment(daysAgo - 5, null, {
        status: 'cancelled', cancel_reason: 'Trabalho ou horário', cancelled_by_type: 'agent', cancelled_at: new Date(NOW - daysAgo * DAY).toISOString(), ...extra,
    });
    it('finds a patient who cancelled the number of times inside the period, anchored at the cancellation that reached it', () => {
        const first = cancel(12); const second = cancel(5);
        expect(patientCancellations([first, second], 2, 30, NOW)).toEqual([{ leadId: LEAD, anchorId: second.id }]);
        expect(patientCancellations([first, second], 3, 30, NOW)).toEqual([]);
        // outside the period they do not add up
        expect(patientCancellations([cancel(40), cancel(5)], 2, 30, NOW)).toEqual([]);
    });
    it('counts by the day the patient cancelled, and ignores what is not theirs', () => {
        const rows = [
            cancel(12), cancel(8, { cancel_reason: 'Pagamento não confirmado' }), // the clinic called it off
            cancel(7, { cancelled_by_type: 'system' }), // end of a fixed weekly time
            cancel(6, { cancel_reason: 'Horário fixo encerrado' }),
        ];
        expect(patientCancellations(rows, 2, 30, NOW)).toEqual([]);
        const moved = cancel(10);
        expect(patientCancellations([moved, cancel(5), appointment(3, null, { rescheduled_from: moved.id })], 2, 30, NOW)).toEqual([]);
    });
    it('is one situation per burst and closes by itself one period later', () => {
        const rows = [cancel(20), cancel(15), cancel(10), cancel(5)];
        const found = patientCancellations(rows, 2, 30, NOW);
        expect(found).toHaveLength(1);
        expect(found[0].anchorId).toBe(rows[1].id); // the burst is anchored where it started, the next ones belong to it
        expect(patientCancellations(rows, 2, 30, NOW + 60 * DAY)).toEqual([]);
    });
});

describe('conversation without an answer', () => {
    const conversation = { id: id(700), lead_id: LEAD, handled_by: 'human', status: 'open', queue: null };
    const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
    const messages = (list: Array<{ id: string; sender_type: string; created_at: string }>) => new Map([[conversation.id, list]]);
    it('finds a conversation the team left for the minutes asked and anchors it at the first message waiting', () => {
        const list = [{ id: id(703), sender_type: 'contact', created_at: at(20) }, { id: id(702), sender_type: 'contact', created_at: at(45) }, { id: id(701), sender_type: 'human', created_at: at(90) }];
        expect(unansweredConversations([conversation], messages(list), 30, NOW, INBOX_TEAM_QUEUE)).toEqual([{ conversationId: conversation.id, leadId: LEAD, anchorId: id(702) }]);
        expect(unansweredConversations([conversation], messages(list), 60, NOW, INBOX_TEAM_QUEUE)).toEqual([]);
    });
    it('is silent once the team answered, with the assistant, closed, or in the team chat', () => {
        const waiting = [{ id: id(702), sender_type: 'contact', created_at: at(45) }];
        const answered = [{ id: id(703), sender_type: 'human', created_at: at(10) }, ...waiting];
        expect(unansweredConversations([conversation], messages(answered), 30, NOW, INBOX_TEAM_QUEUE)).toEqual([]);
        expect(unansweredConversations([{ ...conversation, handled_by: 'agent' }], messages(waiting), 30, NOW, INBOX_TEAM_QUEUE)).toEqual([]);
        expect(unansweredConversations([{ ...conversation, status: 'closed' }], messages(waiting), 30, NOW, INBOX_TEAM_QUEUE)).toEqual([]);
        expect(unansweredConversations([{ ...conversation, queue: INBOX_TEAM_QUEUE }], messages(waiting), 30, NOW, INBOX_TEAM_QUEUE)).toEqual([]);
    });
    it('opens a new situation when the patient writes again after an answer', () => {
        const again = [{ id: id(705), sender_type: 'contact', created_at: at(40) }, { id: id(704), sender_type: 'human', created_at: at(50) }, { id: id(702), sender_type: 'contact', created_at: at(80) }];
        expect(unansweredConversations([conversation], messages(again), 30, NOW, INBOX_TEAM_QUEUE)[0].anchorId).toBe(id(705));
    });
});

describe('the two new triggers in the rule', () => {
    it('asks for the period only where the trigger has one', () => {
        const base = { kind: 'cancellations', threshold: 2, audience: ['vendedor'], severity: 'warning', escalateMinutes: 240 };
        expect(sanitizeAlertRuleInput({ ...base, windowDays: 30 })).toMatchObject({ success: true, value: { windowDays: 30 } });
        expect(sanitizeAlertRuleInput(base).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...base, windowDays: 6 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...base, windowDays: 91 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...base, kind: 'missed_streak', windowDays: 30 })).toMatchObject({ success: true, value: { windowDays: null } });
        expect(sanitizeAlertRuleInput({ ...base, kind: 'conversation_unanswered', threshold: 4 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...base, kind: 'conversation_unanswered', threshold: 1441 }).success).toBe(false);
        expect(sanitizeAlertRuleInput({ ...base, kind: 'conversation_unanswered', threshold: 30 }).success).toBe(true);
    });
    it('drops stored rows whose period is missing or out of range', () => {
        const row = { id: RULE, kind: 'cancellations', threshold: 2, window_days: 30, audience: ['vendedor'], severity: 'warning', escalate_minutes: 240, enabled: true };
        expect(ruleFromRow(row)).toMatchObject({ kind: 'cancellations', windowDays: 30 });
        expect(ruleFromRow({ ...row, window_days: null })).toBeNull();
        expect(ruleFromRow({ ...row, window_days: 500 })).toBeNull();
    });
    it('says them in the clinic words and links to the conversation', () => {
        expect(alertRuleSentence('cancellations', 3, 30)).toBe('Quando o paciente desmarcar 3 vezes em 30 dias');
        expect(alertRuleSentence('conversation_unanswered', 30)).toBe('Quando uma conversa ficar 30 minutos sem resposta da equipe');
        expect(alertRuleSentence('conversation_unanswered', 120)).toContain('2 horas');
        expect(ruleHref('conversation_unanswered', LEAD, id(700))).toBe(`/atendimento?conversa=${id(700)}`);
        expect(ruleHref('cancellations', LEAD)).toBe(`/leads?lead=${LEAD}`);
    });
});

describe('the new triggers in the service', () => {
    const rule = (extra: Row = {}) => ({ id: RULE, kind: 'cancellations', threshold: 2, window_days: 30, audience: ['vendedor'], severity: 'warning', escalate_minutes: 240, enabled: true, ...extra });
    it('opens the cancellation alert with a link to the patient', async () => {
        tables.alert_rules = [rule()];
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        const cancel = (daysAgo: number) => appointment(daysAgo - 5, null, { status: 'cancelled', cancel_reason: 'Trabalho ou horário', cancelled_by_type: 'agent', cancelled_at: new Date(NOW - daysAgo * DAY).toISOString() });
        appointmentRows = [cancel(12), cancel(5)];
        rpcResult = (name) => ({ data: name === 'raise_rule_alert' ? id(950) : null, error: null });
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(1);
        expect(rpcCalls.find((call) => call.name === 'raise_rule_alert')!.args).toMatchObject({ p_title: ALERT_RULE_TRIGGERS.cancellations.title, p_href: `/leads?lead=${LEAD}`, p_lead: LEAD });
        // read the period twice back so the burst is anchored the same way each time
        expect(attendanceCalls[0].from).toBe(new Date(NOW - 60 * DAY).toISOString());
    });
    it('opens the conversation alert with a link to that conversation', async () => {
        tables.alert_rules = [rule({ kind: 'conversation_unanswered', threshold: 30, window_days: null })];
        tables.omnichannel_conversations = [{ id: id(700), lead_id: LEAD, handled_by: 'human', status: 'open', queue: null }];
        tables.omnichannel_messages = [{ id: id(702), conversation_id: id(700), sender_type: 'contact', created_at: new Date(NOW - 45 * 60_000).toISOString() }];
        rpcResult = (name) => ({ data: name === 'raise_rule_alert' ? id(951) : null, error: null });
        expect(await AlertRuleService.evaluate(ORG, { now: NOW, force: true })).toBe(1);
        const raise = rpcCalls.find((call) => call.name === 'raise_rule_alert')!;
        expect(raise.args).toMatchObject({ p_href: `/atendimento?conversa=${id(700)}`, p_lead: LEAD });
        expect(String(raise.args.p_ref)).toBe(ruleRef(RULE, id(700), id(702)));
        for (const query of queries) expect(query.eq.organization_id, `table ${query.table}`).toBe(ORG);
    });
    it('closes the conversation alert when the team answers and keeps it while it waits', async () => {
        tables.alert_rules = [rule({ kind: 'conversation_unanswered', threshold: 30, window_days: null })];
        tables.omnichannel_conversations = [{ id: id(700), lead_id: LEAD, handled_by: 'human', status: 'open', queue: null }];
        const ref = ruleRef(RULE, id(700), id(702));
        tables.omnichannel_messages = [{ id: id(702), conversation_id: id(700), sender_type: 'contact', created_at: new Date(NOW - 45 * 60_000).toISOString() }];
        expect((await AlertRuleService.stillOpen(ORG, [ref], NOW)).has(ref)).toBe(true);
        tables.omnichannel_messages = [{ id: id(703), conversation_id: id(700), sender_type: 'human', created_at: new Date(NOW - 5 * 60_000).toISOString() }, ...tables.omnichannel_messages];
        expect((await AlertRuleService.stillOpen(ORG, [ref], NOW)).has(ref)).toBe(false);
    });
    it('looks at one patient right after an event, and only at the rules the event decides', async () => {
        tables.alert_rules = [rule(), rule({ id: '77777777-7777-4777-8777-777777777777', kind: 'absent_days', threshold: 30, window_days: null })];
        tables.leads = [{ id: LEAD, status: 'novo', erased_at: null }];
        appointmentRows = [appointment(90, 'attended')];
        const org = '66666666-6666-4666-8666-666666666666';
        await AlertRuleService.evaluate(org, { now: NOW, kinds: ['missed_streak', 'cancellations'], leadIds: [LEAD] });
        expect(attendanceCalls).toHaveLength(1); // the absent-days rule belongs to the scheduled check
        expect(attendanceCalls[0].options).toEqual({ leadIds: [LEAD] });
        // an event never waits for the spacing of the full check
        await AlertRuleService.evaluate(org, { now: NOW + 1000, kinds: ['cancellations'], leadIds: [LEAD] });
        expect(attendanceCalls).toHaveLength(2);
    });
});

describe('the event hooks', () => {
    it('look at the patient after a miss and after a cancellation, and never fail the action', async () => {
        const scheduling = source('src/services/SchedulingService.ts');
        expect(scheduling).toContain("import { queueAlertRuleCheck } from '@/lib/alert-rule-trigger'");
        expect(scheduling.match(/queueAlertRuleCheck\(organizationId, row\.lead_id\)/g)).toHaveLength(2);
        const { queueAlertRuleCheck, queueAlertRuleSweep } = await import('../src/lib/alert-rule-trigger');
        expect(() => queueAlertRuleCheck(ORG, LEAD)).not.toThrow(); // outside a request it does nothing
        expect(() => queueAlertRuleCheck(ORG, null)).not.toThrow();
        expect(() => queueAlertRuleSweep(ORG)).not.toThrow();
    });
    it('check the time-based rules whenever somebody has the bell open, without an external scheduler', () => {
        const service = source('src/services/AlertService.ts');
        expect(service).toContain("import { queueAlertRuleSweep } from '@/lib/alert-rule-trigger'");
        expect(service.match(/queueAlertRuleSweep\(organizationId\)/g)).toHaveLength(1);
        // the sweep is the full check, so it keeps the service's own spacing and is never forced
        const trigger = source('src/lib/alert-rule-trigger.ts');
        expect(trigger).toContain('AlertRuleService.evaluate(organizationId)');
        expect(trigger).not.toMatch(/evaluate\(organizationId, \{[^}]*force/);
    });
});
