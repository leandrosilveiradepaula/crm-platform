/**
 * Chat do site: a small chat window the clinic puts on its own website.
 * Visitors write without an account; the conversation lands in Conversas
 * (channel "webchat"), the virtual assistant answers first and the team can
 * take over. The public key only names the organization's chat; each
 * visitor proves their own conversation with a random token kept in their
 * browser, stored only as a hash.
 */

export const WEBCHAT_SETTINGS_KEY = 'webchat';

export const WEBCHAT_LIMITS = {
    text: 1000,
    name: 80,
    phone: 30,
    title: 60,
    greeting: 300,
    /** Contact messages a visitor may send per minute. */
    perMinute: 5,
    /** New site conversations per organization per hour (spam guard). */
    newPerHour: 40,
    /** Assistant answers per site conversation per hour; past it the team takes over (AI cost guard). */
    agentPerConversationHour: 20,
    /** Assistant answers of the whole organization per hour before site chats stop calling the AI. */
    agentPerOrganizationHour: 300,
    /** Messages returned per poll. */
    page: 100,
} as const;

export interface WebChatSettings {
    enabled: boolean;
    /** Public id of the chat in the embed code: 24 hex characters. */
    key: string | null;
    title: string;
    greeting: string;
    /** Ask for a phone number before the first message, to find the person later on WhatsApp. */
    askPhone: boolean;
}

export const DEFAULT_WEBCHAT_SETTINGS: WebChatSettings = Object.freeze({
    enabled: false,
    key: null,
    title: 'Fale com a clínica',
    greeting: 'Olá! Como podemos ajudar? Respondemos por aqui mesmo.',
    askPhone: true,
});

export const WEBCHAT_KEY = /^[a-f0-9]{24}$/;
/** A visitor token: 32 to 128 URL-safe characters made by the visitor's browser. */
export const WEBCHAT_TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function sanitizeWebChatSettings(input: unknown): WebChatSettings {
    const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const key = typeof raw.key === 'string' && WEBCHAT_KEY.test(raw.key) ? raw.key : null;
    return {
        enabled: raw.enabled === true && Boolean(key),
        key,
        title: line(raw.title, WEBCHAT_LIMITS.title) || DEFAULT_WEBCHAT_SETTINGS.title,
        greeting: line(raw.greeting, WEBCHAT_LIMITS.greeting) || DEFAULT_WEBCHAT_SETTINGS.greeting,
        askPhone: raw.askPhone !== false,
    };
}

/** A visitor's message: trimmed, without control characters except line breaks, at most 1000 characters. */
export function cleanWebChatText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\r\n/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return text && text.length <= WEBCHAT_LIMITS.text ? text : null;
}

export function cleanWebChatName(value: unknown): string | null {
    return line(value, WEBCHAT_LIMITS.name) || null;
}

/** Digits of a phone the visitor typed (8 to 15 digits), or null. */
export function cleanWebChatPhone(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const digits = value.replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** What the visitor's page shows: their own messages and the answers, never notes or system lines. */
export interface WebChatMessage {
    id: string;
    from: 'visitor' | 'assistant' | 'team';
    text: string;
    at: string;
}

export function webChatMessageFrom(row: { id: string; sender_type: string; content: string | null; created_at: string }): WebChatMessage | null {
    const from = row.sender_type === 'contact' ? 'visitor' : row.sender_type === 'agent' ? 'assistant' : row.sender_type === 'human' ? 'team' : null;
    if (!from || !row.content) return null;
    return { id: row.id, from, text: row.content, at: row.created_at };
}

/** The embed code the clinic pastes on its site, before </body>. */
export function webChatEmbedCode(origin: string, key: string): string {
    return `<script src="${origin}/webchat.js" data-chat="${key}" async></script>`;
}
