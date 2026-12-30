import { afterEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('@/services/WaitlistOfferService', () => ({ WaitlistOfferService: { handleReply: async () => false } }));

import { cloudApiProvider } from '../src/services/WhatsAppService';
import { parseWhatsAppWebhook } from '../src/config/whatsapp';
import { OFFER_BUTTON_TITLE, offerReplyId } from '../src/config/waitlist';

afterEach(() => vi.unstubAllGlobals());

describe('WhatsApp side of the offer', () => {
    it('reads the id of a tapped reply button and of a template quick reply', () => {
        const delivery = (message: Row) => parseWhatsAppWebhook({
            object: 'whatsapp_business_account',
            entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1555000000' }, messages: [{ id: 'm1', from: '5551999990000', timestamp: '1800000000', ...message }] } }] }],
        })[0].inbound[0];
        expect(delivery({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: offerReplyId(ID(5)), title: OFFER_BUTTON_TITLE } } }))
            .toMatchObject({ text: OFFER_BUTTON_TITLE, replyId: offerReplyId(ID(5)) });
        expect(delivery({ type: 'button', button: { text: OFFER_BUTTON_TITLE, payload: offerReplyId(ID(5)) } })).toMatchObject({ replyId: offerReplyId(ID(5)) });
        expect(delivery({ type: 'text', text: { body: 'Olá' } }).replyId).toBeUndefined();
    });

    it('sends a reply button inside the window and a template button outside it, and nothing extra otherwise', async () => {
        const bodies: Array<Record<string, unknown>> = [];
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
            bodies.push(JSON.parse(init.body));
            return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
        }));
        await cloudApiProvider.sendText('1555000000', 'token', '5551999990000', 'Oi', { id: 'wl:1', title: OFFER_BUTTON_TITLE });
        await cloudApiProvider.sendText('1555000000', 'token', '5551999990000', 'Oi');
        await cloudApiProvider.sendTemplate('1555000000', 'token', '5551999990000', { name: 'vaga_aberta', language: 'pt_BR', values: ['quinta', '14:00'], buttonPayload: 'wl:1' });
        await cloudApiProvider.sendTemplate('1555000000', 'token', '5551999990000', { name: 'lembrete', language: 'pt_BR', values: ['a'] });
        expect(bodies[0]).toMatchObject({ type: 'interactive', interactive: { type: 'button', body: { text: 'Oi' }, action: { buttons: [{ type: 'reply', reply: { id: 'wl:1', title: OFFER_BUTTON_TITLE } }] } } });
        expect(bodies[1]).toMatchObject({ type: 'text' });
        expect(bodies[2]).toMatchObject({ template: { components: [
            { type: 'body', parameters: [{ text: 'quinta' }, { text: '14:00' }] },
            { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'wl:1' }] },
        ] } });
        expect((bodies[3] as { template: { components: unknown[] } }).template.components).toHaveLength(1);
    });
});
