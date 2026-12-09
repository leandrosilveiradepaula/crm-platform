import { describe, expect, it } from 'vitest';
import { evolutionServerUrl, evolutionWaId, parseEvolutionWebhook } from '../src/config/evolution';
import { isPublicRoute } from '../src/lib/public-routes';

const upsert = (data: unknown) => ({ event: 'messages.upsert', instance: 'clinica', data });

describe('Evolution webhook payload', () => {
    it('reads a text message as the same inbound the Cloud API produces', () => {
        const delivery = parseEvolutionWebhook(upsert({
            key: { remoteJid: '5551989299595@s.whatsapp.net', fromMe: false, id: '3EB0ABC' },
            pushName: 'Ana Souza', message: { conversation: 'Oi, vim pelo Instagram' }, messageTimestamp: 1796746358,
        }));
        expect(delivery?.instance).toBe('clinica');
        expect(delivery?.inbound).toEqual([{
            waId: '5551989299595', name: 'Ana Souza', messageId: '3EB0ABC', timestamp: new Date(1796746358 * 1000).toISOString(),
            text: 'Oi, vim pelo Instagram', referral: null, media: null,
        }]);
    });

    it('keeps audio for transcription, the ad of click-to-WhatsApp and captions', () => {
        const delivery = parseEvolutionWebhook(upsert([
            { key: { remoteJid: '5511988887777@s.whatsapp.net', id: 'A1' }, message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true } } },
            {
                key: { remoteJid: '5511988887777@s.whatsapp.net', id: 'A2' },
                message: { extendedTextMessage: { text: 'Quero saber mais', contextInfo: { externalAdReply: { title: 'Terapia', sourceUrl: 'https://instagram.com/p/x', sourceId: '120', sourceType: 'ad' } } } },
            },
            { key: { remoteJid: '5511988887777@s.whatsapp.net', id: 'A3' }, message: { imageMessage: { caption: 'meu convênio' } } },
        ]));
        expect(delivery?.inbound[0]).toMatchObject({ text: '[Áudio]', media: { kind: 'audio', id: 'A1', mimeType: 'audio/ogg; codecs=opus' } });
        expect(delivery?.inbound[1].referral).toMatchObject({ headline: 'Terapia', sourceId: '120', sourceType: 'ad' });
        expect(delivery?.inbound[2].text).toBe('[Imagem] meu convênio');
    });

    it('leaves out own messages, groups and other events', () => {
        expect(parseEvolutionWebhook(upsert({ key: { remoteJid: '5511988887777@s.whatsapp.net', fromMe: true, id: 'B1' }, message: { conversation: 'x' } }))?.inbound).toEqual([]);
        expect(parseEvolutionWebhook(upsert({ key: { remoteJid: '120363@g.us', id: 'B2' }, message: { conversation: 'x' } }))?.inbound).toEqual([]);
        expect(parseEvolutionWebhook({ event: 'connection.update', instance: 'clinica', data: {} })?.inbound).toEqual([]);
        expect(parseEvolutionWebhook({ event: 'messages.upsert' })).toBeNull();
        expect(parseEvolutionWebhook(null)).toBeNull();
    });

    it('finds the number behind a hidden WhatsApp id', () => {
        expect(evolutionWaId({ remoteJid: '98765@lid', remoteJidAlt: '5511988887777@s.whatsapp.net' })).toBe('5511988887777');
        expect(evolutionWaId({ remoteJid: '98765@lid', senderPn: '5511988887777@s.whatsapp.net' })).toBe('5511988887777');
        expect(evolutionWaId({ remoteJid: '98765@lid' })).toBeNull();
    });
});

describe('Evolution connection', () => {
    it('accepts only an https server address without path', () => {
        expect(evolutionServerUrl('https://evo-1-2-3-4.sslip.io/')).toBe('https://evo-1-2-3-4.sslip.io');
        expect(evolutionServerUrl('http://evo.example.com')).toBeNull();
        expect(evolutionServerUrl('https://user:pw@evo.example.com')).toBeNull();
        expect(evolutionServerUrl('https://evo.example.com/manager')).toBeNull();
        expect(evolutionServerUrl('nada')).toBeNull();
    });

    it('opens the webhook to Evolution deliveries', () => {
        expect(isPublicRoute('/api/webhooks/evolution')).toBe(true);
    });
});

describe('Evolution test mode', () => {
    it('reads the typed numbers and refuses invalid ones', async () => {
        const { parseTestNumbers } = await import('../src/config/evolution');
        expect(parseTestNumbers('55 51 99999-9999\n+55 (51) 98888-8888, 5551999999999')).toEqual(['5551999999999', '5551988888888']);
        expect(parseTestNumbers('')).toEqual([]);
        expect(parseTestNumbers(undefined)).toEqual([]);
        expect(parseTestNumbers('abc')).toBeNull();
        expect(parseTestNumbers('123')).toBeNull();
        expect(parseTestNumbers(Array.from({ length: 11 }, (_, i) => `55519999900${String(i).padStart(2, '0')}`).join('\n'))).toBeNull();
    });

    it('lets only the test numbers through, with or without the extra 9', async () => {
        const { isTestNumberAllowed } = await import('../src/config/evolution');
        const list = ['5551999991234'];
        expect(isTestNumberAllowed('555199991234', list)).toBe(true);
        expect(isTestNumberAllowed('5551999991234', list)).toBe(true);
        expect(isTestNumberAllowed('5551988887777', list)).toBe(false);
        expect(isTestNumberAllowed('4951999991234', list)).toBe(false);
        expect(isTestNumberAllowed('5551988887777', [])).toBe(true);
    });

    it('filters the webhook and blocks sends off the list', async () => {
        const fs = await import('node:fs');
        const route = fs.readFileSync('src/app/api/webhooks/evolution/route.ts', 'utf8');
        expect(route).toMatch(/isTestNumberAllowed\(message\.waId, allowed\)/);
        const service = fs.readFileSync('src/services/EvolutionService.ts', 'utf8');
        expect(service).toMatch(/if \(!isTestNumberAllowed\(to, line\.allowed \?\? \[\]\)\) throw new EvolutionError\(EVOLUTION_TEST_MODE_BLOCKED\)/);
        const migration = fs.readFileSync('supabase/migrations/20261222000000_platform_whatsapp_evolution.sql', 'utf8');
        expect(migration).toMatch(/allowed_numbers text\[\] NOT NULL DEFAULT/);
    });
});
