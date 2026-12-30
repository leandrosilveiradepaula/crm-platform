/**
 * WhatsApp Business Platform (Cloud API): pure helpers for the webhook
 * payload, the lead origin of click-to-WhatsApp ads and the 24-hour customer
 * service window. The server verifies signatures and talks to Meta; nothing
 * here touches the network.
 */

/** Graph API version used for WhatsApp; review when Meta retires it. */
export const WHATSAPP_GRAPH_VERSION = 'v25.0';
/** Shown on the connection when Meta delivered a message signed with another app secret. */
export const WHATSAPP_SIGNATURE_MISMATCH = 'A Meta enviou uma mensagem, mas a Chave secreta do app salva aqui não confere. Copie de novo em Configurações do app → Básico e salve.';
export const WHATSAPP_WEBHOOK_PATH = '/api/webhooks/whatsapp';
export const WHATSAPP_LIMITS = { bodyBytes: 512 * 1024, messages: 50, text: 4096, history: 30 } as const;
/** Free-form replies are allowed for 24 hours after the contact's last message. */
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The assistant ends a reply with this tag to hand the conversation to the team. */
export const AGENT_HANDOFF_TAG = '[[PASSAR_PARA_EQUIPE]]';

/** Click-to-WhatsApp ad data sent with the first message (Meta's `referral`). */
export interface WhatsAppReferral {
    sourceUrl: string | null;
    sourceId: string | null;
    sourceType: string | null;
    headline: string | null;
    body: string | null;
    ctwaClid: string | null;
}

/** Business-scoped user ID: country code, a period and letters or digits, e.g. "US.13491208655302741918". */
const WHATSAPP_USER_ID = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/;
export const isWhatsAppUserId = (value: string): boolean => WHATSAPP_USER_ID.test(value);

export interface WhatsAppInbound {
    /** Phone number in digits; empty when the person uses a username and WhatsApp did not share it. */
    waId: string;
    /** Identifies the person to this business even without the phone number. */
    userId?: string | null;
    name: string | null;
    messageId: string;
    timestamp: string;
    text: string;
    referral: WhatsAppReferral | null;
    /** Audio (voice note or file): its media id, downloaded only when the CRM uses it. */
    media?: WhatsAppInboundMedia | null;
    /** Patient-submitted image/PDF, retained only after a Pix receipt is identified. */
    receiptAttachment?: WhatsAppReceiptAttachment;
    /** Id of the button the person tapped (the payload we set when sending it). */
    replyId?: string | null;
}

export interface WhatsAppInboundMedia { kind: 'audio'; id: string; mimeType: string | null }
export interface WhatsAppReceiptAttachment { id: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' }

export interface WhatsAppStatus {
    messageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; error?: string | null;
    /** How Meta priced the message, when it says so. */
    pricing?: WhatsAppPricing; at?: string;
}
export interface WhatsAppPricing { category: string; type: string; subtype: string | null }

export interface WhatsAppDelivery { phoneNumberId: string; inbound: WhatsAppInbound[]; statuses: WhatsAppStatus[] }

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const clean = (value: unknown, max: number): string | null => {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\u0000/g, '').trim().slice(0, max);
    return text || null;
};
const digits = (value: unknown, max = 20): string | null =>
    typeof value === 'string' && new RegExp(`^\\d{6,${max}}$`).test(value) ? value : null;

const userIdOf = (value: unknown): string | null => typeof value === 'string' && isWhatsAppUserId(value) ? value : null;

/** The person's own number, sent through the "share contact info" button. A forwarded contact card is not it. */
function sharedPhoneOf(message: Record<string, unknown>): string | null {
    if (message.type !== 'contacts' || !Array.isArray(message.contacts)) return null;
    for (const item of message.contacts) {
        const contact = record(item);
        if (contact.origin !== 'contact_request' || !Array.isArray(contact.phones)) continue;
        const phone = record(contact.phones[0]);
        const value = digits(phone.wa_id) ?? digits(typeof phone.phone === 'string' ? phone.phone.replace(/\D/g, '') : null);
        if (value) return value;
    }
    return null;
}

function pricingOf(value: unknown): WhatsAppPricing | null {
    const raw = record(value);
    const label = (item: unknown) => typeof item === 'string' && /^[a-z_-]{1,40}$/.test(item) ? item : null;
    const category = label(raw.category);
    const type = label(raw.type) ?? (raw.billable === true ? 'regular' : raw.billable === false ? 'free' : null);
    return category && type ? { category, type, subtype: label(raw.subtype) } : null;
}

const timeOf = (value: unknown): string => {
    const seconds = Number(value);
    return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : new Date().toISOString();
};

const MEDIA_LABELS: Record<string, string> = {
    image: '[Imagem]', audio: '[Áudio]', video: '[Vídeo]', document: '[Documento]', sticker: '[Figurinha]',
    location: '[Localização]', contacts: '[Contato compartilhado]',
};

/** What the team reads for one incoming message; media is named until attachments exist. */
function messageText(message: Record<string, unknown>): string {
    const type = typeof message.type === 'string' ? message.type : '';
    if (type === 'text') return clean(record(message.text).body, WHATSAPP_LIMITS.text) || '';
    if (type === 'button') return clean(record(message.button).text, 500) || '[Botão]';
    if (type === 'interactive') {
        const interactive = record(message.interactive);
        return clean(record(interactive.button_reply).title, 500) || clean(record(interactive.list_reply).title, 500) || '[Resposta]';
    }
    if (MEDIA_LABELS[type]) {
        const caption = clean(record(message[type]).caption, 1000);
        return caption ? `${MEDIA_LABELS[type]} ${caption}` : MEDIA_LABELS[type];
    }
    return '[Mensagem não suportada]';
}

/** The id behind a tapped button: a reply button carries it as `id`, a template quick-reply as `payload`. */
function replyIdOf(message: Record<string, unknown>): string | null {
    if (message.type === 'button') return clean(record(message.button).payload, 200);
    if (message.type === 'interactive') return clean(record(record(message.interactive).button_reply).id, 200);
    return null;
}

/** Audio messages carry a media id; the file is fetched from Meta with the number's token. */
function mediaOf(message: Record<string, unknown>): WhatsAppInboundMedia | null {
    if (message.type !== 'audio') return null;
    const audio = record(message.audio);
    const id = typeof audio.id === 'string' && /^[A-Za-z0-9_.-]{1,200}$/.test(audio.id) ? audio.id : null;
    if (!id) return null;
    const mime = clean(audio.mime_type, 100);
    return { kind: 'audio', id, mimeType: mime && /^audio\/[\w.+-]+(;\s*codecs=[\w.+-]+)?$/i.test(mime) ? mime : null };
}

const RECEIPT_MIME_TYPES = new Set<WhatsAppReceiptAttachment['mimeType']>([
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf',
]);

/** Only retain a provider media handle for supported, bounded receipt types. */
function receiptAttachmentOf(message: Record<string, unknown>): WhatsAppReceiptAttachment | null {
    if (message.type !== 'image' && message.type !== 'document') return null;
    const attachment = record(message[message.type]);
    const id = typeof attachment.id === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(attachment.id) ? attachment.id : null;
    const mime = typeof attachment.mime_type === 'string' ? attachment.mime_type.split(';', 1)[0].trim().toLowerCase() : '';
    if (!id || !RECEIPT_MIME_TYPES.has(mime as WhatsAppReceiptAttachment['mimeType'])) return null;
    return { id, mimeType: mime as WhatsAppReceiptAttachment['mimeType'] };
}

function referralOf(value: unknown): WhatsAppReferral | null {
    const raw = record(value);
    if (!Object.keys(raw).length) return null;
    return {
        sourceUrl: clean(raw.source_url, 500),
        sourceId: clean(raw.source_id, 64),
        sourceType: clean(raw.source_type, 20),
        headline: clean(raw.headline, 200),
        body: clean(raw.body, 500),
        ctwaClid: clean(raw.ctwa_clid, 200),
    };
}

/** Meta's reason for a failed delivery, e.g. "131030 Recipient phone number not in allowed list". */
function statusError(errors: unknown): string | null {
    const first = Array.isArray(errors) ? record(errors[0]) : null;
    if (!first) return null;
    const code = typeof first.code === 'number' || typeof first.code === 'string' ? String(first.code).slice(0, 12) : '';
    const title = clean(first.title, 160) || clean(first.message, 160) || '';
    return [code, title].filter(Boolean).join(' ') || null;
}

/** Messages and delivery statuses of one webhook delivery, grouped by business number. */
export function parseWhatsAppWebhook(payload: unknown): WhatsAppDelivery[] {
    const body = record(payload);
    if (body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return [];
    const deliveries = new Map<string, WhatsAppDelivery>();
    let count = 0;
    for (const entry of body.entry) {
        const changes = record(entry).changes;
        if (!Array.isArray(changes)) continue;
        for (const change of changes) {
            const row = record(change);
            if (row.field !== 'messages') continue;
            const value = record(row.value);
            const phoneNumberId = digits(record(value.metadata).phone_number_id, 32);
            if (!phoneNumberId) continue;
            const delivery = deliveries.get(phoneNumberId) || { phoneNumberId, inbound: [], statuses: [] };
            deliveries.set(phoneNumberId, delivery);
            // Contacts come keyed by phone, by user ID, or both.
            const contacts = new Map<string, { name: string | null; waId: string | null; userId: string | null }>();
            for (const item of Array.isArray(value.contacts) ? value.contacts : []) {
                const profile = record(record(item).profile);
                const username = clean(profile.username, 40);
                const contact = {
                    name: clean(profile.name, 120) ?? (username ? `@${username.replace(/^@/, '')}` : null),
                    waId: digits(record(item).wa_id), userId: userIdOf(record(item).user_id),
                };
                if (contact.waId) contacts.set(contact.waId, contact);
                if (contact.userId) contacts.set(contact.userId, contact);
            }
            for (const item of Array.isArray(value.messages) ? value.messages : []) {
                const message = record(item);
                const from = digits(message.from);
                const fromUser = userIdOf(message.from_user_id);
                const contact = contacts.get(from ?? '') ?? contacts.get(fromUser ?? '');
                const shared = sharedPhoneOf(message);
                const waId = from ?? contact?.waId ?? shared ?? '';
                const userId = fromUser ?? contact?.userId ?? null;
                const messageId = clean(message.id, 200);
                if ((!waId && !userId) || !messageId || count >= WHATSAPP_LIMITS.messages) continue;
                count++;
                const receiptAttachment = receiptAttachmentOf(message);
                delivery.inbound.push({
                    waId, ...(userId ? { userId } : {}), name: contact?.name ?? null, messageId,
                    timestamp: timeOf(message.timestamp),
                    text: shared ? '[Telefone compartilhado]' : messageText(message),
                    referral: referralOf(message.referral),
                    media: mediaOf(message),
                    ...(receiptAttachment ? { receiptAttachment } : {}),
                    ...(replyIdOf(message) ? { replyId: replyIdOf(message) } : {}),
                });
            }
            for (const item of Array.isArray(value.statuses) ? value.statuses : []) {
                const status = record(item);
                const messageId = clean(status.id, 200);
                const state = status.status;
                if (messageId && (state === 'sent' || state === 'delivered' || state === 'read' || state === 'failed')) {
                    const pricing = pricingOf(status.pricing);
                    delivery.statuses.push({
                        messageId, status: state, ...(state === 'failed' ? { error: statusError(status.errors) } : {}),
                        ...(pricing ? { pricing, at: timeOf(status.timestamp) } : {}),
                    });
                }
            }
        }
    }
    return [...deliveries.values()];
}

/**
 * The first message mentions Instagram: the person came from the profile's
 * WhatsApp button or the link in the bio. Those clicks carry no ad data, so
 * the clinic's link should prefill a sentence such as "Olá! Vim pelo
 * Instagram" (wa.me/<número>?text=...).
 */
const INSTAGRAM_MENTION = /\b(instagram|insta)\b/i;

/**
 * Lead fields for the origin: the ad the person clicked, the Instagram
 * profile when the first message says so, or plain WhatsApp.
 */
export function whatsappLeadOrigin(referral: WhatsAppReferral | null, firstText: string | null = null) {
    if (!referral) {
        if (firstText && INSTAGRAM_MENTION.test(firstText)) {
            return { source: 'Instagram', utm_source: 'instagram', utm_medium: 'profile_to_whatsapp', utm_campaign: null, utm_content: null };
        }
        return { source: 'WhatsApp', utm_source: 'whatsapp', utm_medium: null, utm_campaign: null, utm_content: null };
    }
    const url = referral.sourceUrl?.toLowerCase() || '';
    const network = url.includes('instagram.com') ? 'Instagram' : url.includes('facebook.com') || url.includes('fb.me') ? 'Facebook' : 'Anúncio';
    return {
        source: network,
        utm_source: network === 'Anúncio' ? 'meta' : network.toLowerCase(),
        utm_medium: referral.sourceType === 'post' ? 'post_to_whatsapp' : 'click_to_whatsapp',
        utm_campaign: referral.headline,
        utm_content: referral.sourceId ? `${referral.sourceType === 'post' ? 'post' : 'ad'}:${referral.sourceId}` : null,
    };
}

/** Brazilian numbers arrive as 55 + DDD + number; keep the national part. */
export function phoneFromWaId(waId: string): string {
    return /^55\d{10,11}$/.test(waId) ? waId.slice(2) : waId;
}

/** Inside the 24-hour window the team may write freely; outside, only approved templates. */
export function isInsideCustomerWindow(lastInboundAt: string | null, now = Date.now()): boolean {
    if (!lastInboundAt) return false;
    const at = Date.parse(lastInboundAt);
    return Number.isFinite(at) && now - at < WHATSAPP_WINDOW_MS;
}

export function cleanOutgoingText(value: unknown): string {
    return typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, WHATSAPP_LIMITS.text) : '';
}

/** Splits the assistant's answer into the text to send and whether it hands over. */
export function splitAgentReply(text: string): { text: string; handoff: boolean } {
    const handoff = text.includes(AGENT_HANDOFF_TAG);
    return { text: text.split(AGENT_HANDOFF_TAG).join('').trim(), handoff };
}

/**
 * Rules added to the assistant's instructions when it answers on WhatsApp.
 * With a scheduling note the assistant books through its tools; without one
 * it collects the request and hands it to the team.
 */
export function whatsappAgentNote(schedulingNote: string | null = null, options: { ongoing?: boolean } = {}): string {
    return [
        'Você está respondendo no WhatsApp. Escreva mensagens curtas, em texto simples, sem títulos nem tabelas.',
        ...(options.ongoing ? [AGENT_ONGOING_NOTE] : []),
        schedulingNote || 'Você ainda não consulta nem altera a agenda: para marcar, remarcar ou cancelar, colete o pedido e passe para a equipe.',
        `Quando precisar passar a conversa para a equipe (pedido do contato, assunto fora do que sabe, ${schedulingNote ? 'remarcação, cancelamento' : 'agendamento'}, reclamação ou sinal de risco), escreva a sua última mensagem ao contato e termine com ${AGENT_HANDOFF_TAG}.`,
        AGENT_HANDOFF_NOTE,
    ].join('\n');
}

/** Added when the conversation already has a reply from the assistant or the team. */
export const AGENT_ONGOING_NOTE = 'Esta conversa já está em andamento: não se apresente de novo, não repita a saudação nem o aviso de privacidade; responda direto ao que o contato escreveu.';

/** How the last message before a handoff reads: the handoff already happens with it. */
export const AGENT_HANDOFF_NOTE = 'Ao passar para a equipe, diga de forma direta e curta que a equipe vai continuar o atendimento por aqui (por exemplo: "Vou passar sua conversa para a nossa equipe, que responde por aqui."). Não pergunte se o contato quer ser encaminhado nem ofereça encaminhar: a passagem já acontece com essa mensagem.';

/** The conversation already had an answer (assistant or team) before the contact's latest message. */
export function isOngoingAgentConversation(turns: { role: 'user' | 'assistant' }[]): boolean {
    return turns.some((turn) => turn.role === 'assistant');
}

/**
 * Conversation history for the assistant: contact messages are the user
 * turns; assistant and team replies are the assistant turns. Notes and
 * system lines are left out. Starts and ends with the contact, alternating.
 */
export function agentConversation(messages: { senderType: string; content: string }[]): { role: 'user' | 'assistant'; content: string }[] | null {
    const turns: { role: 'user' | 'assistant'; content: string }[] = [];
    for (const message of messages.slice(-WHATSAPP_LIMITS.history)) {
        const role = message.senderType === 'contact' ? 'user' : message.senderType === 'agent' || message.senderType === 'human' ? 'assistant' : null;
        const content = message.content.trim();
        if (!role || !content) continue;
        const last = turns[turns.length - 1];
        if (last?.role === role) last.content = `${last.content}\n${content}`;
        else turns.push({ role, content });
    }
    while (turns[0]?.role === 'assistant') turns.shift();
    return turns.length && turns[turns.length - 1].role === 'user' ? turns : null;
}

// ── First message to a lead the team registered ────────────────────────────

/** `app_settings` key of the approved template used to start a conversation. */
export const WHATSAPP_FIRST_CONTACT_KEY = 'whatsapp_first_contact';

/**
 * The template the team sends to a lead who never wrote. Outside the 24-hour
 * window WhatsApp only takes templates approved by Meta, so a first message
 * always goes as one. `withName` fills the template's single variable ({{1}})
 * with the person's first name; `text` is the approved wording, kept only to
 * show the message in the conversation.
 */
export interface FirstContactSettings {
    templateName: string | null;
    templateLanguage: string;
    withName: boolean;
    text: string | null;
}

export const DEFAULT_FIRST_CONTACT: FirstContactSettings = { templateName: null, templateLanguage: 'pt_BR', withName: true, text: null };

export function sanitizeFirstContactSettings(input: unknown): FirstContactSettings {
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
    const name = typeof raw.templateName === 'string' ? raw.templateName.trim().toLowerCase() : '';
    const language = typeof raw.templateLanguage === 'string' ? raw.templateLanguage.trim() : '';
    const text = typeof raw.text === 'string' ? raw.text.replace(/\u0000/g, '').trim().slice(0, 1024) : '';
    return {
        templateName: /^[a-z0-9_]{1,512}$/.test(name) ? name : null,
        templateLanguage: /^[a-z]{2,3}(_[A-Z]{2})?$/.test(language) ? language : 'pt_BR',
        withName: raw.withName !== false,
        text: text || null,
    };
}

/** First name for the template variable; a generic greeting word when unknown. */
export function firstNameOf(name: string | null | undefined): string {
    const first = (name || '').trim().split(/\s+/)[0] || '';
    return first.slice(0, 60) || 'tudo bem';
}

/** What the conversation shows for the template that was sent. */
export function firstContactText(settings: FirstContactSettings, name: string | null | undefined): string {
    if (!settings.text) return `[Modelo enviado: ${settings.templateName ?? ''}]`;
    return settings.withName ? settings.text.split('{{1}}').join(firstNameOf(name)) : settings.text;
}
