import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
const sent: Array<{ userId: string; message: { title: string; body: string; url: string; tag: string } }> = [];
let agendaEnabled = true;
let timeZone = 'America/Sao_Paulo';

vi.mock('@/lib/supabase/admin', () => ({
    createAdminClient: () => ({
        rpc: (name: string, args: Record<string, unknown>) => {
            rpcCalls.push({ name, args });
            if (name === 'claim_alert_push') return Promise.resolve({ data: args.p_ids, error: null });
            return Promise.resolve({ data: true, error: null });
        },
        from: (table: string) => {
            const chain: Record<string, unknown> = {};
            for (const name of ['select', 'eq', 'is', 'in', 'order', 'limit', 'or', 'not']) chain[name] = () => chain;
            chain.maybeSingle = () => Promise.resolve({ data: (tables[table] || [])[0] ?? null, error: null });
            chain.then = (resolveFn: (value: unknown) => unknown) => resolveFn({ data: tables[table] || [], error: null });
            return chain;
        },
    }),
}));
vi.mock('../src/services/AgendaAlertService', () => ({
    AgendaAlertService: {
        settings: async () => ({ enabled: agendaEnabled }),
        sendToUser: async (_org: string, userId: string, message: { title: string; body: string; url: string; tag: string }) => { sent.push({ userId, message }); return 1; },
    },
}));
vi.mock('../src/services/SchedulingService', () => ({ SchedulingService: { settings: async () => ({ timeZone }) } }));
vi.mock('@/lib/alert-dispatch-trigger', () => ({ queueAlertDispatch: () => undefined }));

import { AlertCenterService } from '../src/services/AlertCenterService';
import {
    DEFAULT_ALERT_CENTER_SETTINGS, alertPushMessage, escalationMinutesFor, inQuietHours, sanitizeAlertCenterSettings,
} from '../src/config/alert-center';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const ORG = '11111111-1111-4111-8111-111111111111';
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const NOON = Date.parse('2026-12-29T15:00:00Z'); // 12:00 in São Paulo
const NIGHT = Date.parse('2026-12-29T03:00:00Z'); // 00:00 in São Paulo

const row = (patch: Row = {}): Row => ({
    id: 'a1', kind: 'appointment_cancelled', audience: ['vendedor'], audience_user_ids: [], severity: 'warning', title: 'Paciente cancelou uma consulta', body: 'Corpo',
    href: '/agenda', ref: 'r1', lead_id: null, seen_at: null, escalated_at: null, created_at: at(5), pushed_at: null, escalation_pushed_at: null, ...patch,
});

beforeEach(() => {
    for (const key of Object.keys(tables)) delete tables[key];
    rpcCalls.length = 0;
    sent.length = 0;
    agendaEnabled = true;
    timeZone = 'America/Sao_Paulo';
    tables.profiles = [
        { id: 'u-recep', role: 'vendedor' }, { id: 'u-admin', role: 'admin' }, { id: 'u-manager', role: 'manager' },
        { id: 'u-fin', role: 'finance' }, { id: 'u-ther', role: 'therapist' },
    ];
});

describe('settings and quiet hours', () => {
    it('keeps only valid values and the kinds the clinic really changed', () => {
        const clean = sanitizeAlertCenterSettings({
            quietEnabled: 'x', quietFrom: '25:00', quietTo: '06:30', retentionDays: 5000,
            escalationMinutes: { conversation_waiting: 30, pix_receipt: 240, patient_risk: 1, nonsense: 10 },
        });
        expect(clean.quietEnabled).toBe(true);
        expect(clean.quietFrom).toBe('20:00');
        expect(clean.quietTo).toBe('06:30');
        expect(clean.retentionDays).toBe(365);
        expect(clean.escalationMinutes).toEqual({ conversation_waiting: 30, patient_risk: 5 });
        expect(escalationMinutesFor('conversation_waiting', clean)).toBe(30);
        expect(escalationMinutesFor('pix_receipt', clean)).toBe(240);
    });

    it('knows the quiet period, across midnight and in the clinic time zone', () => {
        expect(inQuietHours(DEFAULT_ALERT_CENTER_SETTINGS, NIGHT, 'America/Sao_Paulo')).toBe(true);
        expect(inQuietHours(DEFAULT_ALERT_CENTER_SETTINGS, NOON, 'America/Sao_Paulo')).toBe(false);
        expect(inQuietHours({ ...DEFAULT_ALERT_CENTER_SETTINGS, quietEnabled: false }, NIGHT, 'America/Sao_Paulo')).toBe(false);
        expect(inQuietHours({ ...DEFAULT_ALERT_CENTER_SETTINGS, quietFrom: '12:00', quietTo: '12:00' }, NOON, 'America/Sao_Paulo')).toBe(false);
        // Same moment, another zone: 15:00 UTC is outside the quiet period there too, 03:00 UTC is not.
        expect(inQuietHours({ ...DEFAULT_ALERT_CENTER_SETTINGS, quietFrom: '01:00', quietTo: '05:00' }, NIGHT, 'UTC')).toBe(true);
    });
});

describe('the phone alert text', () => {
    it('says what it is for one alert and bundles several', () => {
        const one = alertPushMessage([{ id: 'a1', title: 'Paciente faltou', body: 'Corpo', patient: 'Maria', href: '/agenda', urgent: false }], 'vendedor');
        expect(one).toMatchObject({ title: 'Paciente faltou', body: 'Maria. Toque para abrir.', url: '/agenda', tag: 'alert-a1' });
        const bundle = alertPushMessage(['a', 'b', 'c', 'd'].map((id) => ({ id, title: `T${id}`, body: null, patient: null, href: '/agenda', urgent: false })), 'vendedor');
        expect(bundle.title).toBe('4 alertas esperando');
        expect(bundle.body).toContain('e mais 1');
        expect(bundle.url).toBe('/');
    });

    it('does not send a screen the profile cannot open', () => {
        const message = alertPushMessage([{ id: 'a1', title: 'T', body: null, patient: null, href: '/atendimento?conversa=c1', urgent: false }], 'finance');
        expect(message.url).toBe('/');
    });
});

describe('dispatch', () => {
    it('sends a new alert once to its audience only, and claims it first', async () => {
        tables.alerts = [row()];
        expect(await AlertCenterService.dispatch(ORG, NOON)).toBe(1);
        expect(sent.map((item) => item.userId)).toEqual(['u-recep']);
        expect(rpcCalls.find((call) => call.name === 'claim_alert_push')?.args).toMatchObject({ p_ids: ['a1'], p_escalation: false });
    });

    it('does nothing when the clinic turned the phone alerts off', async () => {
        agendaEnabled = false;
        tables.alerts = [row()];
        expect(await AlertCenterService.dispatch(ORG, NOON)).toBe(0);
        expect(rpcCalls).toEqual([]);
    });

    it('holds ordinary alerts in the quiet hours but lets the urgent one through', async () => {
        tables.alerts = [row(), row({ id: 'a2', kind: 'patient_risk', severity: 'urgent', title: 'Paciente pode estar em risco', audience: ['vendedor', 'admin'], audience_user_ids: ['u-ther'] })];
        await AlertCenterService.dispatch(ORG, NIGHT);
        expect(rpcCalls.find((call) => call.name === 'claim_alert_push')?.args.p_ids).toEqual(['a2']);
        expect(sent.map((item) => item.userId).sort()).toEqual(['u-admin', 'u-recep', 'u-ther']);
        expect(sent.every((item) => item.message.tag === 'alert-a2')).toBe(true);
    });

    it('sends what waited together, one message per person, after the quiet hours', async () => {
        tables.alerts = [row(), row({ id: 'a2', kind: 'appointment_cancelled', title: 'Outro cancelamento', ref: 'r2' })];
        await AlertCenterService.dispatch(ORG, NOON);
        expect(sent).toHaveLength(1);
        expect(sent[0].message.title).toBe('2 alertas esperando');
    });

    it('takes the escalated alert to the manager and the administrator, not again to the audience', async () => {
        tables.alerts = [row({ pushed_at: at(20), escalated_at: at(1) })];
        await AlertCenterService.dispatch(ORG, NOON);
        expect(sent.map((item) => item.userId).sort()).toEqual(['u-admin', 'u-manager']);
        expect(rpcCalls.find((call) => call.name === 'claim_alert_push')?.args).toMatchObject({ p_escalation: true });
    });

    it('closes an alert whose cause is gone instead of sending it', async () => {
        tables.alerts = [row({ kind: 'appointment_missed', ref: '00000000-0000-4000-8000-000000000001' })];
        tables.appointments = [{ id: '00000000-0000-4000-8000-000000000001', attendance: 'attended' }];
        expect(await AlertCenterService.dispatch(ORG, NOON)).toBe(0);
        expect(sent).toEqual([]);
        expect(rpcCalls.find((call) => call.name === 'resolve_alerts')?.args).toMatchObject({ p_kind: 'appointment_missed' });
    });
});

describe('scheduled run', () => {
    it('escalates, sends and purges with the clinic retention', async () => {
        tables.alerts = [];
        tables.app_settings = [{ value: { retentionDays: 60 } }];
        await AlertCenterService.run(ORG, { purge: true, now: NOON });
        expect(rpcCalls.map((call) => call.name)).toEqual(['escalate_due_alerts', 'purge_handled_alerts']);
        expect(rpcCalls[1].args).toMatchObject({ p_days: 60 });
    });
});

describe('contract', () => {
    it('is driven by the frequent check, the daily run and the bell', () => {
        expect(source('src/app/api/cron/agenda-alerts/route.ts')).toContain('AlertCenterService.run(organizationId)');
        expect(source('src/app/api/cron/agenda-alerts/route.ts')).toContain('AlertCenterService.runAll()');
        expect(source('src/app/api/cron/appointment-reminders/route.ts')).toContain('AlertCenterService.runAll({ purge: true })');
        expect(source('src/services/AlertService.ts')).toContain('queueAlertDispatch');
        expect(source('src/components/layout/AlertBell.tsx')).toContain('<AgendaAlertsPanel scope="center" />');
    });

    it('lets every profile manage its own phones, the financial one included', () => {
        expect(source('src/app/(dashboard)/minha-agenda/alert-actions.ts')).toContain('allowOwnAgendaOnly: true, allowBillingOnly: true');
    });

    it('lets only audited administrators change the rules', () => {
        const actions = source('src/app/(dashboard)/settings/alert-center-actions.ts');
        expect(actions).toContain("requirePermission('settings:manage_organization')");
        expect(actions).toContain("requireAuditedAdminAction('alert_center.save')");
        expect(source('src/lib/admin-audit.ts')).toContain("'alert_center.save'");
        expect(source('src/config/audit-labels.ts')).toContain("'alert_center.save'");
    });

    it('sends each alert at most once, atomically, and keeps the table server-only', () => {
        const migration = source('supabase/migrations/20270202000000_platform_alert_push.sql');
        expect(migration).toContain('escalation_pushed_at IS NULL');
        expect(migration.match(/SECURITY DEFINER SET search_path = ''/g)).toHaveLength(2);
        expect(migration).toContain('REVOKE ALL ON FUNCTION public.claim_alert_push');
        expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.purge_handled_alerts(uuid, integer) TO service_role');
    });
});
