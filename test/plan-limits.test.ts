import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, installUsageRpc } from './helpers/fake-supabase';

const db = createFakeDb();
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));
vi.mock('@/services/ChannelConnectionService', () => ({
    ChannelConnectionService: {
        row: async () => ({ external_id: '123456789012345', enabled: true }),
        secrets: () => ({ accessToken: 'token-de-teste' }),
    },
}));
vi.mock('@/lib/secret-box', () => ({ isSecretBoxReady: () => true, openSecret: () => 'chave-de-teste', sealSecret: () => 'x' }));

import { EvolutionService } from '../src/services/EvolutionService';
import { WhatsAppService, describeWhatsAppError } from '../src/services/WhatsAppService';
import { TeamService } from '../src/services/TeamService';
import { SubscriptionService } from '../src/services/SubscriptionService';
import { ServiceAgentLlmService } from '../src/services/ServiceAgentLlmService';
import { TranscriptionService } from '../src/services/TranscriptionService';
import { aiLimitResponse } from '../src/lib/ai-route-guard';
import { LIMIT_MESSAGES, UsageLimitError } from '../src/config/subscription';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONVERSATION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const plan = (limits: Record<string, number | null>) => ({ organization_id: ORG, status: 'active', plans: { code: 'basico', name: 'Básico', max_users: null, max_whatsapp_messages: null, max_ai_calls: null, ...limits } });
const used = (metric: string) => Number(db.tables.organization_usage?.find((row) => row.metric === metric)?.used ?? 0);
const fetchSpy = vi.fn();

beforeEach(() => {
    SubscriptionService.forget(ORG);
    db.errors.tables.clear();
    db.errors.rpcs.clear();
    db.tables = {
        organizations: [{ id: ORG, name: 'Clínica', status: 'active' }],
        organization_subscriptions: [plan({})], organization_usage: [], profiles: [], invitations: [],
        omnichannel_conversations: [{ id: CONVERSATION, organization_id: ORG, lead_id: null, handled_by: null, status: 'open', external_id: '5511988887777', unread_count: 0, is_simulated: false, last_inbound_at: new Date().toISOString(), channel: 'whatsapp' }],
        omnichannel_messages: [],
        service_agent_llm: [],
    };
    installUsageRpc(db, () => '2027-01-01');
    vi.spyOn(EvolutionService, 'line').mockResolvedValue(null);
    fetchSpy.mockReset();
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.OK' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('WhatsApp message limit', () => {
    it('U-2: counts each message that leaves and refuses the next one with the plan message, without calling Meta', async () => {
        db.tables.organization_subscriptions = [plan({ max_whatsapp_messages: 2 })];
        for (let i = 0; i < 2; i++) expect(await WhatsAppService.sendTeamReply(ORG, CONVERSATION, USER, `Olá ${i}`)).toMatchObject({ ok: true });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(await WhatsAppService.sendTeamReply(ORG, CONVERSATION, USER, 'Mais uma')).toEqual({ ok: false, message: LIMIT_MESSAGES.whatsapp_messages });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(used('whatsapp_messages')).toBe(2);
    });

    it('gives the count back when Meta refuses the message', async () => {
        db.tables.organization_subscriptions = [plan({ max_whatsapp_messages: 2 })];
        fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 400 }));
        expect(await WhatsAppService.sendTeamReply(ORG, CONVERSATION, USER, 'Olá')).toMatchObject({ ok: false });
        expect(used('whatsapp_messages')).toBe(0);
    });

    it('does not count or limit a simulated conversation, and has no limit without a plan', async () => {
        db.tables.organization_subscriptions = [plan({ max_whatsapp_messages: 0 })];
        db.tables.omnichannel_conversations[0].is_simulated = true;
        expect(await WhatsAppService.sendTeamReply(ORG, CONVERSATION, USER, 'Teste')).toMatchObject({ ok: true });
        expect(used('whatsapp_messages')).toBe(0);
        db.tables.omnichannel_conversations[0].is_simulated = false;
        db.tables.organization_subscriptions = [];
        SubscriptionService.forget(ORG);
        expect(await WhatsAppService.sendTeamReply(ORG, CONVERSATION, USER, 'Sem plano')).toMatchObject({ ok: true });
    });

    it('U-4: sends anyway when the counter is down', async () => {
        db.tables.organization_subscriptions = [plan({ max_whatsapp_messages: 1 })];
        db.errors.rpcs.add('consume_usage');
        expect(await WhatsAppService.sendTeamReply(ORG, CONVERSATION, USER, 'Olá')).toMatchObject({ ok: true });
    });

    it('describes the limit error with the plan message', () => {
        expect(describeWhatsAppError(new UsageLimitError('whatsapp_messages'))).toBe(LIMIT_MESSAGES.whatsapp_messages);
    });
});

describe('people limit in the team screen', () => {
    const admin = { id: 'p1', organization_id: ORG, status: 'active', role: 'admin', email: 'admin@exemplo.com' };

    it('U-1: refuses a new invitation at the limit and keeps the older one', async () => {
        db.tables.organization_subscriptions = [plan({ max_users: 1 })];
        db.tables.profiles = [admin];
        const result = await TeamService.invite(ORG, 'p1', { email: 'novo@exemplo.com', role: 'support' });
        expect(result).toEqual({ success: false, error: LIMIT_MESSAGES.users });
        expect(db.tables.invitations).toHaveLength(0);
    });

    it('accepts an invitation while there is room, and replaces one for the same e-mail at the limit', async () => {
        db.tables.organization_subscriptions = [plan({ max_users: 2 })];
        db.tables.profiles = [admin];
        expect(await TeamService.invite(ORG, 'p1', { email: 'novo@exemplo.com', role: 'support' })).toMatchObject({ success: true });
        expect(await TeamService.invite(ORG, 'p1', { email: 'outro@exemplo.com', role: 'support' })).toEqual({ success: false, error: LIMIT_MESSAGES.users });
        expect(await TeamService.invite(ORG, 'p1', { email: 'novo@exemplo.com', role: 'support' })).toMatchObject({ success: true });
        expect(db.tables.invitations.filter((row) => row.status === 'pending')).toHaveLength(1);
    });

    it('refuses to reactivate a person when the plan has no room, but not to keep someone active', async () => {
        db.tables.organization_subscriptions = [plan({ max_users: 1 })];
        db.tables.profiles = [admin, { id: 'p2', organization_id: ORG, status: 'inactive', role: 'support' }];
        expect(await TeamService.setActive(ORG, 'p1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true)).toEqual({ success: false, error: 'Pessoa não encontrada.' });
        db.tables.profiles[1].id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        expect(await TeamService.setActive(ORG, 'p1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true)).toEqual({ success: false, error: LIMIT_MESSAGES.users });
        expect(db.tables.profiles[1].status).toBe('inactive');
    });
});

describe('AI limit', () => {
    const connection = { organization_id: ORG, provider: 'openai', model: 'gpt-5', effort: 'low', api_key_ciphertext: 'sealed', api_key_hint: '1234' };

    it('U-3: refuses the clinic AI and the transcription at the limit, with the plan message', async () => {
        db.tables.organization_subscriptions = [plan({ max_ai_calls: 0 })];
        db.tables.service_agent_llm = [connection];
        expect(await ServiceAgentLlmService.reply(ORG, 'instruções', [{ role: 'user', content: 'oi' }])).toEqual({ ok: false, message: LIMIT_MESSAGES.ai_calls });
        expect(await TranscriptionService.transcribe(ORG, new Uint8Array([1, 2, 3]), 'audio/ogg', fetchSpy as unknown as typeof fetch))
            .toEqual({ ok: false, reason: 'limit', message: LIMIT_MESSAGES.ai_calls });
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(used('ai_calls')).toBe(0);
    });

    it('the shared-key routes answer 429 with the plan message at the limit and pass otherwise', async () => {
        db.tables.organization_subscriptions = [plan({ max_ai_calls: 1 })];
        expect(await aiLimitResponse(ORG)).toBeNull();
        const refused = await aiLimitResponse(ORG);
        expect(refused?.status).toBe(429);
        expect(await refused?.json()).toEqual({ error: LIMIT_MESSAGES.ai_calls });
    });
});
