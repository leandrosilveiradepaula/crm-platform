import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

vi.mock('@/lib/supabase/admin', () => ({
    createAdminClient: () => ({
        rpc: (name: string, args: Record<string, unknown>) => { rpcCalls.push({ name, args }); return Promise.resolve({ data: true, error: null }); },
        from: (table: string) => {
            const chain: Record<string, unknown> = {};
            for (const name of ['select', 'eq', 'is', 'in', 'order', 'limit']) chain[name] = () => chain;
            chain.maybeSingle = () => Promise.resolve({ data: (tables[table] || [])[0] ?? null, error: null });
            chain.then = (resolveFn: (value: unknown) => unknown) => resolveFn({ data: tables[table] || [], error: null });
            return chain;
        },
    }),
}));

import { AlertService } from '../src/services/AlertService';
import { alertAge, alertVisibleTo, alertView, sortAlerts, type AlertRow } from '../src/config/alerts';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const alert = (patch: Partial<AlertRow> = {}): AlertRow => ({
    id: 'a1', kind: 'conversation_waiting', audience: ['vendedor'], audience_user_ids: [], severity: 'warning', title: 'T', body: null,
    href: '/atendimento?conversa=c1', ref: 'c1', seen_at: null, escalated_at: null, created_at: at(5), ...patch,
});

beforeEach(() => {
    for (const key of Object.keys(tables)) delete tables[key];
    rpcCalls.length = 0;
});

describe('who sees an alert', () => {
    it('shows it to the target role, to a named user and, once escalated, to manager and administrator', () => {
        expect(alertVisibleTo(alert(), 'vendedor', USER)).toBe(true);
        expect(alertVisibleTo(alert(), 'finance', USER)).toBe(false);
        expect(alertVisibleTo(alert(), 'manager', USER)).toBe(false);
        expect(alertVisibleTo(alert({ audience: [], audience_user_ids: [USER] }), 'therapist', USER)).toBe(true);
        expect(alertVisibleTo(alert({ audience: [], audience_user_ids: [USER] }), 'therapist', 'someone-else')).toBe(false);
        const escalated = alert({ escalated_at: at(1) });
        expect(alertVisibleTo(escalated, 'manager', USER)).toBe(true);
        expect(alertVisibleTo(escalated, 'admin', USER)).toBe(true);
        expect(alertVisibleTo(escalated, 'support', USER)).toBe(false);
    });

    it('lists urgent first and then the one that waited longest', () => {
        const sorted = sortAlerts([alert({ id: 'new', created_at: at(1) }), alert({ id: 'old', created_at: at(30) }), alert({ id: 'hot', severity: 'urgent', created_at: at(2) })]);
        expect(sorted.map((item) => item.id)).toEqual(['hot', 'old', 'new']);
    });

    it('hands the screens no role lists and no outside link', () => {
        const view = alertView(alert({ href: '//evil.example/x' }));
        expect(view.href).toBeNull();
        expect(Object.keys(view)).not.toContain('audience');
        expect(Object.keys(view)).not.toContain('audience_user_ids');
        expect(alertView(alert()).href).toBe('/atendimento?conversa=c1');
    });

    it('tells the age in plain words', () => {
        const now = Date.now();
        expect(alertAge(new Date(now - 20_000).toISOString(), now)).toBe('agora');
        expect(alertAge(new Date(now - 5 * 60_000).toISOString(), now)).toBe('há 5 min');
        expect(alertAge(new Date(now - 3 * 3_600_000).toISOString(), now)).toBe('há 3 h');
        expect(alertAge(new Date(now - 24 * 3_600_000).toISOString(), now)).toBe('há 1 dia');
    });
});

describe('the waiting-conversation alert', () => {
    it('opens for a conversation the team holds and nobody answered', async () => {
        tables.omnichannel_conversations = [{ id: 'c1', lead_id: 'l1', handled_by: 'human', status: 'pending', queue: null }];
        tables.omnichannel_messages = [{ conversation_id: 'c1', sender_type: 'contact', created_at: at(3) }];
        await AlertService.syncConversation(ORG, 'c1');
        const raised = rpcCalls.find((call) => call.name === 'raise_alert');
        expect(raised?.args).toMatchObject({ p_org: ORG, p_kind: 'conversation_waiting', p_ref: 'c1', p_audience: ['vendedor'], p_href: '/atendimento?conversa=c1' });
        // No patient data in the alert itself.
        expect(JSON.stringify(raised?.args)).not.toMatch(/nome|telefone|phone/i);
    });

    it('closes when the team already answered', async () => {
        tables.omnichannel_conversations = [{ id: 'c1', lead_id: 'l1', handled_by: 'human', status: 'active', queue: null }];
        tables.omnichannel_messages = [
            { conversation_id: 'c1', sender_type: 'human', created_at: at(1) },
            { conversation_id: 'c1', sender_type: 'contact', created_at: at(3) },
        ];
        await AlertService.syncConversation(ORG, 'c1');
        expect(rpcCalls.some((call) => call.name === 'raise_alert')).toBe(false);
        expect(rpcCalls.find((call) => call.name === 'resolve_alerts')?.args).toMatchObject({ p_kind: 'conversation_waiting', p_refs: ['c1'] });
    });

    it('closes when the assistant has the conversation again, and ignores the team chat', async () => {
        tables.omnichannel_conversations = [{ id: 'c1', lead_id: null, handled_by: 'agent', status: 'active', queue: null }];
        await AlertService.syncConversation(ORG, 'c1');
        expect(rpcCalls.map((call) => call.name)).toEqual(['resolve_alerts']);
        rpcCalls.length = 0;
        tables.omnichannel_conversations = [{ id: 'c2', lead_id: null, handled_by: 'human', status: 'pending', queue: 'Equipe' }];
        await AlertService.syncConversation(ORG, 'c2');
        expect(rpcCalls).toEqual([]);
    });

    it('closes the alerts whose conversation was answered when someone opens the bell', async () => {
        tables.alerts = [alert({ ref: 'c1' })];
        tables.omnichannel_conversations = [{ id: 'c1', handled_by: 'human', status: 'active' }];
        tables.omnichannel_messages = [{ conversation_id: 'c1', sender_type: 'human', created_at: at(1) }];
        const mine = await AlertService.mine(ORG, USER, 'vendedor');
        expect(mine.alerts).toEqual([]);
        expect(rpcCalls.find((call) => call.name === 'resolve_alerts')?.args).toMatchObject({ p_refs: ['c1'] });
        expect(rpcCalls[0].name).toBe('escalate_due_alerts');
    });

    it('keeps the ones still waiting and counts the unseen', async () => {
        tables.alerts = [alert({ ref: 'c1' }), alert({ id: 'a2', ref: 'c2', seen_at: at(1) }), alert({ id: 'a3', ref: 'c3', audience: ['finance'] })];
        tables.omnichannel_conversations = [{ id: 'c1', handled_by: 'human', status: 'pending' }, { id: 'c2', handled_by: 'human', status: 'pending' }];
        tables.omnichannel_messages = [
            { conversation_id: 'c1', sender_type: 'contact', created_at: at(4) }, { conversation_id: 'c2', sender_type: 'contact', created_at: at(9) },
        ];
        const mine = await AlertService.mine(ORG, USER, 'vendedor');
        expect(mine.alerts.map((item) => item.id).sort()).toEqual(['a1', 'a2']);
        expect(mine.unseen).toBe(1);
    });
});

describe('contract', () => {
    it('hooks the alert into every path that hands a conversation to the team', () => {
        expect(source('src/services/WhatsAppService.ts')).toContain('AlertService.syncConversation(organizationId, conversation.id)');
        expect(source('src/services/WhatsAppService.ts')).toContain('AlertService.syncConversation(organizationId, conversationId)');
        expect(source('src/services/WebChatService.ts')).toContain('AlertService.syncConversation');
    });

    it('serves the bell to every profile of the care layout, with ids checked on the server', () => {
        const actions = source('src/app/(dashboard)/alert-actions.ts');
        expect(actions).toContain("allowOwnAgendaOnly: true, allowBillingOnly: true");
        expect(actions).toContain('UUID.test(id)');
        expect(source('src/components/layout/CareNav.tsx')).toContain('<AlertBell variant="rail" />');
        expect(source('src/components/layout/Header.tsx')).toContain('<AlertBell variant="bar" />');
    });

    it('keeps the table server-only: the service role reads and the functions write', () => {
        const migration = source('supabase/migrations/20270201000000_platform_alerts.sql');
        expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
        expect(migration).toContain('REVOKE ALL ON TABLE public.alerts FROM PUBLIC, anon, authenticated, service_role');
        expect(migration).toContain('GRANT SELECT ON TABLE public.alerts TO service_role');
        expect(migration.match(/SECURITY DEFINER SET search_path = ''/g)).toHaveLength(5);
        expect(migration.match(/TO service_role;/g)?.length).toBe(6);
    });
});
