import { createHash, timingSafeEqual } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { openSecret } from '@/lib/secret-box';
import { ChannelConnectionService, type ChannelRow } from './ChannelConnectionService';
import {
    EVOLUTION_CHANNEL, EVOLUTION_TOKEN_HEADER, EVOLUTION_WEBHOOK_PATH, evolutionServerUrl, isTestNumberAllowed,
} from '@/config/evolution';
import { SESSION_NOTE_LIMITS } from '@/config/session-notes';

/** What the CRM needs to talk to the organization's Evolution server. */
export interface EvolutionLine {
    serverUrl: string; apiKey: string; instance: string;
    /** Test mode: only these numbers receive messages. Empty means everyone. */
    allowed?: readonly string[];
}

export class EvolutionError extends Error {
    constructor(public status: number) { super('EVOLUTION_ERROR'); }
}

/** A send blocked by the test mode (the number is not on the test list). */
export const EVOLUTION_TEST_MODE_BLOCKED = 451;

export type EvolutionState = 'open' | 'connecting' | 'close' | 'unknown';

async function call(line: Pick<EvolutionLine, 'serverUrl' | 'apiKey'>, path: string, init: { method?: string; body?: unknown } = {}): Promise<Record<string, unknown>> {
    const response = await fetch(`${line.serverUrl}${path}`, {
        method: init.method || (init.body ? 'POST' : 'GET'),
        headers: { apikey: line.apiKey, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(20_000),
        cache: 'no-store',
        redirect: 'error',
    });
    if (!response.ok) throw new EvolutionError(response.status);
    const data = await response.json().catch(() => ({}));
    return Array.isArray(data) ? { list: data } : (data as Record<string, unknown>);
}

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function describeEvolutionError(error: unknown): string {
    if (error instanceof EvolutionError) {
        if (error.status === EVOLUTION_TEST_MODE_BLOCKED) return 'Modo de teste ligado: o CRM só envia para os números de teste (Configurações → Canais).';
        if (error.status === 401 || error.status === 403) return 'A Evolution recusou a chave da API. Confira a chave e salve de novo.';
        if (error.status === 404) return 'A Evolution não encontrou a conexão. Clique em Conectar de novo.';
        if (error.status === 400) return 'A Evolution recusou o envio. Confira se o celular está conectado e o número existe no WhatsApp.';
        return `A Evolution respondeu com erro ${error.status}.`;
    }
    return 'Não foi possível falar com o servidor da Evolution. Confira se ele está no ar.';
}

/**
 * WhatsApp through Evolution API, beside the official Cloud API. While this
 * connection is on, the CRM sends and receives through it.
 */
export class EvolutionService {
    static async row(organizationId: string): Promise<(ChannelRow & { server_url: string | null; allowed_numbers: string[] }) | null> {
        const row = await ChannelConnectionService.row(organizationId, EVOLUTION_CHANNEL);
        if (!row) return null;
        const supabase = createAdminClient();
        const { data } = await supabase.from('channel_connections').select('server_url,allowed_numbers')
            .eq('organization_id', organizationId).eq('channel', EVOLUTION_CHANNEL).maybeSingle();
        const extra = data as { server_url: string | null; allowed_numbers: string[] | null } | null;
        return { ...row, server_url: extra?.server_url ?? null, allowed_numbers: extra?.allowed_numbers ?? [] };
    }

    /** The enabled Evolution connection, ready to use; null when there is none. */
    static async line(organizationId: string): Promise<EvolutionLine | null> {
        const row = await EvolutionService.row(organizationId).catch(() => null);
        if (!row?.enabled || !row.external_id) return null;
        const serverUrl = evolutionServerUrl(row.server_url);
        const { accessToken } = ChannelConnectionService.secrets(row);
        if (!serverUrl || !accessToken) return null;
        return { serverUrl, apiKey: accessToken, instance: row.external_id, allowed: row.allowed_numbers };
    }

    /** Webhook: the connection of an instance, when the secret header matches it. */
    static async forWebhook(instance: string, token: string | null): Promise<ChannelRow | null> {
        if (!token || token.length > 200) return null;
        const row = await ChannelConnectionService.byExternalId(EVOLUTION_CHANNEL, instance);
        if (!row?.verify_token_ciphertext) return null;
        let expected: string;
        try { expected = openSecret(row.verify_token_ciphertext); } catch { return null; }
        const a = createHash('sha256').update(token).digest();
        const b = createHash('sha256').update(expected).digest();
        return timingSafeEqual(a, b) ? row : null;
    }

    static async sendText(line: EvolutionLine, to: string, text: string): Promise<{ id: string }> {
        if (!isTestNumberAllowed(to, line.allowed ?? [])) throw new EvolutionError(EVOLUTION_TEST_MODE_BLOCKED);
        const data = await call(line, `/message/sendText/${encodeURIComponent(line.instance)}`, { body: { number: to, text } });
        const id = record(data.key).id;
        if (typeof id !== 'string' || !id) throw new EvolutionError(502);
        return { id: `evo:${id}` };
    }

    static async sendImage(line: EvolutionLine, to: string, imageDataUrl: string, caption: string): Promise<{ id: string }> {
        if (!isTestNumberAllowed(to, line.allowed ?? [])) throw new EvolutionError(EVOLUTION_TEST_MODE_BLOCKED);
        const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(imageDataUrl);
        if (!match || match[1].length > 160_000 || caption.length > 1024) throw new EvolutionError(400);
        const bytes = Buffer.from(match[1], 'base64');
        if (!bytes.length || bytes.length > 120_000) throw new EvolutionError(400);
        const data = await call(line, `/message/sendMedia/${encodeURIComponent(line.instance)}`, {
            body: { number: to, mediatype: 'image', mimetype: 'image/png', caption, media: match[1], fileName: 'pix-qr.png' },
        });
        const id = record(data.key).id;
        if (typeof id !== 'string' || !id) throw new EvolutionError(502);
        return { id: `evo:${id}` };
    }

    static async state(line: EvolutionLine): Promise<EvolutionState> {
        const data = await call(line, `/instance/connectionState/${encodeURIComponent(line.instance)}`);
        const state = record(data.instance).state ?? data.state;
        return state === 'open' || state === 'connecting' || state === 'close' ? state : 'unknown';
    }

    /** The connected number and profile name, shown on the settings screen. */
    static async profile(line: EvolutionLine): Promise<string | null> {
        const data = await call(line, `/instance/fetchInstances?instanceName=${encodeURIComponent(line.instance)}`).catch(() => null);
        const list = Array.isArray(data?.list) ? data.list : [];
        const item = record(list[0]);
        const inner = Object.keys(record(item.instance)).length ? record(item.instance) : item;
        const jid = typeof inner.ownerJid === 'string' ? inner.ownerJid : typeof inner.owner === 'string' ? inner.owner : '';
        const number = /^(\d{6,20})@/.exec(jid)?.[1];
        const name = typeof inner.profileName === 'string' ? inner.profileName.slice(0, 80) : '';
        return [name, number ? `+${number}` : ''].filter(Boolean).join(' · ') || null;
    }

    /**
     * Creates the instance when the server does not have it, points its
     * webhook at the CRM with the connection's secret, and returns the QR code
     * to read with the phone (null when the phone is already connected).
     */
    static async connect(line: EvolutionLine, appOrigin: string, secret: string): Promise<{ qr: string | null; state: EvolutionState }> {
        let state: EvolutionState = 'unknown';
        try { state = await EvolutionService.state(line); } catch (error) {
            if (!(error instanceof EvolutionError) || error.status !== 404) throw error;
            await call(line, '/instance/create', { body: { instanceName: line.instance, integration: 'WHATSAPP-BAILEYS', qrcode: true } });
            state = 'connecting';
        }
        const webhook = {
            enabled: true, url: `${appOrigin}${EVOLUTION_WEBHOOK_PATH}`, byEvents: false, base64: false,
            headers: { [EVOLUTION_TOKEN_HEADER]: secret }, events: ['MESSAGES_UPSERT'],
        };
        const path = `/webhook/set/${encodeURIComponent(line.instance)}`;
        // Evolution 2.1+ takes { webhook: {...} }; 2.0 took the fields at the top level.
        await call(line, path, { body: { webhook } }).catch(() => call(line, path, { body: { ...webhook, webhookByEvents: false, webhookBase64: false } }));
        if (state === 'open') return { qr: null, state };
        const data = await call(line, `/instance/connect/${encodeURIComponent(line.instance)}`);
        const base64 = typeof data.base64 === 'string' ? data.base64 : typeof record(data.qrcode).base64 === 'string' ? record(data.qrcode).base64 as string : null;
        return { qr: base64 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(base64) ? base64 : null, state };
    }

    /** The audio of a received message, through the instance; null when it cannot be fetched or is too large. */
    static async downloadMedia(organizationId: string, messageId: string, maxBytes = SESSION_NOTE_LIMITS.audioBytes): Promise<{ bytes: Uint8Array; mimeType: string | null } | null> {
        const line = await EvolutionService.line(organizationId);
        if (!line) return null;
        const data = await call(line, `/chat/getBase64FromMediaMessage/${encodeURIComponent(line.instance)}`, {
            body: { message: { key: { id: messageId } }, convertToMp4: false },
        }).catch(() => null);
        const base64 = typeof data?.base64 === 'string' ? data.base64 : null;
        if (!base64 || base64.length > Math.ceil(maxBytes * 4 / 3) + 4) return null;
        const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
        if (!bytes.byteLength || bytes.byteLength > maxBytes) return null;
        const mime = typeof data?.mimetype === 'string' ? data.mimetype.slice(0, 100) : null;
        return { bytes, mimeType: mime };
    }
}
