/**
 * WhatsApp through Evolution API (self-hosted WhatsApp Web gateway), used
 * while Meta has not approved the official Cloud API. Pure helpers: the
 * webhook payload becomes the same WhatsAppInbound the Cloud API produces,
 * so the rest of the CRM (leads, assistant, audio notes) does not change.
 * Nothing here touches the network.
 */
import { WHATSAPP_LIMITS, type WhatsAppInbound, type WhatsAppReceiptAttachment, type WhatsAppReferral } from './whatsapp';

export const EVOLUTION_CHANNEL = 'whatsapp_evolution' as const;
export const EVOLUTION_WEBHOOK_PATH = '/api/webhooks/evolution';
/** Header the CRM asks Evolution to send with each webhook; its value is the connection's secret. */
export const EVOLUTION_TOKEN_HEADER = 'x-crm-token';
export const EVOLUTION_DEFAULT_INSTANCE = 'clinica';
export const EVOLUTION_TEST_NUMBERS_MAX = 10;

/**
 * Test mode numbers typed by the team (one per line or comma separated).
 * Returns the digits of each number, or null when one is not a phone number.
 */
export function parseTestNumbers(input: unknown): string[] | null {
    if (typeof input !== 'string') return [];
    const parts = input.split(/[\n,;]+/).map((part) => part.trim()).filter(Boolean);
    const numbers: string[] = [];
    for (const part of parts) {
        if (!/^[+\d\s().-]+$/.test(part)) return null;
        const digits = part.replace(/\D/g, '');
        if (digits.length < 10 || digits.length > 15) return null;
        if (!numbers.includes(digits)) numbers.push(digits);
    }
    return numbers.length > EVOLUTION_TEST_NUMBERS_MAX ? null : numbers;
}

/**
 * Whether a WhatsApp number may be used in test mode. An empty list lets every
 * number through. The last 8 digits are compared, because WhatsApp may report
 * a Brazilian mobile without the extra 9.
 */
export function isTestNumberAllowed(waId: string, allowed: readonly string[]): boolean {
    if (!allowed.length) return true;
    const digits = waId.replace(/\D/g, '');
    if (digits.length < 8) return false;
    return allowed.some((number) => number.slice(-8) === digits.slice(-8) && number.slice(0, 2) === digits.slice(0, 2));
}

/** Instance names Evolution accepts and the CRM stores as the connection id. */
export const isEvolutionInstance = (value: string) => /^[A-Za-z0-9_-]{2,40}$/.test(value);

/** The server address: https only, no path, query or credentials. Returns the cleaned origin or null. */
export function evolutionServerUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    let url: URL;
    try { url = new URL(value.trim()); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return null;
    return url.origin.length <= 200 ? url.origin : null;
}

export interface EvolutionDelivery { instance: string; inbound: WhatsAppInbound[] }

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const clean = (value: unknown, max: number): string | null => {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\u0000/g, '').trim().slice(0, max);
    return text || null;
};

/**
 * The person's number from a WhatsApp id: "5551999999999@s.whatsapp.net".
 * Newer WhatsApp ids ("…@lid") hide the number; Evolution then sends it in
 * remoteJidAlt / senderPn. Groups, broadcasts and channels are not contacts.
 */
export function evolutionWaId(key: Record<string, unknown>): string | null {
    for (const candidate of [key.remoteJid, key.remoteJidAlt, key.senderPn]) {
        if (typeof candidate !== 'string') continue;
        const match = /^(\d{6,20})(?::\d+)?@s\.whatsapp\.net$/.exec(candidate);
        if (match) return match[1];
    }
    return null;
}

const MEDIA: Record<string, string> = {
    imageMessage: '[Imagem]', audioMessage: '[Áudio]', videoMessage: '[Vídeo]', documentMessage: '[Documento]',
    documentWithCaptionMessage: '[Documento]', stickerMessage: '[Figurinha]', locationMessage: '[Localização]',
    contactMessage: '[Contato compartilhado]', contactsArrayMessage: '[Contato compartilhado]',
};

function evolutionText(message: Record<string, unknown>): string {
    const plain = clean(message.conversation, WHATSAPP_LIMITS.text) || clean(record(message.extendedTextMessage).text, WHATSAPP_LIMITS.text);
    if (plain) return plain;
    const button = clean(record(message.buttonsResponseMessage).selectedDisplayText, 500)
        || clean(record(message.templateButtonReplyMessage).selectedDisplayText, 500)
        || clean(record(record(message.listResponseMessage).singleSelectReply).selectedRowId, 500)
        || clean(record(message.listResponseMessage).title, 500);
    if (button) return button;
    for (const [type, label] of Object.entries(MEDIA)) {
        if (!message[type]) continue;
        const inner = type === 'documentWithCaptionMessage' ? record(record(record(message[type]).message).documentMessage) : record(message[type]);
        const caption = clean(inner.caption, 1000);
        return caption ? `${label} ${caption}` : label;
    }
    return '[Mensagem não suportada]';
}

function evolutionReceiptAttachment(message: Record<string, unknown>, messageId: string): WhatsAppReceiptAttachment | null {
    let kind: 'imageMessage' | 'documentMessage' | null = null;
    let inner: Record<string, unknown> = {};
    if (message.imageMessage) { kind = 'imageMessage'; inner = record(message.imageMessage); }
    else if (message.documentMessage) { kind = 'documentMessage'; inner = record(message.documentMessage); }
    else if (message.documentWithCaptionMessage) {
        kind = 'documentMessage';
        inner = record(record(record(message.documentWithCaptionMessage).message).documentMessage);
    }
    if (!kind) return null;
    const rawMime = clean(inner.mimetype, 100)?.split(';', 1)[0].trim().toLowerCase();
    if (rawMime !== 'image/jpeg' && rawMime !== 'image/png' && rawMime !== 'image/webp' && rawMime !== 'application/pdf') return null;
    return { id: messageId, mimeType: rawMime };
}

/** Click-to-WhatsApp ad: WhatsApp Web shows it as the message's externalAdReply. */
function evolutionReferral(message: Record<string, unknown>, data: Record<string, unknown>): WhatsAppReferral | null {
    const context = record(data.contextInfo);
    const inner = Object.values(message).map((value) => record(record(value).contextInfo)).find((item) => Object.keys(item).length) || {};
    const ad = record(context.externalAdReply ?? inner.externalAdReply);
    if (!Object.keys(ad).length) return null;
    const sourceType = clean(ad.sourceType, 20);
    return {
        sourceUrl: clean(ad.sourceUrl, 500),
        sourceId: clean(ad.sourceId, 64),
        sourceType: sourceType ? sourceType.toLowerCase() : 'ad',
        headline: clean(ad.title, 200),
        body: clean(ad.body, 500),
        ctwaClid: clean(ad.ctwaClid, 200),
    };
}

/**
 * New messages of an Evolution webhook ("messages.upsert"). The business's
 * own messages (fromMe), groups and anything without a contact number are
 * left out. Other events return no messages.
 */
export function parseEvolutionWebhook(payload: unknown): EvolutionDelivery | null {
    const body = record(payload);
    const instance = clean(body.instance, 40);
    if (!instance) return null;
    const event = typeof body.event === 'string' ? body.event.toLowerCase().replace(/_/g, '.') : '';
    if (event !== 'messages.upsert') return { instance, inbound: [] };
    const items = Array.isArray(body.data) ? body.data : [body.data];
    const inbound: WhatsAppInbound[] = [];
    for (const item of items.slice(0, WHATSAPP_LIMITS.messages)) {
        const data = record(item);
        const key = record(data.key);
        if (key.fromMe === true) continue;
        const waId = evolutionWaId(key);
        const messageId = typeof key.id === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(key.id) ? key.id : null;
        if (!waId || !messageId) continue;
        const message = record(data.message);
        const seconds = Number(data.messageTimestamp);
        const audio = record(message.audioMessage);
        const mime = clean(audio.mimetype, 100);
        const receiptAttachment = evolutionReceiptAttachment(message, messageId);
        inbound.push({
            waId,
            name: clean(data.pushName, 120),
            messageId,
            timestamp: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : new Date().toISOString(),
            text: evolutionText(message),
            referral: evolutionReferral(message, data),
            media: message.audioMessage
                ? { kind: 'audio', id: messageId, mimeType: mime && /^audio\/[\w.+-]+(;\s*codecs=[\w.+-]+)?$/i.test(mime) ? mime : null }
                : null,
            ...(receiptAttachment ? { receiptAttachment } : {}),
        });
    }
    return { instance, inbound };
}

/** Settings → Canais: the Evolution connection as the screen sees it (never the API key). */
export interface EvolutionView {
    serverUrl: string | null;
    instance: string | null;
    hasApiKey: boolean;
    displayName: string | null;
    enabled: boolean;
    encryptionReady: boolean;
    lastEventAt: string | null;
    lastTest: { at: string; ok: boolean; message: string } | null;
    /** Test mode: only these numbers are received and sent to. Empty means everyone. */
    testNumbers: string[];
}
