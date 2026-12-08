import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import {
    AGENT_HANDOFF_TAG, WHATSAPP_WINDOW_MS, agentConversation, isInsideCustomerWindow, parseWhatsAppWebhook,
    phoneFromWaId, splitAgentReply, whatsappLeadOrigin,
} from '../src/config/whatsapp';
import { verifyHubSignature } from '../src/lib/hub-signature';
import { isPublicRoute } from '../src/lib/public-routes';

const read = (file: string) => readFileSync(file, 'utf8');

// Shape of a Cloud API delivery (click-to-WhatsApp ad + a delivery receipt).
const delivery = {
    object: 'whatsapp_business_account',
    entry: [{
        id: '111', changes: [{
            field: 'messages', value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '5511900000000', phone_number_id: '123456789012345' },
                contacts: [{ profile: { name: 'Ana Souza' }, wa_id: '5511988887777' }],
                messages: [
                    {
                        from: '5511988887777', id: 'wamid.A', timestamp: '1764400000', type: 'text', text: { body: 'Oi, vi o anúncio' },
                        referral: { source_url: 'https://www.instagram.com/p/abc/', source_id: '120000000001', source_type: 'ad', headline: 'Terapia para ansiedade', ctwa_clid: 'x' },
                    },
                    { from: '5511988887777', id: 'wamid.B', timestamp: '1764400060', type: 'image', image: { caption: 'meu convênio' } },
                    { from: 'not-a-number', id: 'wamid.C', type: 'text', text: { body: 'ignored' } },
                ],
                statuses: [{ id: 'wamid.OUT', status: 'read' }, { id: 'wamid.X', status: 'weird' }],
            },
        }],
    }],
};

describe('WhatsApp webhook payload', () => {
    it('reads messages, the ad referral and receipts, and ignores anything else', () => {
        const [first] = parseWhatsAppWebhook(delivery);
        expect(first.phoneNumberId).toBe('123456789012345');
        expect(first.inbound).toHaveLength(2);
        expect(first.inbound[0]).toMatchObject({ waId: '5511988887777', name: 'Ana Souza', messageId: 'wamid.A', text: 'Oi, vi o anúncio' });
        expect(first.inbound[0].referral).toMatchObject({ sourceId: '120000000001', headline: 'Terapia para ansiedade', sourceType: 'ad' });
        expect(first.inbound[1].text).toBe('[Imagem] meu convênio');
        expect(first.statuses).toEqual([{ messageId: 'wamid.OUT', status: 'read' }]);
        expect(parseWhatsAppWebhook({ object: 'page', entry: [] })).toEqual([]);
        expect(parseWhatsAppWebhook(null)).toEqual([]);
    });

    it('keeps Meta\'s reason for a failed delivery', () => {
        const [first] = parseWhatsAppWebhook({
            object: 'whatsapp_business_account',
            entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1234567' }, statuses: [
                { id: 'wamid.F', status: 'failed', errors: [{ code: 131030, title: 'Recipient phone number not in allowed list' }] },
                { id: 'wamid.G', status: 'failed' },
            ] } }] }],
        });
        expect(first.statuses).toEqual([
            { messageId: 'wamid.F', status: 'failed', error: '131030 Recipient phone number not in allowed list' },
            { messageId: 'wamid.G', status: 'failed', error: null },
        ]);
    });

    it('turns the ad into the lead origin; plain messages come from WhatsApp', () => {
        const [first] = parseWhatsAppWebhook(delivery);
        expect(whatsappLeadOrigin(first.inbound[0].referral)).toEqual({
            source: 'Instagram', utm_source: 'instagram', utm_medium: 'click_to_whatsapp',
            utm_campaign: 'Terapia para ansiedade', utm_content: 'ad:120000000001',
        });
        expect(whatsappLeadOrigin(null)).toMatchObject({ source: 'WhatsApp', utm_source: 'whatsapp' });
        expect(phoneFromWaId('5511988887777')).toBe('11988887777');
        expect(phoneFromWaId('14155550100')).toBe('14155550100');
    });

    it('checks the signature against the raw body in constant time', () => {
        const raw = JSON.stringify(delivery);
        const secret = 'a'.repeat(32);
        const good = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
        expect(verifyHubSignature(raw, good, secret)).toBe(true);
        expect(verifyHubSignature(raw + ' ', good, secret)).toBe(false);
        expect(verifyHubSignature(raw, good, 'b'.repeat(32))).toBe(false);
        expect(verifyHubSignature(raw, null, secret)).toBe(false);
        expect(verifyHubSignature(raw, 'sha1=abc', secret)).toBe(false);
    });
});

describe('WhatsApp replies', () => {
    it('allows free text only within 24 hours of the contact message', () => {
        const now = Date.parse('2026-11-30T12:00:00Z');
        expect(isInsideCustomerWindow(new Date(now - 60_000).toISOString(), now)).toBe(true);
        expect(isInsideCustomerWindow(new Date(now - WHATSAPP_WINDOW_MS - 1).toISOString(), now)).toBe(false);
        expect(isInsideCustomerWindow(null, now)).toBe(false);
    });

    it('gives the assistant an alternating history that ends with the contact', () => {
        expect(agentConversation([
            { senderType: 'agent', content: 'Olá' },
            { senderType: 'contact', content: 'Oi' },
            { senderType: 'contact', content: 'Quanto custa?' },
            { senderType: 'note', content: 'interno' },
            { senderType: 'human', content: 'R$ 200' },
            { senderType: 'system', content: 'A equipe assumiu' },
            { senderType: 'contact', content: 'Obrigada' },
        ])).toEqual([
            { role: 'user', content: 'Oi\nQuanto custa?' },
            { role: 'assistant', content: 'R$ 200' },
            { role: 'user', content: 'Obrigada' },
        ]);
        expect(agentConversation([{ senderType: 'contact', content: 'Oi' }, { senderType: 'agent', content: 'Olá' }])).toBeNull();
    });

    it('strips the hand-over tag and reports it', () => {
        expect(splitAgentReply(`Vou chamar a equipe. ${AGENT_HANDOFF_TAG}`)).toEqual({ text: 'Vou chamar a equipe.', handoff: true });
        expect(splitAgentReply('Atendemos sim.')).toEqual({ text: 'Atendemos sim.', handoff: false });
    });
});

describe('WhatsApp boundaries', () => {
    const route = read('src/app/api/webhooks/whatsapp/route.ts');
    const service = read('src/services/WhatsAppService.ts');
    const channels = read('src/services/ChannelConnectionService.ts');
    const settings = read('src/app/(dashboard)/settings/channel-actions.ts');
    const sql = read('supabase/migrations/20261201000000_platform_channel_connections.sql');

    it('is public only by signature, with a body limit', () => {
        expect(isPublicRoute('/api/webhooks/whatsapp')).toBe(true);
        expect(isPublicRoute('/api/webhooks/other')).toBe(false);
        expect(route).toContain('verifyHubSignature(raw, signature, secrets.appSecret)');
        expect(route.indexOf('verifyHubSignature')).toBeLessThan(route.indexOf('WhatsAppService.receive'));
        expect(route).toContain('WHATSAPP_LIMITS.bodyBytes');
        expect(route).toContain("verifyTokenMatches('whatsapp', token)");
    });

    it('keeps the connection secrets server-only and encrypted', () => {
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.channel_connections FROM anon;');
        expect(sql).toContain('REVOKE ALL ON TABLE public.channel_connections FROM authenticated;');
        expect(sql).not.toMatch(/DROP|DELETE FROM|GRANT [A-Z ]+ TO (anon|authenticated)/);
        expect(channels).toContain('patch.app_secret_ciphertext = sealSecret(input.appSecret)');
        expect(channels).toContain('patch.access_token_ciphertext = sealSecret(input.accessToken)');
        expect(read('src/config/channels.ts')).not.toMatch(/appSecret:|accessToken:/);
        expect(settings).toMatch(/saveWhatsAppConnection[\s\S]*?requireAuditedAdminAction\('channels\.whatsapp\.manage'\)/);
        expect(settings).toMatch(/simulateWhatsAppMessage[\s\S]*?requireAuditedAdminAction\('channels\.whatsapp\.simulate'\)/);
    });

    it('scopes every conversation, message and lead statement by organization', () => {
        const statements = service.match(/\.from\('(omnichannel_conversations|omnichannel_messages|leads)'\)[^;]*;/g) || [];
        expect(statements.length).toBeGreaterThan(8);
        for (const statement of statements) {
            if (statement.includes('.insert(')) expect(statement).toContain('organization_id: organizationId');
            else expect(statement).toContain(".eq('organization_id', organizationId)");
        }
    });

    it('never sends a simulated conversation out, and honours the 24-hour window', () => {
        expect(service).toContain('if (conversation.is_simulated) return simulatedProvider.sendText');
        expect(service).toMatch(/sendTeamReply[\s\S]*?isInsideCustomerWindow\(conversation\.last_inbound_at\)[\s\S]*?deliver\(/);
        expect(service).toMatch(/agentReply[\s\S]*?handled_by === 'human'[\s\S]*?return 'skipped'/);
        expect(service).toMatch(/if \(!answer\.ok\)[\s\S]*?handToTeam/);
    });
});
