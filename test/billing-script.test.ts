import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createFakeDb } from './helpers/fake-supabase';
import {
    cancelSubscription, exportOrganization, limitValue, listPlans, savePlan, setPlan, startTrial, usagePeriod, usageReport,
} from '../scripts/lib/billing.mjs';
import { usagePeriod as appUsagePeriod } from '../src/services/SubscriptionService';
import { PLAN_CODE, TRIAL_DAYS } from '../src/config/subscription';
import { TRIAL_DAYS as SCRIPT_TRIAL_DAYS } from '../scripts/lib/billing.mjs';

const ORG = '11111111-1111-4111-8111-111111111111';
const NOW = Date.UTC(2027, 0, 10, 12, 0, 0);

function setup() {
    const db = createFakeDb();
    db.tables.organizations = [{ id: ORG, name: 'Clínica Exemplo', status: 'active', created_at: '2026-12-01T00:00:00Z' }];
    return db;
}
const events = (db: ReturnType<typeof setup>) => (db.tables.organization_events ?? []).map((row) => row.kind);

describe('plans and subscriptions by the operator', () => {
    it('agrees with the application on the month and the trial range', () => {
        for (const at of [Date.UTC(2027, 0, 10), Date.UTC(2027, 1, 1, 2, 59), Date.UTC(2027, 1, 1, 3, 0)]) expect(usagePeriod(at)).toBe(appUsagePeriod(new Date(at)));
        expect(SCRIPT_TRIAL_DAYS).toEqual(TRIAL_DAYS);
        expect(PLAN_CODE.test('basico')).toBe(true);
    });

    it('saves a plan with unlimited as the default, updates it, and refuses bad values', async () => {
        const db = setup();
        await savePlan(db.client, { code: 'basico', name: ' Básico ', users: '5', whatsapp: '1000', now: NOW });
        expect(db.tables.plans).toEqual([expect.objectContaining({ code: 'basico', name: 'Básico', max_users: 5, max_whatsapp_messages: 1000, max_ai_calls: null, active: true })]);
        await savePlan(db.client, { code: 'basico', name: 'Básico', users: 'ilimitado', ai: '0', active: false });
        expect(db.tables.plans).toHaveLength(1);
        expect(db.tables.plans[0]).toMatchObject({ max_users: null, max_ai_calls: 0, active: false });
        await expect(savePlan(db.client, { code: 'Básico!', name: 'x' })).rejects.toThrow(/Código/);
        await expect(savePlan(db.client, { code: 'ok', name: 'x' })).rejects.toThrow(/nome/);
        expect(() => limitValue('0', 'pessoas', 1)).toThrow();
        expect(() => limitValue('1.5', 'pessoas', 1)).toThrow();
        expect(limitValue(undefined, 'pessoas', 1)).toBeNull();
        expect((await listPlans(db.client))).toHaveLength(1);
    });

    it('O-1: set-plan makes the subscription active, takes it out of a trial or cancellation and records an event', async () => {
        const db = setup();
        await savePlan(db.client, { code: 'basico', name: 'Básico' });
        await startTrial(db.client, { organizationId: ORG, planCode: 'basico', days: 14, now: NOW });
        expect(db.tables.organization_subscriptions[0]).toMatchObject({ status: 'trial', trial_ends_at: new Date(NOW + 14 * 86_400_000).toISOString(), plan_code: 'basico' });
        await cancelSubscription(db.client, { organizationId: ORG, reason: ' fim do contrato ', now: NOW });
        expect(db.tables.organization_subscriptions[0]).toMatchObject({ status: 'canceled', cancel_reason: 'fim do contrato', canceled_at: new Date(NOW).toISOString() });
        const result = await setPlan(db.client, { organizationId: ORG, planCode: 'basico', periodEnds: '2027-02-28', now: NOW });
        expect(result).toMatchObject({ status: 'active', periodEndsAt: '2027-03-01T02:59:59.000Z' });
        expect(db.tables.organization_subscriptions).toHaveLength(1);
        expect(db.tables.organization_subscriptions[0]).toMatchObject({ status: 'active', trial_ends_at: null, canceled_at: null, cancel_reason: null });
        expect(events(db)).toEqual(['trial_started', 'canceled', 'plan_set']);
    });

    it('O-1: refuses an unknown clinic, an unknown or disabled plan, bad days, a double cancel and a cancel without subscription', async () => {
        const db = setup();
        await savePlan(db.client, { code: 'basico', name: 'Básico' });
        await savePlan(db.client, { code: 'antigo', name: 'Antigo', active: false });
        await expect(setPlan(db.client, { organizationId: 'x', planCode: 'basico' })).rejects.toThrow(/Organização inválida/);
        await expect(setPlan(db.client, { organizationId: '22222222-2222-4222-8222-222222222222', planCode: 'basico' })).rejects.toThrow(/não encontrada/);
        await expect(setPlan(db.client, { organizationId: ORG, planCode: 'nada' })).rejects.toThrow(/Plano não encontrado/);
        await expect(setPlan(db.client, { organizationId: ORG, planCode: 'antigo' })).rejects.toThrow(/desativado/);
        await expect(setPlan(db.client, { organizationId: ORG, planCode: 'basico', periodEnds: '28/02/2027' })).rejects.toThrow(/AAAA-MM-DD/);
        await expect(startTrial(db.client, { organizationId: ORG, planCode: 'basico', days: 0 })).rejects.toThrow(/dias de teste/);
        await expect(startTrial(db.client, { organizationId: ORG, planCode: 'basico', days: 91 })).rejects.toThrow(/dias de teste/);
        await expect(cancelSubscription(db.client, { organizationId: ORG })).rejects.toThrow(/não tem assinatura/);
        await setPlan(db.client, { organizationId: ORG, planCode: 'basico' });
        await cancelSubscription(db.client, { organizationId: ORG });
        await expect(cancelSubscription(db.client, { organizationId: ORG })).rejects.toThrow(/já está encerrada/);
        // Cancelling never touches the company's data.
        expect(db.tables.organizations).toHaveLength(1);
    });

    it('reports the plan and the month use', async () => {
        const db = setup();
        await savePlan(db.client, { code: 'basico', name: 'Básico', users: '3' });
        await setPlan(db.client, { organizationId: ORG, planCode: 'basico', now: NOW });
        db.tables.organization_usage = [{ organization_id: ORG, period: '2027-01-01', metric: 'whatsapp_messages', used: 7 }, { organization_id: ORG, period: '2026-12-01', metric: 'whatsapp_messages', used: 99 }];
        db.tables.profiles = [{ id: 'a', organization_id: ORG, status: 'active' }, { id: 'b', organization_id: ORG, status: 'inactive' }];
        const report = await usageReport(db.client, { organizationId: ORG, now: NOW });
        expect(report).toMatchObject({ organization: 'Clínica Exemplo', period: '2027-01-01', users: 1, pendingInvitations: 0, whatsappMessages: 7, aiCalls: 0, plan: { code: 'basico' }, subscription: { status: 'active' } });
    });
});

describe('export of one company', () => {
    const catalog = [
        { table_name: 'patients_like', columns: ['id', 'name'], omitted: ['token'] },
        { table_name: 'empty_table', columns: ['id'], omitted: [] },
        { table_name: 'big_table', columns: ['id'], omitted: [] },
    ];
    function exportDb() {
        const db = setup();
        const big = Array.from({ length: 1200 }, (_, i) => ({ id: i }));
        db.rpcs.export_catalog = () => catalog;
        db.rpcs.export_table_page = (args) => {
            const rows = args.p_table === 'patients_like' ? [{ id: 1, name: 'Paciente Teste' }] : args.p_table === 'big_table' ? big : [];
            return rows.slice(Number(args.p_offset), Number(args.p_offset) + Number(args.p_limit));
        };
        return db;
    }
    const memory = () => {
        const written = new Map<string, string>();
        return { written, files: { ensureDir: async () => undefined, writeText: async (path: string, text: string) => { written.set(path, text); } } };
    };

    it('E-1: writes one file per table that has rows, in pages, with a manifest and an event', async () => {
        const db = exportDb();
        const { written, files } = memory();
        const manifest = await exportOrganization(db.client, { organizationId: ORG, directory: '/saida', files, now: NOW });
        expect([...written.keys()].sort()).toEqual(['/saida/big_table.json', '/saida/manifest.json', '/saida/organization.json', '/saida/patients_like.json']);
        expect(JSON.parse(written.get('/saida/big_table.json')!)).toHaveLength(1200);
        expect(manifest).toMatchObject({ organizationId: ORG, tables: { patients_like: 1, big_table: 1200 }, omittedColumns: { patients_like: ['token'] } });
        expect(JSON.parse(written.get('/saida/manifest.json')!).exportedAt).toBe(new Date(NOW).toISOString());
        expect(events(db)).toEqual(['exported']);
    });

    it('E-1: refuses an unknown company and writes nothing', async () => {
        const db = exportDb();
        const { written, files } = memory();
        await expect(exportOrganization(db.client, { organizationId: '22222222-2222-4222-8222-222222222222', directory: '/saida', files })).rejects.toThrow(/não encontrada/);
        await expect(exportOrganization(db.client, { organizationId: 'x', directory: '/saida', files })).rejects.toThrow(/inválida/);
        expect(written.size).toBe(0);
    });

    it('stops with a clear message when a table cannot be read', async () => {
        const db = exportDb();
        db.errors.rpcs.add('export_table_page');
        await expect(exportOrganization(db.client, { organizationId: ORG, directory: '/saida', files: memory().files })).rejects.toThrow(/Falha ao exportar/);
    });

    it('the command line asks for confirmation before writing, and never deletes', () => {
        const cli = readFileSync('scripts/provision-organization.mjs', 'utf8');
        const lib = readFileSync('scripts/lib/billing.mjs', 'utf8');
        expect(cli).toContain("flags.yes !== true");
        expect(cli).toMatch(/WRITES = new Set\(\[[^\]]*'export'/);
        expect(lib).not.toMatch(/\.delete\(\)|DELETE FROM|TRUNCATE/i);
    });
});
