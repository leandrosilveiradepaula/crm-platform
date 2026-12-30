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
            for (const name of ['select', 'eq', 'is', 'in', 'order', 'limit', 'gte']) chain[name] = () => chain;
            chain.maybeSingle = () => Promise.resolve({ data: (tables[table] || [])[0] ?? null, error: null });
            chain.then = (resolveFn: (value: unknown) => unknown) => resolveFn({ data: tables[table] || [], error: null });
            return chain;
        },
    }),
}));

const settled: Array<[string, unknown[]]> = [];
vi.mock('../src/services/PatientSurveyService', () => ({ PatientSurveyService: { handleAlert: async (...args: unknown[]) => { settled.push(['survey', args]); return true; } } }));
vi.mock('../src/services/AgendaBlockService', () => ({ AgendaBlockService: { resolveConflicts: async (...args: unknown[]) => { settled.push(['block', args]); return true; } } }));

import { AlertService } from '../src/services/AlertService';
import { ALERT_KIND_CONFIG, alertAge, alertHrefFor, alertVisibleTo, alertView, sortAlerts, type AlertRow } from '../src/config/alerts';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const alert = (patch: Partial<AlertRow> = {}): AlertRow => ({
    id: 'a1', kind: 'conversation_waiting', audience: ['vendedor'], audience_user_ids: [], severity: 'warning', title: 'T', body: null,
    href: '/atendimento?conversa=c1', ref: 'c1', lead_id: null, seen_at: null, escalated_at: null, created_at: at(5), ...patch,
});

beforeEach(() => {
    for (const key of Object.keys(tables)) delete tables[key];
    rpcCalls.length = 0;
    settled.length = 0;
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

describe('the money job alert', () => {
    it('opens for a failed job with its screen and closes on the next good run', async () => {
        await AlertService.reportBillingJob(ORG, 'payout_closing', true);
        expect(rpcCalls.find((call) => call.name === 'raise_alert')?.args).toMatchObject({
            p_kind: 'billing_job_failed', p_ref: 'payout_closing', p_audience: ['finance', 'admin'], p_href: '/financeiro/repasses',
        });
        rpcCalls.length = 0;
        await AlertService.reportBillingJob(ORG, 'payout_closing', false);
        expect(rpcCalls.map((call) => call.name)).toEqual(['resolve_alerts']);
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

describe('every alert kind', () => {
    const kinds = Object.entries(ALERT_KIND_CONFIG);

    it('goes to the people the clinic chose', () => {
        expect(ALERT_KIND_CONFIG.conversation_waiting.audience).toEqual(['vendedor']);
        expect(ALERT_KIND_CONFIG.pix_receipt.audience).toEqual(['finance', 'admin']);
        expect(ALERT_KIND_CONFIG.appointment_missed.audience).toEqual(['vendedor']);
        expect(ALERT_KIND_CONFIG.appointment_cancelled.audience).toEqual(['vendedor']);
        expect(ALERT_KIND_CONFIG.charge_send_failed.audience).toEqual(['finance']);
        expect(ALERT_KIND_CONFIG.payout_send_failed.audience).toEqual(['finance', 'admin']);
        expect(ALERT_KIND_CONFIG.reminder_failed.audience).toEqual(['vendedor']);
        expect(ALERT_KIND_CONFIG.survey_failed.audience).toEqual(['vendedor']);
        expect(ALERT_KIND_CONFIG.survey_low_score.audience).toEqual(['admin']);
        expect(ALERT_KIND_CONFIG.agenda_closed.audience).toEqual(['vendedor']);
        expect(ALERT_KIND_CONFIG.patient_risk.audience).toEqual(['vendedor', 'admin']);
        expect(ALERT_KIND_CONFIG.patient_risk.severity).toBe('urgent');
    });

    it('fits the table and never carries a value, a message or a name in its text', () => {
        for (const [kind, config] of kinds) {
            expect(kind, kind).toMatch(/^[a-z_]{3,40}$/);
            expect(config.title.length).toBeGreaterThan(0);
            expect(config.title.length).toBeLessThanOrEqual(160);
            expect(config.body.length).toBeLessThanOrEqual(400);
            expect(`${config.title} ${config.body}`, kind).not.toMatch(/R\$|\d{2,}/);
            if (config.href) expect(config.href.startsWith('/') && !config.href.startsWith('//')).toBe(true);
        }
    });

    it('opens only screens the receiving profile can use', () => {
        expect(alertHrefFor('finance', '/financeiro/comprovantes')).toBe('/financeiro/comprovantes');
        expect(alertHrefFor('finance', '/atendimento?conversa=c1')).toBeNull();
        expect(alertHrefFor('therapist', '/atendimento?conversa=c1')).toBeNull();
        expect(alertHrefFor('therapist', '/minha-agenda')).toBe('/minha-agenda');
        expect(alertHrefFor('vendedor', '/agenda')).toBe('/agenda');
        expect(alertHrefFor('admin', 'https://evil.example')).toBeNull();
    });
});

describe('risk alert', () => {
    it('opens for a message with signs of crisis, with no message text in it', async () => {
        await AlertService.checkRisk(ORG, { id: 'c9', leadId: null }, 'eu quero morrer');
        const raised = rpcCalls.find((call) => call.name === 'raise_alert');
        expect(raised?.args).toMatchObject({ p_kind: 'patient_risk', p_ref: 'c9', p_severity: 'urgent', p_audience: ['vendedor', 'admin'] });
        expect(JSON.stringify(raised?.args)).not.toMatch(/morrer/);
    });

    it('stays quiet for an ordinary message', async () => {
        await AlertService.checkRisk(ORG, { id: 'c9', leadId: null }, 'Bom dia, quero remarcar minha consulta');
        expect(rpcCalls).toEqual([]);
    });
});

describe('alerts close when their cause is gone', () => {
    const open = (kind: string, ref: string) => alert({ id: `${kind}-${ref}`, kind, ref, audience: ['finance', 'vendedor', 'admin'] });
    const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

    it('closes a receipt whose charge was paid, keeps one whose charge is still open', async () => {
        tables.alerts = [open('pix_receipt', ID(1)), open('pix_receipt', ID(2))];
        tables.monthly_pix_receipts = [{ id: ID(1), charge_id: ID(5), patient_id: ID(7), received_at: at(60) }, { id: ID(2), charge_id: ID(6), patient_id: ID(8), received_at: at(60) }];
        tables.monthly_billing_charges = [{ id: ID(5), patient_id: ID(7), status: 'paid' }, { id: ID(6), patient_id: ID(8), status: 'open', amount_cents: 7000 }];
        const mine = await AlertService.mine(ORG, USER, 'finance');
        expect(mine.alerts.map((item) => item.id)).toEqual([`pix_receipt-${ID(2)}`]);
        expect(rpcCalls.find((call) => call.name === 'resolve_alerts')?.args).toMatchObject({ p_kind: 'pix_receipt', p_refs: [ID(1)] });
    });

    it('closes a miss that was undone and a failed reminder that was sent', async () => {
        tables.alerts = [open('appointment_missed', ID(1)), open('reminder_failed', ID(2))];
        tables.appointments = [
            { id: ID(1), attendance: 'attended' },
            { id: ID(2), status: 'confirmed', reminder_status: 'sent', starts_at: new Date(Date.now() + 3_600_000).toISOString() },
        ];
        const mine = await AlertService.mine(ORG, USER, 'vendedor');
        expect(mine.alerts).toEqual([]);
    });

    it('keeps an alert whose cause is still true (a survey still waiting)', async () => {
        tables.alerts = [open('survey_failed', ID(3))];
        tables.patient_surveys = [{ id: ID(3), status: 'waiting' }];
        const mine = await AlertService.mine(ORG, USER, 'vendedor');
        expect(mine.alerts).toHaveLength(1);
    });

    it('shows the patient by the clinic setting (first name by default, hidden on request)', async () => {
        tables.alerts = [alert({ id: 'x', kind: 'appointment_cancelled', ref: ID(4), lead_id: ID(7), audience: ['vendedor'] })];
        tables.leads = [{ id: ID(7), contact_name: 'MARIA DA SILVA' }];
        expect((await AlertService.mine(ORG, USER, 'vendedor')).alerts[0].patient).toBe('Maria');
        tables.app_settings = [{ value: { patientName: 'hidden' } }];
        expect((await AlertService.mine(ORG, USER, 'vendedor')).alerts[0].patient).toBe('Paciente');
    });
});

describe('alerts that mirror another screen', () => {
    const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const open = (kind: string, ref: string, audience: string[]) => alert({ id: `${kind}-${ref}`, kind, ref, audience });

    it('keeps a low survey rating until it is handled and closes it afterwards', async () => {
        tables.alerts = [open('survey_low_score', ID(1), ['admin']), open('survey_low_score', ID(2), ['admin'])];
        tables.patient_surveys = [{ id: ID(1), alert_status: 'open' }, { id: ID(2), alert_status: 'handled' }];
        const mine = await AlertService.mine(ORG, USER, 'admin');
        expect(mine.alerts.map((item) => item.id)).toEqual([`survey_low_score-${ID(1)}`]);
        expect(rpcCalls.find((call) => call.name === 'resolve_alerts')?.args).toMatchObject({ p_kind: 'survey_low_score', p_refs: [ID(2)] });
    });

    it('keeps a closed period while patients are still to be sorted out', async () => {
        tables.alerts = [open('agenda_closed', ID(3), ['vendedor']), open('agenda_closed', ID(4), ['vendedor'])];
        tables.agenda_blocks = [
            { id: ID(3), conflicts: [{ name: 'x' }], conflicts_resolved_at: null },
            { id: ID(4), conflicts: [{ name: 'x' }], conflicts_resolved_at: new Date().toISOString() },
        ];
        const mine = await AlertService.mine(ORG, USER, 'vendedor');
        expect(mine.alerts.map((item) => item.id)).toEqual([`agenda_closed-${ID(3)}`]);
    });

    it('settles the survey rating or the closed period when a person handles the alert', async () => {
        tables.alerts = [{ kind: 'survey_low_score', ref: ID(1) }];
        expect(await AlertService.handle(ORG, USER, 'admin', ID(9))).toBe(true);
        tables.alerts = [{ kind: 'agenda_closed', ref: ID(2) }];
        expect(await AlertService.handle(ORG, USER, 'vendedor', ID(9))).toBe(true);
        expect(settled.map(([name, args]) => [name, args[0], args[1], args[2]])).toEqual([['survey', ORG, ID(1), USER], ['block', ORG, ID(2), USER]]);
    });

    it('does not settle anything for a kind that mirrors nothing', async () => {
        tables.alerts = [{ kind: 'pix_receipt', ref: ID(5) }];
        await AlertService.handle(ORG, USER, 'finance', ID(9));
        expect(settled).toEqual([]);
    });

    it('is wired at the places where the items are created and settled', () => {
        expect(source('src/services/PatientSurveyService.ts')).toContain("'survey_low_score'");
        const blocks = source('src/services/AgendaBlockService.ts');
        expect(blocks).toContain("tryRaise(organizationId, 'agenda_closed'");
        expect(blocks).toContain("tryResolve(organizationId, 'agenda_closed'");
        expect(source('src/app/(dashboard)/hoje/page.tsx')).toContain('<TodayAlerts />');
        expect(source('src/components/today/TodayAlerts.tsx')).toContain('ALERT_KINDS_LISTED_ON_TODAY');
    });
});

describe('contract', () => {
    it('hooks the alert into every path that hands a conversation to the team', () => {
        expect(source('src/services/WhatsAppService.ts')).toContain('AlertService.syncConversation(organizationId, conversation.id)');
        expect(source('src/services/WhatsAppService.ts')).toContain('AlertService.syncConversation(organizationId, conversationId)');
        expect(source('src/services/WebChatService.ts')).toContain('AlertService.syncConversation');
    });

    it('raises the other alerts where the events happen', () => {
        expect(source('src/services/WhatsAppService.ts')).toContain("'pix_receipt'");
        expect(source('src/services/WhatsAppService.ts')).toContain('AlertService.checkRisk');
        expect(source('src/services/WebChatService.ts')).toContain('AlertService.checkRisk');
        const scheduling = source('src/services/SchedulingService.ts');
        expect(scheduling).toContain("'appointment_missed'");
        expect(scheduling).toContain("'appointment_cancelled'");
        expect(scheduling).toContain("'reminder_failed'");
        expect(source('src/services/PatientSurveyService.ts')).toContain("'survey_failed'");
        expect(source('src/services/MonthlyPixWhatsAppService.ts')).toContain("'charge_send_failed'");
        expect(source('src/services/ProfessionalPayoutService.ts')).toContain("'payout_send_failed'");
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
