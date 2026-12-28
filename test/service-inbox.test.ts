import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    cleanInboxNote,
    countInboxViews,
    filterInboxConversations,
    inboxQueues,
    isInboxStatus,
    normalizeInboxChannel,
    type InboxConversation,
} from '../src/config/service-inbox';

const read = (f: string) => readFileSync(f, 'utf8');

const conversation = (overrides: Partial<InboxConversation>): InboxConversation => ({
    id: 'c', channel: 'whatsapp', status: 'active', handledBy: 'agent', queue: null,
    assignedTo: null, assignedName: null, contactName: 'Contato', contactPhone: null,
    unreadCount: 0, lastMessageAt: null, lastMessage: null, lead: null, lastInboundAt: null, isSimulated: false, ...overrides,
});

const sample = [
    conversation({ id: 'a', contactName: 'Ana Souza', contactPhone: '+55 11 98888-1111', queue: 'Recepção', lastMessage: 'Quero agendar' }),
    conversation({ id: 'b', contactName: 'Bruno', handledBy: 'human', assignedTo: 'me', queue: 'Unidade Centro' }),
    conversation({ id: 'c', contactName: 'Carla', handledBy: 'human', assignedTo: 'other', status: 'pending' }),
    conversation({ id: 'd', contactName: 'Davi', status: 'closed', assignedTo: 'me' }),
];

describe('service inbox views', () => {
    it('counts every inbox; closed conversations only appear in "Encerradas"', () => {
        expect(countInboxViews(sample, 'me')).toEqual({ all: 3, mine: 1, unassigned: 1, agent: 1, team: 2, closed: 1 });
    });

    it('filters by view, queue and search (name, message or phone digits)', () => {
        const ids = (list: InboxConversation[]) => list.map((item) => item.id);
        expect(ids(filterInboxConversations(sample, { view: 'mine', queue: null, search: '', userId: 'me' }))).toEqual(['b']);
        expect(ids(filterInboxConversations(sample, { view: 'all', queue: 'Recepção', search: '', userId: 'me' }))).toEqual(['a']);
        expect(ids(filterInboxConversations(sample, { view: 'all', queue: null, search: 'agendar', userId: 'me' }))).toEqual(['a']);
        expect(ids(filterInboxConversations(sample, { view: 'all', queue: null, search: '98888', userId: 'me' }))).toEqual(['a']);
        expect(ids(filterInboxConversations(sample, { view: 'mine', queue: null, search: '', userId: null }))).toEqual([]);
    });

    it('lists queues once, sorted, and normalizes stored values', () => {
        expect(inboxQueues(sample)).toEqual(['Recepção', 'Unidade Centro']);
        expect(normalizeInboxChannel('telegram')).toBe('whatsapp');
        expect(isInboxStatus('closed')).toBe(true);
        expect(isInboxStatus('deleted')).toBe(false);
        expect(cleanInboxNote('  ok  ')).toBe('ok');
        expect(cleanInboxNote('   ')).toBeNull();
        expect(cleanInboxNote('x'.repeat(2001))).toBeNull();
    });
});

describe('service inbox server boundaries', () => {
    const actions = read('src/app/(dashboard)/atendimento/actions.ts');
    const service = read('src/services/InboxService.ts');

    it('requires leads:edit on every exported action', () => {
        const exported = actions.match(/export async function \w+/g) || [];
        expect(exported.length).toBeGreaterThanOrEqual(6);
        const bodies = actions.split('export async function ').slice(1);
        for (const body of bodies) expect(body).toContain("requirePermission('leads:edit')");
    });

    it('scopes every query to the caller organization and proves ownership before writes', () => {
        const fromCalls = service.match(/\.from\('[a-z_]+'\)/g) || [];
        const orgFilters = service.match(/\.eq\('organization_id', organizationId\)|organization_id: organizationId/g) || [];
        expect(orgFilters.length).toBeGreaterThanOrEqual(fromCalls.length);
        for (const method of ['assign', 'setHandler', 'setStatus', 'addNote', 'getMessages']) {
            const body = service.split(`static async ${method}(`)[1]?.split('\n    }\n')[0] || '';
            expect(body).toContain('assertConversation(organizationId, conversationId)');
        }
    });

    it('sends to the contact only through the WhatsApp service, never from the browser', () => {
        expect(actions).not.toMatch(/graph\.facebook|wa\.me/i);
        expect(actions).toMatch(/sendInboxReply[\s\S]*?requirePermission\('leads:edit'\)[\s\S]*?WhatsAppService\.sendTeamReply\(organizationId/);
        expect(actions).toMatch(/simulateContactMessage[\s\S]*?InboxService\.simulatedRecipient\(organizationId, conversationId\)/);
        const ui = read('src/components/inbox/ServiceInbox.tsx');
        expect(ui).toContain('Para retomar, o WhatsApp só aceita o modelo aprovado');
        expect(ui).toContain('Conversa simulada: a mensagem não sai do CRM.');
        expect(ui).toContain('Não registre informações clínicas.');
    });

    it('is reachable from both navigation layouts and audited in the authenticated matrix', () => {
        expect(read('src/config/workspace.ts')).toContain("{ href: '/atendimento', label: 'Atendimento', icon: 'conversations' }");
        expect(read('src/config/workspace.ts')).toContain("{ href: '/atendimento', label: 'Conversas', icon: 'conversations', requires: 'leads:edit' }");
        expect(read('test/e2e/run-authenticated-smoke.mjs')).toContain("LOCAL_QA_TENANT_LEAK: atendimento");
    });
});

describe('service inbox migration', () => {
    const sql = read('supabase/migrations/20261129000100_platform_service_inbox.sql');

    it('links conversations to leads without requiring a deal', () => {
        expect(sql).toContain('ALTER COLUMN deal_id DROP NOT NULL');
        expect(sql).toMatch(/FOREIGN KEY \(lead_id\) REFERENCES public\.leads\(id\) ON DELETE SET NULL/);
        expect(sql).toMatch(/FOREIGN KEY \(assigned_to\) REFERENCES public\.profiles\(id\) ON DELETE SET NULL/);
        expect(sql).toContain("'instagram'::text");
    });

    it('is additive: no table drops, data deletes or grants', () => {
        expect(sql).not.toMatch(/DROP TABLE|DROP COLUMN|DELETE FROM|^\s*UPDATE\b|\bGRANT\b|DISABLE ROW LEVEL SECURITY/m);
    });
});

describe('handing a conversation back to the assistant', () => {
    it('lets the assistant answer what the contact left unanswered, only in the last 24 hours', () => {
        const actions = readFileSync('src/app/(dashboard)/atendimento/actions.ts', 'utf8');
        const service = readFileSync('src/services/WhatsAppService.ts', 'utf8');
        expect(actions).toMatch(/handler === 'agent' \? await WhatsAppService\.answerPending\(organizationId, conversationId\)/);
        const pending = service.slice(service.indexOf('static async answerPending('), service.indexOf('static async agentReply('));
        expect(pending).toContain("conversation.handled_by === 'human'");
        expect(pending).toContain('24 * 3_600_000');
        expect(pending).toContain('WhatsAppService.agentReply(organizationId, conversationId)');
    });

    it('keeps no demo conversation with the assistant waiting on an unanswered contact', () => {
        const seed = readFileSync('supabase/demo/clinic-demo-seed.sql', 'utf8');
        expect(seed).toContain("(2, 0,  'agent',   false, 'O prazo do laudo");
        expect(seed).toContain("(1, 3,  'agent',   false, 'Perfeito, Mariana");
    });
});
