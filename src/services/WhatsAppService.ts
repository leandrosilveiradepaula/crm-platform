import { randomBytes, randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizePhone } from '@/lib/string-utils';
import { LEAD_STATUS_CONTACTED, LEAD_STATUS_NEW, isLeadStageKey, leadCompanyFor, leadStageKeyFor, leadStageKind, leadStageLabel, resolveLeadFunnel } from '@/config/lead-funnel';
import { AGENT_REPLIES_PER_HOUR, agentRepliesInLastHour, buildServiceAgentInstructions } from '@/config/service-agent';
import {
    WHATSAPP_FIRST_CONTACT_KEY, WHATSAPP_GRAPH_VERSION, WHATSAPP_LIMITS, firstContactText, firstNameOf, sanitizeFirstContactSettings, whatsappAgentNote, agentConversation, isOngoingAgentConversation, cleanOutgoingText, isInsideCustomerWindow,
    isWhatsAppUserId, phoneFromWaId, splitAgentReply, whatsappLeadOrigin, type WhatsAppInbound, type WhatsAppStatus,
} from '@/config/whatsapp';
import { UsageLimitError } from '@/config/subscription';
import { ChannelConnectionService } from './ChannelConnectionService';
import { SubscriptionService } from './SubscriptionService';
import { LeadService } from './LeadService';
import { SchedulingService } from './SchedulingService';
import { PaymentService } from './PaymentService';
import { paymentAgentNote } from '@/config/payment';
import { schedulingAgentNote, type SchedulingProfessional } from '@/config/scheduling';
import { ServiceAgentDocumentService } from './ServiceAgentDocumentService';
import { ServiceAgentLlmService } from './ServiceAgentLlmService';
import { SettingsService } from './SettingsService';
import { AlertService } from './AlertService';
import { ServiceFlowService, TEAM_QUEUE } from './ServiceFlowService';
import { AppointmentChangeService, mergeAgentTools } from './AppointmentChangeService';
import { startServiceFlowState } from '@/config/service-flow-runtime';
import { whatsappDigits } from '@/utils/whatsapp';
import { FinancialGuardianService } from '@/services/FinancialGuardianService';
import { SessionNoteService, type SessionAudioSource } from './SessionNoteService';
import { PixReceiptService } from './PixReceiptService';
import { ProfessionalPayoutService } from './ProfessionalPayoutService';
import { WhatsAppUsageService } from './WhatsAppUsageService';
import { WaitlistOfferService } from './WaitlistOfferService';
import { payoutReceivedText } from '@/config/professional-payouts';
import QRCode from 'qrcode';
import { SESSION_NOTE_LIMITS, SESSION_NOTE_TEXTS } from '@/config/session-notes';
import { EvolutionError, EvolutionService, describeEvolutionError, type EvolutionLine } from './EvolutionService';
import { EVOLUTION_CHANNEL, isTestNumberAllowed } from '@/config/evolution';

/** Who delivers messages: Meta's Cloud API, or the built-in simulator. */
export interface WhatsAppProvider {
    sendText(phoneNumberId: string, accessToken: string, to: string, body: string, button?: ReplyButton): Promise<{ id: string }>;
    sendImage(phoneNumberId: string, accessToken: string, to: string, imageDataUrl: string, caption: string): Promise<{ id: string }>;
    fetchNumber(phoneNumberId: string, accessToken: string): Promise<{ displayPhone: string; verifiedName: string }>;
    /** Approved template, the only kind of message WhatsApp takes outside the 24-hour window. */
    sendTemplate(phoneNumberId: string, accessToken: string, to: string, template: TemplateSend): Promise<{ id: string; waId?: string | null }>;
}

/** One quick-reply button: its id comes back when the person taps it. */
export interface ReplyButton { id: string; title: string }
/** The approved template; `buttonPayload` fills its first quick-reply button. */
export interface TemplateSend { name: string; language: string; values: string[]; buttonPayload?: string }

type WhatsAppLine =
    | { kind: 'cloud'; organizationId: string; phoneNumberId: string; accessToken: string }
    | { kind: 'evolution'; organizationId: string; evolution: EvolutionLine };

class GraphError extends Error {
    constructor(public status: number) { super('GRAPH_ERROR'); }
}

async function graph(path: string, accessToken: string, body?: unknown): Promise<Record<string, unknown>> {
    const response = await fetch(`https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
    });
    if (!response.ok) throw new GraphError(response.status);
    return await response.json() as Record<string, unknown>;
}

/** Meta takes a phone number in `to` and a business-scoped user ID in `recipient`. */
const addressee = (to: string) => isWhatsAppUserId(to) ? { recipient: to } : { to };

const PHONE_REQUEST_TEXT = 'Para confirmar horários e pagamentos precisamos do seu telefone. Toque no botão abaixo para compartilhar.';

/** WhatsApp's own "share contact info" button; only for people known by their user ID. */
async function requestContactInfo(phoneNumberId: string, accessToken: string, userId: string, text: string): Promise<{ id: string }> {
    const data = await graph(`${encodeURIComponent(phoneNumberId)}/messages`, accessToken, {
        messaging_product: 'whatsapp', recipient_type: 'individual', recipient: userId, type: 'interactive',
        interactive: { type: 'request_contact_info', body: { text }, action: { name: 'request_contact_info' } },
    });
    const id = Array.isArray(data.messages) ? (data.messages[0] as { id?: unknown })?.id : null;
    if (typeof id !== 'string') throw new GraphError(502);
    return { id };
}

export const cloudApiProvider: WhatsAppProvider = {
    async sendText(phoneNumberId, accessToken, to, body, button) {
        const data = await graph(`${encodeURIComponent(phoneNumberId)}/messages`, accessToken, {
            messaging_product: 'whatsapp', recipient_type: 'individual', ...addressee(to),
            ...(button
                ? { type: 'interactive', interactive: { type: 'button', body: { text: body.slice(0, 1024) }, action: { buttons: [{ type: 'reply', reply: { id: button.id.slice(0, 256), title: button.title.slice(0, 20) } }] } } }
                : { type: 'text', text: { body, preview_url: false } }),
        });
        const id = Array.isArray(data.messages) ? (data.messages[0] as { id?: unknown })?.id : null;
        if (typeof id !== 'string') throw new GraphError(502);
        return { id };
    },
    async sendImage(phoneNumberId, accessToken, to, imageDataUrl, caption) {
        const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(imageDataUrl);
        if (!match || match[1].length > 160_000 || caption.length > 1024) throw new GraphError(400);
        const bytes = Buffer.from(match[1], 'base64');
        if (!bytes.length || bytes.length > 120_000) throw new GraphError(400);
        const form = new FormData();
        form.append('messaging_product', 'whatsapp');
        form.append('type', 'image/png');
        form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'pix-qr.png');
        const upload = await fetch(`https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/media`, {
            method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: form,
            signal: AbortSignal.timeout(15_000), cache: 'no-store',
        });
        if (!upload.ok) throw new GraphError(upload.status);
        const media = await upload.json() as Record<string, unknown>;
        if (typeof media.id !== 'string') throw new GraphError(502);
        const sent = await graph(`${encodeURIComponent(phoneNumberId)}/messages`, accessToken, {
            messaging_product: 'whatsapp', recipient_type: 'individual', ...addressee(to), type: 'image',
            image: { id: media.id, caption },
        });
        const id = Array.isArray(sent.messages) ? (sent.messages[0] as { id?: unknown })?.id : null;
        if (typeof id !== 'string') throw new GraphError(502);
        return { id };
    },
    async sendTemplate(phoneNumberId, accessToken, to, template) {
        const data = await graph(`${encodeURIComponent(phoneNumberId)}/messages`, accessToken, {
            messaging_product: 'whatsapp', recipient_type: 'individual', ...addressee(to), type: 'template',
            template: {
                name: template.name, language: { code: template.language },
                // A template without variables takes no body parameters.
                ...(template.values.length || template.buttonPayload ? { components: [
                    ...(template.values.length ? [{ type: 'body', parameters: template.values.map((text) => ({ type: 'text', text: text.slice(0, 1000) })) }] : []),
                    ...(template.buttonPayload ? [{ type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: template.buttonPayload.slice(0, 256) }] }] : []),
                ] } : {}),
            },
        });
        const id = Array.isArray(data.messages) ? (data.messages[0] as { id?: unknown })?.id : null;
        if (typeof id !== 'string') throw new GraphError(502);
        // WhatsApp answers with the contact's WhatsApp id, which can differ from
        // the number typed (Brazilian mobiles without the 9); replies use it.
        const waId = Array.isArray(data.contacts) ? (data.contacts[0] as { wa_id?: unknown })?.wa_id : null;
        return { id, waId: typeof waId === 'string' && /^\d{6,20}$/.test(waId) ? waId : null };
    },
    async fetchNumber(phoneNumberId, accessToken) {
        const data = await graph(`${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`, accessToken);
        return {
            displayPhone: typeof data.display_phone_number === 'string' ? data.display_phone_number.slice(0, 40) : '',
            verifiedName: typeof data.verified_name === 'string' ? data.verified_name.slice(0, 120) : '',
        };
    },
};

/** Accepts every message without sending anything anywhere. */
export const simulatedProvider: WhatsAppProvider = {
    async sendText() { return { id: `sim.${randomBytes(12).toString('hex')}` }; },
    async sendImage() { return { id: `sim.${randomBytes(12).toString('hex')}` }; },
    async sendTemplate() { return { id: `sim.${randomBytes(12).toString('hex')}` }; },
    async fetchNumber() { return { displayPhone: '+55 11 90000-0000', verifiedName: 'Número de teste' }; },
};

export function describeWhatsAppError(error: unknown): string {
    if (error instanceof EvolutionError) return describeEvolutionError(error);
    if (error instanceof GraphError) {
        if (error.status === 400) return 'O WhatsApp recusou o envio. Confira o número e se a conversa está dentro da janela de 24 horas.';
        if (error.status === 401) return 'O WhatsApp recusou o token. Gere um token permanente de usuário do sistema.';
        if (error.status === 403) return 'O token não tem permissão para este número.';
        if (error.status === 404) return 'O WhatsApp não encontrou este número. Confira o ID do número de telefone.';
        if (error.status === 429) return 'Limite de envio do WhatsApp atingido. Tente mais tarde.';
        return `O WhatsApp respondeu com erro ${error.status}.`;
    }
    if (error instanceof UsageLimitError) return error.message;
    if (error instanceof Error && error.message === USER_ID_NEEDS_CLOUD) return 'Este contato não compartilhou o telefone; só a API oficial da Meta consegue responder.';
    return 'Não foi possível falar com o WhatsApp agora. Tente de novo.';
}

const USER_ID_NEEDS_CLOUD = 'USER_ID_NEEDS_CLOUD';
/** The unofficial gateway only knows phone numbers. */
function requirePhone(to: string) {
    if (isWhatsAppUserId(to)) throw new Error(USER_ID_NEEDS_CLOUD);
}
const phoneDigits = (value: string | null | undefined): string => value && /^\d{6,20}$/.test(value) ? value : '';

type ConversationRow = {
    id: string; lead_id: string | null; handled_by: string | null; status: string | null; external_id: string | null;
    unread_count: number | null; is_simulated: boolean; last_inbound_at: string | null; channel: string;
};
const CONVERSATION = 'id,lead_id,handled_by,status,external_id,unread_count,is_simulated,last_inbound_at,channel';
function whatsappNumbersMatch(first: string, second: string): boolean {
    const canonical = (value: string) => {
        const digits = whatsappDigits(value) ?? value.replace(/\D/g, '');
        const mobile = /^(55\d{2})9(\d{8})$/.exec(digits);
        return mobile ? `${mobile[1]}${mobile[2]}` : digits;
    };
    return canonical(first) === canonical(second);
}

export type InboundResult = {
    conversationId: string; leadCreated: boolean; duplicate: boolean; handledBy: 'agent' | 'human';
    /** An audio of a professional became an anotação de atendimento: process it (download, transcription, patient). */
    sessionNoteId?: string | null;
    /** A possible Pix receipt attached to an open charge. */
    pixReceiptId?: string | null;
    /** A new conversation without a phone number: ask the contact for it. */
    askPhone?: boolean;
};

/**
 * WhatsApp in the service inbox. A contact's first message opens a lead in
 * the first Kanban column (with the ad it came from) and a conversation;
 * later messages continue them. Replies go out through the Cloud API, or
 * through the simulator for conversations it created. Every statement is
 * keyed by organization: the admin client bypasses RLS.
 */
export type BillingContact = { name: string; patientName: string; forGuardian: boolean };
export type BillingMessage = { text: string; template: { name: string; language: string; values: string[] } | null };
export type BillingSendCode = 'patient_unavailable' | 'phone_missing' | 'consent_missing_or_revoked' | 'phone_changed_since_consent'
    | 'whatsapp_unavailable' | 'whatsapp_not_connected' | 'number_not_allowed_by_test_mode' | 'conversation_unavailable'
    | 'approved_template_required_outside_24h' | 'message_too_long' | 'provider_send_failed';
export type BillingSendResult =
    | { ok: true; mode: 'text' | 'template' }
    /** `attempted`: the provider may have the message. `manual`: allowed to be sent, just not by the CRM. */
    | { ok: false; code: BillingSendCode; attempted: boolean; manual?: { phone: string; text: string } };

export class WhatsAppService {
    private static async conversationFor(organizationId: string, externalId: string): Promise<ConversationRow | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_conversations').select(CONVERSATION)
            .eq('organization_id', organizationId).eq('channel', 'whatsapp').eq('external_id', externalId).maybeSingle();
        return (data as ConversationRow | null) ?? null;
    }

    /**
     * The lead of this number: the one it opened before; otherwise a lead the
     * team already registered with the same phone (its empty origin is filled
     * from this contact); otherwise a new one in the first column. Simulated
     * messages never link to real leads.
     */
    private static async leadFor(organizationId: string, inbound: WhatsAppInbound, externalRef: string, simulated: boolean):
        Promise<{ id: string | null; created: boolean; linked: boolean }> {
        const supabase = createAdminClient();
        const existing = await supabase.from('leads').select('id').eq('organization_id', organizationId).eq('external_ref', externalRef).maybeSingle();
        if (existing.data) return { id: (existing.data as { id: string }).id, created: false, linked: false };

        const origin = whatsappLeadOrigin(inbound.referral, inbound.text);
        const phone = phoneFromWaId(inbound.waId);
        if (!simulated) {
            const [match] = await LeadService.findByPhone(organizationId, phone).catch(() => []);
            if (match) {
                if (!match.source?.trim()) {
                    await supabase.from('leads').update(origin)
                        .eq('id', match.id).eq('organization_id', organizationId).or('source.is.null,source.eq.');
                }
                return { id: match.id, created: false, linked: true };
            }
        }

        if (!simulated) {
            // A financial guardian writing (e.g. the Pix receipt) is not a new patient: the chat joins the patient they pay for.
            const patientId = await FinancialGuardianService.patientByPhone(organizationId, inbound.waId).catch(() => null);
            if (patientId) return { id: patientId, created: false, linked: true };
        }

        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const name = inbound.name || 'Contato do WhatsApp';
        const outcome = await LeadService.createIntegrationLead(organizationId, {
            contact_name: name,
            company: leadCompanyFor(funnel.contactModel, { contact_name: name, company: null }) || name,
            email: '',
            phone: normalizePhone(phone) || phone,
            status: funnel.stages[0].key,
            ...origin,
        }, externalRef);
        const lead = await supabase.from('leads').select('id').eq('organization_id', organizationId).eq('external_ref', externalRef).maybeSingle();
        return { id: (lead.data as { id: string } | null)?.id ?? null, created: outcome === 'created', linked: false };
    }

    /**
     * The first reply (assistant or team) answers the new contact: a lead
     * still in "Novo" moves to "Em contato" ("Em atendimento" at clinics).
     * Leads in any other stage, and funnels without that step, stay put.
     */
    private static async markAnswered(organizationId: string, leadId: string | null, actor: { type: 'agent' } | { type: 'user'; userId: string }) {
        if (!leadId) return;
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        if (!isLeadStageKey(funnel, LEAD_STATUS_NEW) || !isLeadStageKey(funnel, LEAD_STATUS_CONTACTED)) return;
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('leads').update({ status: LEAD_STATUS_CONTACTED })
            .eq('id', leadId).eq('organization_id', organizationId).eq('status', LEAD_STATUS_NEW).select('id');
        if (error || !data?.length) return;
        await LeadService.recordEvent(organizationId, leadId, {
            kind: 'stage', fromStatus: LEAD_STATUS_NEW, toStatus: LEAD_STATUS_CONTACTED,
            actorType: actor.type === 'agent' ? 'agent' : 'user', actorId: actor.type === 'user' ? actor.userId : null,
        });
    }

    /**
     * A person who had left the journey (exit such as "Não agendou", or
     * ended care) writes again: the lead goes back to the first column, the
     * old exit reason is cleared (the history keeps it) and the conversation
     * says so. Leads in any other stage stay where they are.
     */
    static async reopenOnReturn(organizationId: string, leadId: string | null, conversationId: string) {
        if (!leadId) return;
        const supabase = createAdminClient();
        const { data } = await supabase.from('leads').select('status')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        const status = (data as { status: string | null } | null)?.status ?? null;
        if (!status) return;
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const kind = leadStageKind(funnel, leadStageKeyFor(funnel, status));
        if (kind !== 'lost' && kind !== 'closed') return;
        const target = funnel.stages[0].key;
        const moved = await supabase.from('leads').update({ status: target, lost_reason: null })
            .eq('id', leadId).eq('organization_id', organizationId).eq('status', status).select('id');
        if (moved.error || !moved.data?.length) return;
        await LeadService.recordEvent(organizationId, leadId, { kind: 'stage', fromStatus: status, toStatus: target, actorType: 'system' });
        await WhatsAppService.systemLine(organizationId, conversationId,
            `O contato voltou a escrever. O lead saiu de ${leadStageLabel(funnel, status)} e voltou para ${leadStageLabel(funnel, target)}.`);
    }

    /** One incoming message. Delivered twice, it is stored once. */
    static async receive(organizationId: string, inbound: WhatsAppInbound, options: { simulated?: boolean; via?: 'cloud' | 'evolution' } = {}): Promise<InboundResult> {
        const contact = options.simulated ? inbound : await WhatsAppService.identify(organizationId, inbound);
        const result = await WhatsAppService.store(organizationId, contact, options);
        if (!options.simulated && contact.userId) {
            await createAdminClient().from('omnichannel_conversations').update({ wa_user_id: contact.userId })
                .eq('id', result.conversationId).eq('organization_id', organizationId);
        }
        return result;
    }

    private static async store(organizationId: string, inbound: WhatsAppInbound, options: { simulated?: boolean; via?: 'cloud' | 'evolution' }): Promise<InboundResult> {
        const supabase = createAdminClient();
        const simulated = Boolean(options.simulated);
        const channel = options.via === 'evolution' ? EVOLUTION_CHANNEL : 'whatsapp';
        const externalId = simulated ? `sim:${inbound.waId}` : inbound.waId || inbound.userId!;
        let openedWithoutPhone = false;
        // A professional of the Agenda sends an audio: it becomes an anotação de atendimento, not a message to the team.
        if (inbound.media?.kind === 'audio' && inbound.waId) {
            const owner = await SessionNoteService.professionalFor(organizationId, phoneFromWaId(inbound.waId)).catch(() => null);
            if (owner) return WhatsAppService.receiveSessionAudio(organizationId, inbound, externalId, simulated, owner.professional, channel);
        }
        // A professional of the Agenda sends the invoice (PDF or photo) a payout is waiting for: it is kept for the Financeiro, not read as a Pix receipt.
        if (!simulated && inbound.receiptAttachment && inbound.waId) {
            const owner = await ProfessionalPayoutService.professionalFor(organizationId, phoneFromWaId(inbound.waId)).catch(() => null);
            if (owner) {
                const handled = await WhatsAppService.receiveProfessionalInvoice(organizationId, inbound, externalId, owner, channel).catch(() => null);
                if (handled) return handled;
            }
        }
        let conversation = await WhatsAppService.conversationFor(organizationId, externalId);
        let leadCreated = false;
        let linkedLead = false;

        if (!conversation) {
            // Someone of the team writes: no lead, no assistant, straight to a person, in its own queue.
            const member = inbound.waId ? await ServiceFlowService.teamMemberFor(organizationId, phoneFromWaId(inbound.waId)).catch(() => null) : null;
            if (member) return WhatsAppService.receiveFromTeam(organizationId, inbound, externalId, simulated, member, options.via);
            const lead = await WhatsAppService.leadFor(organizationId, inbound, `whatsapp:${externalId}`, simulated);
            leadCreated = lead.created;
            linkedLead = lead.linked;
            const { data, error } = await supabase.from('omnichannel_conversations').insert([{
                organization_id: organizationId, channel: 'whatsapp', external_id: externalId, lead_id: lead.id,
                contact_name: inbound.name, contact_phone: normalizePhone(phoneFromWaId(inbound.waId)) || inbound.waId || null,
                handled_by: 'agent', status: 'active', unread_count: 0, is_simulated: simulated,
                last_message_at: inbound.timestamp, last_inbound_at: inbound.timestamp,
            }]).select(CONVERSATION).single();
            if (error) {
                // Two deliveries raced: the other one created it.
                conversation = await WhatsAppService.conversationFor(organizationId, externalId);
                if (!conversation) throw new Error('Não foi possível abrir a conversa.');
            } else {
                conversation = data as ConversationRow;
                openedWithoutPhone = !simulated && !inbound.waId;
                if (linkedLead) {
                    await WhatsAppService.systemLine(organizationId, conversation.id,
                        'Este número já estava cadastrado. A conversa foi ligada ao lead existente.');
                }
            }
        }

        const pixReceiptId = !simulated && inbound.receiptAttachment
            ? await PixReceiptService.captureIncoming({
                organizationId, patientId: conversation.lead_id, conversationId: conversation.id,
                messageExternalId: inbound.messageId, text: inbound.text, attachment: inbound.receiptAttachment,
                channel: channel === EVOLUTION_CHANNEL ? EVOLUTION_CHANNEL : 'whatsapp',
            })
            : null;
        const message = await supabase.from('omnichannel_messages').insert([{
            organization_id: organizationId, conversation_id: conversation.id, direction: 'inbound',
            sender_type: 'contact', content: inbound.text, external_id: inbound.messageId,
            // The file handle stays so the Recepção can save a received PDF/photo as the patient's referral (encaminhamento).
            metadata: {
                ...(inbound.referral ? { referral: inbound.referral } : {}),
                ...(!simulated && inbound.receiptAttachment ? { attachment: {
                    id: inbound.receiptAttachment.id, mimeType: inbound.receiptAttachment.mimeType, channel: channel === EVOLUTION_CHANNEL ? EVOLUTION_CHANNEL : 'whatsapp',
                } } : {}),
            }, created_at: inbound.timestamp,
        }]);
        const handledBy = conversation.handled_by === 'human' ? 'human' : 'agent';
        if (message.error) {
            if (message.error.code === '23505') {
                if (pixReceiptId) await supabase.from('omnichannel_conversations').update({ handled_by: 'human', status: 'pending', closed_at: null })
                    .eq('id', conversation.id).eq('organization_id', organizationId);
                return { conversationId: conversation.id, leadCreated, duplicate: true, handledBy: pixReceiptId ? 'human' : handledBy, ...(pixReceiptId ? { pixReceiptId } : {}) };
            }
            throw new Error('Não foi possível registrar a mensagem.');
        }
        // The professional answers which patient an audio is about: the CRM takes it, the team is not called.
        const aboutNote = !conversation.lead_id && conversation.handled_by === 'human'
            ? await SessionNoteService.handleReply(organizationId, conversation.id, inbound.text, WhatsAppService.sendNotice).catch(() => false)
            : false;
        await supabase.from('omnichannel_conversations').update({
            last_message_at: inbound.timestamp, last_inbound_at: inbound.timestamp,
            unread_count: Math.max(0, conversation.unread_count || 0) + (aboutNote ? 0 : 1),
            ...(conversation.status === 'closed' ? { status: 'active', closed_at: null } : {}),
        }).eq('id', conversation.id).eq('organization_id', organizationId);
        await WhatsAppService.reopenOnReturn(organizationId, conversation.lead_id, conversation.id).catch(() => undefined);
        if (!simulated) await ChannelConnectionService.touch(organizationId, channel);
        await SchedulingService.noteContactReply(organizationId, conversation.id, inbound.text).catch(() => false);
        // An answer to an offer of a freed time is booked (or told it was filled) here; the assistant stays out of it.
        // It runs after the conversation took the new message, so the answer reaches the person inside the reply window.
        const aboutOffer = !simulated && !pixReceiptId && !inbound.media && conversation.lead_id
            ? await WaitlistOfferService.handleReply(organizationId, { id: conversation.id, leadId: conversation.lead_id }, inbound.text, inbound.replyId ?? null).catch(() => false)
            : false;
        if (aboutOffer) {
            await supabase.from('omnichannel_conversations').update({ unread_count: Math.max(0, conversation.unread_count || 0) })
                .eq('id', conversation.id).eq('organization_id', organizationId);
        }
        if (pixReceiptId) {
            await supabase.from('omnichannel_conversations').update({ handled_by: 'human', status: 'pending', closed_at: null })
                .eq('id', conversation.id).eq('organization_id', organizationId);
            await WhatsAppService.systemLine(organizationId, conversation.id,
                'Possível comprovante Pix recebido e encaminhado para conferência financeira. O pagamento continua pendente no CRM.');
        }
        // A conversation held by the team that nobody answered shows in the alert center until someone does.
        await AlertService.syncConversation(organizationId, conversation.id).catch(() => undefined);
        // A receipt waits for the Financeiro; a message with signs of crisis alerts the people who must act now.
        if (pixReceiptId) await AlertService.tryRaise(organizationId, 'pix_receipt', { ref: pixReceiptId, leadId: conversation.lead_id, conversationId: conversation.id });
        await AlertService.checkRisk(organizationId, { id: conversation.id, leadId: conversation.lead_id }, inbound.text).catch(() => undefined);
        return {
            conversationId: conversation.id, leadCreated, duplicate: false, handledBy: pixReceiptId || aboutOffer ? 'human' : handledBy,
            ...(pixReceiptId ? { pixReceiptId } : {}), ...(openedWithoutPhone ? { askPhone: true } : {}),
        };
    }

    /**
     * The conversation of a team member's number: without lead, held by the
     * team, in the "Equipe" queue (kept out of the customer boxes and
     * indicators). Returns null when another delivery created it first.
     */
    private static async openTeamConversation(organizationId: string, inbound: WhatsAppInbound, externalId: string, simulated: boolean, member: string): Promise<ConversationRow | null> {
        const supabase = createAdminClient();
        const base = {
            channel: 'whatsapp', external_id: externalId, lead_id: null,
            contact_name: inbound.name || member, contact_phone: normalizePhone(phoneFromWaId(inbound.waId)) || inbound.waId,
            handled_by: 'human', status: 'pending', queue: TEAM_QUEUE, unread_count: 0, is_simulated: simulated,
            last_message_at: inbound.timestamp, last_inbound_at: inbound.timestamp,
        };
        // flow_state marks the route; before its migration the queue alone keeps it apart.
        let created = await supabase.from('omnichannel_conversations').insert([{ ...base, organization_id: organizationId, flow_state: startServiceFlowState('team', { flows: [] }) }]).select(CONVERSATION).single();
        if (created.error) created = await supabase.from('omnichannel_conversations').insert([{ ...base, organization_id: organizationId }]).select(CONVERSATION).single();
        return (created.data as ConversationRow | null) ?? null;
    }

    /**
     * First message of a team member's number: opens the team conversation
     * and posts a notice in the team chat with its card. Later messages follow
     * the normal path and stay with the team.
     */
    private static async receiveFromTeam(organizationId: string, inbound: WhatsAppInbound, externalId: string, simulated: boolean, member: string, via?: 'cloud' | 'evolution'): Promise<InboundResult> {
        const supabase = createAdminClient();
        const conversation = await WhatsAppService.openTeamConversation(organizationId, inbound, externalId, simulated, member);
        if (!conversation) {
            // Two deliveries raced: the other one created it.
            const existing = await WhatsAppService.conversationFor(organizationId, externalId);
            if (!existing) throw new Error('Não foi possível abrir a conversa.');
            return WhatsAppService.receive(organizationId, inbound, { simulated, via });
        }
        await WhatsAppService.systemLine(organizationId, conversation.id, `Mensagem de ${member}, da equipe. O assistente não responde: a conversa fica com a equipe.`);
        await supabase.from('team_messages').insert([{
            organization_id: organizationId, author_id: null, conversation_id: conversation.id,
            content: `${member} chamou no WhatsApp da clínica.`,
        }]);
        return WhatsAppService.receive(organizationId, inbound, { simulated, via });
    }

    /**
     * An audio of a professional: registered once as an anotação de
     * atendimento in the professional's conversation. The conversation shows
     * only that an audio arrived (its content is health data and goes to the
     * patient's record); nobody of the team is called. `processSessionNote`
     * does the slow part afterwards.
     */
    private static async receiveSessionAudio(organizationId: string, inbound: WhatsAppInbound, externalId: string, simulated: boolean,
        professional: SchedulingProfessional, channel: 'whatsapp' | typeof EVOLUTION_CHANNEL = 'whatsapp'): Promise<InboundResult> {
        const supabase = createAdminClient();
        let conversation = await WhatsAppService.conversationFor(organizationId, externalId)
            ?? await WhatsAppService.openTeamConversation(organizationId, inbound, externalId, simulated, professional.name)
            ?? await WhatsAppService.conversationFor(organizationId, externalId);
        if (!conversation) throw new Error('Não foi possível abrir a conversa.');
        const noteId = await SessionNoteService.start(organizationId, {
            conversationId: conversation.id, professional, messageId: inbound.messageId, receivedAt: inbound.timestamp, simulated,
        });
        const handledBy = conversation.handled_by === 'human' ? 'human' : 'agent';
        if (!noteId) return { conversationId: conversation.id, leadCreated: false, duplicate: true, handledBy };
        await WhatsAppService.systemLine(organizationId, conversation.id, SESSION_NOTE_TEXTS.received(professional.name));
        // The reply window counts from this audio, so the CRM can answer the professional.
        await supabase.from('omnichannel_conversations').update({
            last_message_at: inbound.timestamp, last_inbound_at: inbound.timestamp,
            ...(conversation.status === 'closed' ? { status: 'active', closed_at: null } : {}),
        }).eq('id', conversation.id).eq('organization_id', organizationId);
        conversation = { ...conversation, last_inbound_at: inbound.timestamp };
        if (!simulated) await ChannelConnectionService.touch(organizationId, channel);
        return { conversationId: conversation.id, leadCreated: false, duplicate: false, handledBy, sessionNoteId: noteId };
    }

    /**
     * The invoice a professional sent on WhatsApp. Returns null when no payout is waiting for one, so the message
     * follows the normal path. The file is stored privately; the professional is told it arrived.
     */
    private static async receiveProfessionalInvoice(organizationId: string, inbound: WhatsAppInbound, externalId: string,
        professional: SchedulingProfessional, channel: 'whatsapp' | typeof EVOLUTION_CHANNEL): Promise<InboundResult | null> {
        const attachment = inbound.receiptAttachment;
        if (!attachment) return null;
        const received = await ProfessionalPayoutService.receiveInvoice(organizationId, professional.id,
            { id: attachment.id, mimeType: attachment.mimeType, channel: channel === EVOLUTION_CHANNEL ? EVOLUTION_CHANNEL : 'whatsapp' }, inbound.messageId);
        if (!received) return null;
        const supabase = createAdminClient();
        const conversation = await WhatsAppService.conversationFor(organizationId, externalId)
            ?? await WhatsAppService.openTeamConversation(organizationId, inbound, externalId, false, professional.name)
            ?? await WhatsAppService.conversationFor(organizationId, externalId);
        if (!conversation) throw new Error('Não foi possível abrir a conversa.');
        await supabase.from('omnichannel_messages').insert([{
            organization_id: organizationId, conversation_id: conversation.id, direction: 'inbound', sender_type: 'contact',
            content: 'Nota fiscal enviada pelo profissional.', external_id: inbound.messageId, created_at: inbound.timestamp,
        }]);
        await supabase.from('omnichannel_conversations').update({
            last_message_at: inbound.timestamp, last_inbound_at: inbound.timestamp,
            ...(conversation.status === 'closed' ? { status: 'active', closed_at: null } : {}),
        }).eq('id', conversation.id).eq('organization_id', organizationId);
        await ChannelConnectionService.touch(organizationId, channel);
        await WhatsAppService.systemLine(organizationId, conversation.id, `Nota fiscal de ${professional.name} recebida e enviada ao Financeiro (Repasses).`);
        await WhatsAppService.sendNotice(organizationId, conversation.id, payoutReceivedText(received.periodStart, received.expectedPayOn));
        return { conversationId: conversation.id, leadCreated: false, duplicate: false, handledBy: 'human' };
    }

    /**
     * A message of the CRM to a professional's own WhatsApp (the payout alert). Opens the professional's team
     * conversation when there is none. With the official number it needs the 24-hour window; the Evolution line sends freely.
     */
    static async sendToProfessional(organizationId: string, professional: SchedulingProfessional, text: string): Promise<{ ok: true } | { ok: false; message: string }> {
        const to = whatsappDigits(professional.phone);
        const body = cleanOutgoingText(text);
        if (!to || !body) return { ok: false, message: 'O profissional não tem um WhatsApp válido cadastrado.' };
        const line = await WhatsAppService.line(organizationId);
        if (!line) return { ok: false, message: 'O WhatsApp da organização não está conectado.' };
        const supabase = createAdminClient();
        let conversation = await WhatsAppService.conversationFor(organizationId, to);
        if (!conversation) {
            const now = new Date().toISOString();
            const created = await supabase.from('omnichannel_conversations').insert([{
                organization_id: organizationId, channel: 'whatsapp', external_id: to, lead_id: null, contact_name: professional.name,
                contact_phone: normalizePhone(phoneFromWaId(to)) || to, handled_by: 'human', status: 'active', queue: TEAM_QUEUE, unread_count: 0,
                is_simulated: false, last_message_at: now, last_inbound_at: null,
            }]).select(CONVERSATION).single();
            conversation = (created.data as ConversationRow | null) ?? await WhatsAppService.conversationFor(organizationId, to);
            if (!conversation) return { ok: false, message: 'Não foi possível abrir a conversa com o profissional.' };
        }
        if (line.kind === 'cloud' && !isInsideCustomerWindow(conversation.last_inbound_at)) {
            return { ok: false, message: 'Já passaram 24 horas da última mensagem do profissional e não há modelo aprovado para este aviso.' };
        }
        try {
            const sent = await WhatsAppService.sendTextOn(line, to, body);
            await WhatsAppService.storeOutbound(organizationId, conversation.id, 'agent', null, body, sent.id, { automation: 'professional_payout' });
            return { ok: true };
        } catch (error) {
            return { ok: false, message: describeWhatsAppError(error) };
        }
    }

    /** Download (Cloud API), transcription and patient of an audio note; the professional gets an answer on WhatsApp. */
    static async processSessionNote(organizationId: string, noteId: string, source: SessionAudioSource, options: { transcript?: string | null } = {}) {
        return SessionNoteService.process(organizationId, noteId, source, WhatsAppService.sendNotice, options);
    }

    /** The audio of a WhatsApp message, with the organization's token; null when it cannot be fetched or is too large. */
    static async downloadMedia(organizationId: string, mediaId: string, maxBytes = SESSION_NOTE_LIMITS.audioBytes): Promise<{ bytes: Uint8Array; mimeType: string | null } | null> {
        const row = await ChannelConnectionService.row(organizationId, 'whatsapp');
        const { accessToken } = row ? ChannelConnectionService.secrets(row) : { accessToken: null };
        if (!row?.enabled || !accessToken) return null;
        const info = await graph(encodeURIComponent(mediaId), accessToken).catch(() => null);
        const url = typeof info?.url === 'string' ? info.url : null;
        const size = Number(info?.file_size);
        if (!url || !/^https:\/\/[a-z0-9.-]+\.(fbsbx|facebook|whatsapp)\.(com|net)\//i.test(url)) return null;
        if (Number.isFinite(size) && size > maxBytes) return null;
        const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30_000), cache: 'no-store' }).catch(() => null);
        if (!response?.ok) return null;
        const buffer = new Uint8Array(await response.arrayBuffer());
        if (!buffer.byteLength || buffer.byteLength > maxBytes) return null;
        const mime = typeof info?.mime_type === 'string' ? info.mime_type.slice(0, 100) : response.headers.get('content-type');
        return { bytes: buffer, mimeType: mime };
    }

    /**
     * A message the CRM sends to a professional about an audio note (which
     * patient, saved). Inside the reply window, since the professional just
     * wrote; when it cannot go, the conversation says so for the team.
     */
    static async sendNotice(organizationId: string, conversationId: string, text: string): Promise<void> {
        const body = cleanOutgoingText(text);
        if (!body) return;
        const conversation = await WhatsAppService.conversation(organizationId, conversationId);
        try {
            const sent = await WhatsAppService.deliver(organizationId, conversation, body);
            await WhatsAppService.storeOutbound(organizationId, conversationId, 'agent', null, body, sent.id, { automation: 'session_note' });
        } catch {
            await WhatsAppService.systemLine(organizationId, conversationId, 'O CRM não conseguiu responder ao profissional sobre o áudio. Confira a conexão do WhatsApp.');
        }
    }

    /** The conversation last seen with this user ID. A failed read counts as none. */
    private static async conversationByUserId(organizationId: string, userId: string): Promise<ConversationRow | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_conversations').select(CONVERSATION)
            .eq('organization_id', organizationId).eq('channel', 'whatsapp').eq('wa_user_id', userId)
            .order('last_message_at', { ascending: false }).limit(1).maybeSingle();
        return (data as ConversationRow | null) ?? null;
    }

    /**
     * Who wrote, when the phone number may be hidden: a known user ID brings the phone back, and a phone that
     * shows up for a conversation opened with the ID alone is taken by it.
     */
    private static async identify(organizationId: string, inbound: WhatsAppInbound): Promise<WhatsAppInbound> {
        const userId = inbound.userId;
        if (!userId) return inbound;
        const known = await WhatsAppService.conversationByUserId(organizationId, userId).catch(() => null)
            ?? await WhatsAppService.conversationFor(organizationId, userId);
        if (!inbound.waId) return { ...inbound, waId: phoneDigits(known?.external_id) };
        if (known?.external_id === userId && !await WhatsAppService.conversationFor(organizationId, inbound.waId)) {
            await WhatsAppService.adoptPhone(organizationId, known, userId, inbound.waId);
        }
        return inbound;
    }

    /** The conversation opened by user ID now has a phone: it, and its new patient record, take it. */
    private static async adoptPhone(organizationId: string, conversation: ConversationRow, userId: string, waId: string) {
        const supabase = createAdminClient();
        const phone = normalizePhone(phoneFromWaId(waId)) || waId;
        const moved = await supabase.from('omnichannel_conversations').update({ external_id: waId, contact_phone: phone })
            .eq('id', conversation.id).eq('organization_id', organizationId).eq('external_id', userId).select('id');
        if (moved.error || !moved.data?.length || !conversation.lead_id) return;
        const [match] = (await LeadService.findByPhone(organizationId, phoneFromWaId(waId), conversation.lead_id).catch(() => []));
        const existing = match?.id ?? await FinancialGuardianService.patientByPhone(organizationId, waId).catch(() => null);
        if (existing && existing !== conversation.lead_id) {
            await supabase.from('omnichannel_conversations').update({ lead_id: existing }).eq('id', conversation.id).eq('organization_id', organizationId);
            await WhatsAppService.systemLine(organizationId, conversation.id,
                'O telefone informado já está em outra ficha, e a conversa foi ligada a ela. A ficha aberta sem telefone continua no funil e pode ser excluída.');
            return;
        }
        await supabase.from('leads').update({ phone }).eq('id', conversation.lead_id).eq('organization_id', organizationId).or('phone.is.null,phone.eq.');
        await WhatsAppService.systemLine(organizationId, conversation.id, 'O contato informou o telefone.');
    }

    /** Asks a contact known only by the user ID to share the number. Sent once, when the conversation opens. */
    static async requestPhone(organizationId: string, conversationId: string): Promise<void> {
        const conversation = await WhatsAppService.conversation(organizationId, conversationId);
        if (!conversation.external_id || !isWhatsAppUserId(conversation.external_id)) return;
        const line = await WhatsAppService.line(organizationId);
        if (line?.kind !== 'cloud') return;
        let sent: { id: string };
        try { sent = await requestContactInfo(line.phoneNumberId, line.accessToken, conversation.external_id, PHONE_REQUEST_TEXT); } catch {
            await WhatsAppService.systemLine(organizationId, conversationId, 'O CRM não conseguiu pedir o telefone deste contato. Peça por mensagem.');
            return;
        }
        await WhatsAppService.storeOutbound(organizationId, conversationId, 'agent', null, PHONE_REQUEST_TEXT, sent.id, { automation: 'phone_request' });
    }

    /** Delivery receipts update the message, never its content. */
    static async applyStatus(organizationId: string, status: WhatsAppStatus) {
        if (status.pricing) await WhatsAppUsageService.record(organizationId, status.messageId, status.pricing, status.at).catch(() => undefined);
        const supabase = createAdminClient();
        await supabase.from('omnichannel_messages').update({
            metadata: { status: status.status }, ...(status.status === 'read' ? { read_at: new Date().toISOString() } : {}),
        }).eq('organization_id', organizationId).eq('external_id', status.messageId).eq('direction', 'outbound');
    }

    /**
     * How the organization's WhatsApp goes out: Evolution API while that
     * connection is on (waiting for Meta), otherwise the official Cloud API.
     */
    private static async line(organizationId: string): Promise<WhatsAppLine | null> {
        const evolution = await EvolutionService.line(organizationId);
        if (evolution) return { kind: 'evolution', organizationId, evolution };
        const row = await ChannelConnectionService.row(organizationId, 'whatsapp');
        const { accessToken } = row ? ChannelConnectionService.secrets(row) : { accessToken: null };
        if (!row?.external_id || !row.enabled || !accessToken) return null;
        return { kind: 'cloud', organizationId, phoneNumberId: row.external_id, accessToken };
    }

    /**
     * Every message that really leaves goes through here: the plan's monthly message limit is
     * counted before sending and given back when the send fails. Simulated and site chat never come here.
     */
    private static async counted<T>(line: WhatsAppLine, send: () => Promise<T>): Promise<T> {
        await SubscriptionService.consume(line.organizationId, 'whatsapp_messages');
        try { return await send(); } catch (error) {
            await SubscriptionService.release(line.organizationId, 'whatsapp_messages').catch(() => undefined);
            throw error;
        }
    }

    private static sendTextOn(line: WhatsAppLine, to: string, text: string, button?: ReplyButton): Promise<{ id: string }> {
        return WhatsAppService.counted(line, async () => {
            if (line.kind === 'cloud') return cloudApiProvider.sendText(line.phoneNumberId, line.accessToken, to, text, button);
            requirePhone(to);
            return EvolutionService.sendText(line.evolution, to, text);
        });
    }

    private static sendImageOn(line: WhatsAppLine, to: string, imageDataUrl: string, caption: string): Promise<{ id: string }> {
        return WhatsAppService.counted(line, async () => {
            if (line.kind === 'cloud') return cloudApiProvider.sendImage(line.phoneNumberId, line.accessToken, to, imageDataUrl, caption);
            requirePhone(to);
            return EvolutionService.sendImage(line.evolution, to, imageDataUrl, caption);
        });
    }

    /** Cloud API: the approved template. Evolution has no templates nor 24-hour window: the template's text goes as a message. */
    private static sendTemplateOn(line: WhatsAppLine, to: string, template: TemplateSend, text: string): Promise<{ id: string; waId?: string | null }> {
        return WhatsAppService.counted(line, async () => {
            if (line.kind === 'cloud') return cloudApiProvider.sendTemplate(line.phoneNumberId, line.accessToken, to, template);
            requirePhone(to);
            return EvolutionService.sendText(line.evolution, to, text);
        });
    }

    private static async conversation(organizationId: string, conversationId: string): Promise<ConversationRow> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('omnichannel_conversations').select(CONVERSATION)
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        if (error || !data) throw new Error('Conversa não encontrada.');
        return data as ConversationRow;
    }

    /** Sends through the simulator or the organization's Cloud API number. */
    private static async deliver(organizationId: string, conversation: ConversationRow, text: string): Promise<{ id: string }> {
        if (!conversation.external_id) throw new Error('NO_RECIPIENT');
        // Site chat: the message stays in the CRM and the visitor's page reads it.
        if (conversation.channel === 'webchat') return { id: `web:${randomUUID()}` };
        if (conversation.is_simulated) return simulatedProvider.sendText('', '', conversation.external_id, text);
        const line = await WhatsAppService.line(organizationId);
        if (!line) throw new Error('NOT_CONNECTED');
        return WhatsAppService.sendTextOn(line, conversation.external_id, text);
    }

    private static async storeOutbound(organizationId: string, conversationId: string, senderType: 'human' | 'agent', senderId: string | null, text: string, externalId: string, extra: Record<string, unknown> = {}) {
        const supabase = createAdminClient();
        const now = new Date().toISOString();
        const { data, error } = await supabase.from('omnichannel_messages').insert([{
            organization_id: organizationId, conversation_id: conversationId, direction: 'outbound', sender_type: senderType,
            sender_id: senderId, content: text, external_id: externalId, metadata: { status: 'sent', ...extra }, created_at: now,
        }]).select('id,created_at').single();
        if (error || !data) throw new Error('Mensagem enviada, mas não registrada.');
        await supabase.from('omnichannel_conversations').update({ last_message_at: now }).eq('id', conversationId).eq('organization_id', organizationId);
        return data as { id: string; created_at: string };
    }

    private static async systemLine(organizationId: string, conversationId: string, content: string) {
        const supabase = createAdminClient();
        await supabase.from('omnichannel_messages').insert([{
            organization_id: organizationId, conversation_id: conversationId, direction: 'outbound', sender_type: 'system', content,
        }]);
    }

    /** A team member writes to the contact. Outside the 24-hour window WhatsApp only takes templates. */
    static async sendTeamReply(organizationId: string, conversationId: string, userId: string, body: string):
        Promise<{ ok: true; id: string; createdAt: string } | { ok: false; message: string }> {
        const text = cleanOutgoingText(body);
        if (!text) return { ok: false, message: 'Escreva a mensagem.' };
        const conversation = await WhatsAppService.conversation(organizationId, conversationId);
        if (conversation.channel !== 'whatsapp' && conversation.channel !== 'webchat') return { ok: false, message: 'Esta conversa não aceita resposta por aqui.' };
        if (conversation.channel === 'whatsapp' && !isInsideCustomerWindow(conversation.last_inbound_at)) {
            return { ok: false, message: 'Já passaram 24 horas da última mensagem do contato. O WhatsApp só aceita modelos aprovados fora dessa janela.' };
        }
        let sent: { id: string };
        try { sent = await WhatsAppService.deliver(organizationId, conversation, text); } catch (error) {
            if (error instanceof Error && error.message === 'NOT_CONNECTED') return { ok: false, message: 'O WhatsApp da organização não está conectado. Veja em Configurações, Canais.' };
            return { ok: false, message: describeWhatsAppError(error) };
        }
        const stored = await WhatsAppService.storeOutbound(organizationId, conversationId, 'human', userId, text, sent.id);
        await WhatsAppService.markAnswered(organizationId, conversation.lead_id, { type: 'user', userId }).catch(() => undefined);
        return { ok: true, id: stored.id, createdAt: stored.created_at };
    }

    /**
     * A message the CRM sends on its own (appointment reminder). Inside the
     * 24-hour window it goes as text; outside, only as the approved template,
     * and without one it is not sent. Simulated conversations never leave.
     */
    static async sendAutomated(organizationId: string, conversationId: string,
        message: { text: string; templateText?: string; template: TemplateSend | null; kind: 'reminder' | 'survey' | 'waitlist_offer'; button?: ReplyButton; plainText?: string }):
        Promise<{ ok: true; viaTemplate?: boolean } | { ok: false; message: string }> {
        const text = cleanOutgoingText(message.text);
        if (!text) return { ok: false, message: 'Mensagem vazia.' };
        const conversation = await WhatsAppService.conversation(organizationId, conversationId);
        if (conversation.channel !== 'whatsapp' || !conversation.external_id) return { ok: false, message: 'A conversa não é do WhatsApp.' };
        const inside = isInsideCustomerWindow(conversation.last_inbound_at);
        // Without buttons (unofficial channel, simulator) the person answers in words.
        const plain = (message.plainText && cleanOutgoingText(message.plainText)) || text;
        let sent: { id: string };
        // Set when only the approved template could leave: the conversation keeps its wording.
        let viaTemplate = false;
        let kept = text;
        const templateText = cleanOutgoingText(message.templateText ?? text) || text;
        try {
            if (conversation.is_simulated) sent = await simulatedProvider.sendText('', '', conversation.external_id, kept = plain);
            else {
                const line = await WhatsAppService.line(organizationId);
                if (!line) return { ok: false, message: 'O WhatsApp da organização não está conectado.' };
                if (inside || line.kind === 'evolution') sent = await WhatsAppService.sendTextOn(line, conversation.external_id, kept = line.kind === 'evolution' ? plain : text, message.button);
                else if (message.template) sent = await WhatsAppService.sendTemplateOn(line, conversation.external_id, message.template, kept = templateText);
                else return { ok: false, message: 'Já passaram 24 horas da última mensagem do contato e não há modelo aprovado configurado.' };
                viaTemplate = !inside && line.kind !== 'evolution';
            }
        } catch (error) {
            return { ok: false, message: describeWhatsAppError(error) };
        }
        await WhatsAppService.storeOutbound(organizationId, conversationId, 'agent', null, kept, sent.id, {
            automation: message.kind, ...(!conversation.is_simulated && !inside ? { template: message.template?.name } : {}),
        });
        return { ok: true, ...(viaTemplate ? { viaTemplate: true } : {}) };
    }

    /**
     * Finance explicitly sends an open Pix charge. The official Cloud API is
     * used only when the patient's reply window is open; otherwise we return
     * a reviewed wa.me draft instead of sending a non-template message.
     */
    static async sendPixCharge(organizationId: string, userId: string, chargeId: string, contactAuthorized: boolean, checkedConversation = false): Promise<
        | { ok: true; mode: 'crm' }
        | { ok: true; mode: 'manual'; url: string; notice: string; qrCodeDataUrl: string }
        | { ok: false; message: string }
    > {
        if (contactAuthorized !== true) return { ok: false, message: 'Confirme o número e a autorização do contato antes do envio.' };
        const db = createAdminClient();
        const { data: chargeData, error: chargeError } = await db.from('monthly_billing_charges')
            .select('id,patient_id,amount_cents,due_on,pix_payload,status,appointment_ids,whatsapp_notification_status,whatsapp_notification_detail')
            .eq('organization_id', organizationId).eq('id', chargeId).eq('status', 'open').maybeSingle();
        if (chargeError || !chargeData) return { ok: false, message: 'Esta cobrança não está aberta. Atualize as cobranças.' };
        const charge = chargeData as {
            id: unknown; patient_id: unknown; amount_cents: unknown; due_on: unknown;
            pix_payload: unknown; appointment_ids: unknown; status: unknown; whatsapp_notification_status: unknown; whatsapp_notification_detail: unknown;
        };
        if (typeof charge.id !== 'string' || charge.id !== chargeId
            || typeof charge.patient_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(charge.patient_id)
            || !Number.isSafeInteger(charge.amount_cents) || (charge.amount_cents as number) < 1
            || typeof charge.due_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(charge.due_on)
            || !Number.isFinite(Date.parse(`${charge.due_on}T00:00:00.000Z`))
            || typeof charge.pix_payload !== 'string' || charge.pix_payload.length < 40 || charge.pix_payload.length > 3000
            || !/^[\x20-\x7e]+$/.test(charge.pix_payload)
            || !Array.isArray(charge.appointment_ids) || charge.appointment_ids.length < 1 || charge.appointment_ids.length > 5000) {
            return { ok: false, message: 'Os dados desta cobrança estão inconsistentes. Peça a revisão financeira antes de enviar.' };
        }
        // Completed and in-flight sends cannot start another attempt.
        if (['sending', 'sent_manual', 'sent_automatic'].includes(charge.whatsapp_notification_status as string)) {
            return { ok: false, message: 'Esta cobrança já foi enviada ou está em envio. Confira a conversa antes de qualquer novo envio.' };
        }
        if (charge.whatsapp_notification_status === 'needs_review' && charge.whatsapp_notification_detail === 'manual_link_pending') {
            return { ok: false, message: 'Há um envio manual pendente. Confirme o envio ou informe que não foi enviado antes de continuar.' };
        }
        if (charge.whatsapp_notification_status === 'needs_review' && !checkedConversation) {
            return { ok: false, message: 'Confira a conversa e confirme que não há envio anterior antes de tentar novamente.' };
        }
        const paid = await WhatsAppService.chargeHasPaidSession(organizationId, charge.appointment_ids as string[]);
        if (paid === null) return { ok: false, message: 'Não foi possível conferir os pagamentos desta cobrança. Nenhuma mensagem foi enviada.' };
        if (paid) return { ok: false, message: 'Há consulta desta cobrança já marcada como paga. Confira com o Financeiro antes de enviar.' };
        const { data: leadData, error: leadError } = await db.from('leads')
            .select('id,contact_name,company,phone,mobile_phone')
            .eq('organization_id', organizationId).eq('id', charge.patient_id).maybeSingle();
        if (leadError || !leadData) return { ok: false, message: 'Não foi possível localizar o contato desta cobrança.' };
        const lead = leadData as {
            id: string; contact_name: string | null; company: string | null; phone: string | null; mobile_phone: string | null;
        };
        const patientName = lead.contact_name?.trim() || lead.company?.trim() || '';
        // The financial guardian, when enabled, is who is billed: their number, their consent, no fallback to the patient.
        let guardian: Awaited<ReturnType<typeof FinancialGuardianService.activeFor>>;
        try { guardian = await FinancialGuardianService.activeFor(organizationId, charge.patient_id); } catch {
            return { ok: false, message: 'Não foi possível conferir o responsável financeiro. Nenhuma mensagem foi enviada.' };
        }
        const name = guardian ? guardian.name : patientName;
        const contactPhone = guardian ? guardian.phone : normalizePhone(lead.mobile_phone || lead.phone);
        const recipient = guardian ? guardian.phone : [lead.mobile_phone, lead.phone]
            .map(whatsappDigits).find((value): value is string => Boolean(value && /^\d{10,20}$/.test(value))) ?? null;
        if (!recipient) {
            return { ok: false, message: guardian ? 'O responsável financeiro não tem um telefone válido para o WhatsApp.' : 'O cadastro não tem um telefone válido para o WhatsApp.' };
        }
        // Same recorded authorization as the automatic notice; the checkbox does not replace it.
        const { data: patientConsent, error: consentError } = guardian ? { data: null, error: null } : await db.from('patient_monthly_due_preferences')
            .select('whatsapp_billing_opt_in,whatsapp_billing_opt_in_phone')
            .eq('organization_id', organizationId).eq('lead_id', charge.patient_id).maybeSingle();
        if (consentError) return { ok: false, message: 'Não foi possível conferir a autorização do paciente. Nenhuma mensagem foi enviada.' };
        const consent = guardian
            ? { whatsapp_billing_opt_in: guardian.optedIn, whatsapp_billing_opt_in_phone: guardian.optInPhone }
            : patientConsent as { whatsapp_billing_opt_in: boolean; whatsapp_billing_opt_in_phone: string | null } | null;
        if (consent?.whatsapp_billing_opt_in !== true) {
            return { ok: false, message: guardian ? 'Antes de enviar, registre a autorização do responsável financeiro na ficha do paciente.' : 'Antes de enviar, registre em “Cobranças por WhatsApp” a autorização do paciente.' };
        }
        if (consent.whatsapp_billing_opt_in_phone !== recipient) {
            return { ok: false, message: 'O telefone mudou desde a autorização. Confirme a autorização para o número atual antes de enviar.' };
        }
        const amount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format((charge.amount_cents as number) / 100);
        const due = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'long' })
            .format(new Date(`${charge.due_on}T12:00:00.000Z`));
        const body = [
            `Olá, ${firstNameOf(name) || 'tudo bem'}!`,
            `Segue o Pix de ${charge.appointment_ids.length} consulta(s)${guardian && firstNameOf(patientName) ? ` de ${firstNameOf(patientName)}` : ''}, no valor de ${amount}, com vencimento em ${due}.`,
            'Pix copia e cola:',
            charge.pix_payload,
            'Depois do pagamento, envie o comprovante nesta conversa. O Financeiro vai conferir o crédito no banco; o envio não confirma pagamento.',
        ].join('\n\n');
        if (body.length > WHATSAPP_LIMITS.text) return { ok: false, message: 'A mensagem desta cobrança excede o limite do WhatsApp.' };

        const qrCodeDataUrl = await QRCode.toDataURL(charge.pix_payload, { errorCorrectionLevel: 'M', margin: 1, width: 256 }).catch(() => null);
        if (!qrCodeDataUrl) return { ok: false, message: 'Não foi possível preparar o QR. Nenhuma mensagem foi enviada.' };
        if (body.length > 1024) return { ok: false, message: 'O texto excede o limite da legenda da imagem. Peça a revisão financeira antes de enviar.' };

        const recordManualPending = async (phone: string, notice: string) => {
            const { data: recorded, error: deliveryError } = await db.rpc('begin_charge_manual_delivery', {
                p_org: organizationId, p_charge: chargeId, p_actor: userId, p_phone: phone, p_checked: checkedConversation,
            });
            if (deliveryError || recorded !== true) {
                return { ok: false as const, message: 'Já existe uma tentativa pendente ou a cobrança não pode iniciar um envio manual. Atualize e confira a cobrança.' };
            }
            return { ok: true as const, mode: 'manual' as const,
                url: `https://wa.me/${phone}?text=${encodeURIComponent(body)}`, notice, qrCodeDataUrl };
        };

        const manualLink = (phone: string | null, notice: string) => phone && /^\d{10,20}$/.test(phone)
            ? recordManualPending(phone, notice) : Promise.resolve(null);

        let line: WhatsAppLine | null;
        try { line = await WhatsAppService.line(organizationId); } catch {
            return { ok: false, message: 'Não foi possível verificar a conexão do WhatsApp.' };
        }
        if (!line) {
            return await manualLink(recipient, 'O WhatsApp do CRM não está conectado. Baixe o QR, confira a mensagem e confirme o envio manual depois de enviá-la.')
                ?? { ok: false, message: 'O contato não tem um telefone válido para o WhatsApp.' };
        }

        const channel = line.kind === 'evolution' ? EVOLUTION_CHANNEL : 'whatsapp';
        const { data: conversationRows, error: conversationError } = await db.from('omnichannel_conversations')
            .select(CONVERSATION).eq('organization_id', organizationId).eq('lead_id', lead.id).eq('channel', channel)
            .order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(20);
        if (conversationError || !Array.isArray(conversationRows)) {
            return { ok: false, message: 'Não foi possível localizar a conversa do contato no WhatsApp.' };
        }

        const rows = conversationRows as ConversationRow[];
        let conversation = rows.find((row) => !row.is_simulated && typeof row.external_id === 'string'
            && /^\d{6,20}$/.test(row.external_id)
            && whatsappNumbersMatch(row.external_id, recipient)
            && (line?.kind === 'evolution' || isInsideCustomerWindow(row.last_inbound_at))) ?? null;

        if (!conversation && line.kind === 'evolution' && recipient) {
            if (!isTestNumberAllowed(recipient, line.evolution.allowed ?? [])) {
                return { ok: false, message: 'Modo de teste ligado: este número não está na lista autorizada em Configurações → Canais.' };
            }
            const existing = await db.from('omnichannel_conversations').select(CONVERSATION)
                .eq('organization_id', organizationId).eq('channel', channel).eq('external_id', recipient).maybeSingle();
            if (existing.error) return { ok: false, message: 'Não foi possível conferir se o número já está ligado a uma conversa.' };
            if (existing.data) {
                const row = existing.data as ConversationRow;
                if (row.lead_id !== lead.id || row.is_simulated) {
                    return { ok: false, message: 'Este número já está ligado a outra conversa. Confira o cadastro antes de enviar.' };
                }
                conversation = row;
            } else {
                const created = await db.from('omnichannel_conversations').insert([{
                    organization_id: organizationId, channel, external_id: recipient, lead_id: lead.id,
                    contact_name: name, contact_phone: contactPhone || recipient,
                    handled_by: 'human', assigned_to: userId, status: 'active', unread_count: 0, is_simulated: false,
                    last_message_at: new Date().toISOString(), last_inbound_at: null,
                }]).select(CONVERSATION).single();
                if (created.error || !created.data) {
                    return { ok: false, message: 'Não foi possível abrir a conversa para registrar o envio.' };
                }
                conversation = created.data as ConversationRow;
            }
        }

        if (!conversation || !conversation.external_id) {
            return await manualLink(recipient, 'A API do WhatsApp não pode iniciar esta mensagem agora. Baixe o QR e confira o contato para enviar pelo WhatsApp aberto.')
                ?? { ok: false, message: 'O contato não tem um telefone válido para o WhatsApp.' };
        }
        if (line.kind === 'cloud' && !isInsideCustomerWindow(conversation.last_inbound_at)) {
            return await manualLink(recipient || whatsappDigits(conversation.external_id),
                'A janela de 24 horas da API oficial terminou. Baixe o QR e confirme o envio manual depois de enviar a mensagem preparada.')
                ?? { ok: false, message: 'O contato não tem um telefone válido para o WhatsApp.' };
        }

        const { data: previous, error: previousError } = await db.from('omnichannel_messages').select('id')
            .eq('organization_id', organizationId).eq('direction', 'outbound')
            .contains('metadata', { monthly_pix_charge_id: chargeId }).limit(1).maybeSingle();
        if (previousError) return { ok: false, message: 'Não foi possível conferir se esta cobrança já foi enviada.' };
        if (previous) return { ok: false, message: 'Esta cobrança já foi enviada pela API. Confira a conversa antes de qualquer novo envio.' };

        const attemptAt = new Date().toISOString();
        const { data: claim, error: claimError } = await db.from('monthly_billing_charges').update({
            whatsapp_notification_status: 'sending', whatsapp_notification_attempted_at: attemptAt, whatsapp_notification_detail: null,
        }).eq('id', chargeId).eq('organization_id', organizationId).eq('status', 'open')
            .in('whatsapp_notification_status', checkedConversation
                ? ['not_queued', 'pending', 'needs_review', 'suppressed'] : ['not_queued', 'pending', 'suppressed'])
            .or('whatsapp_notification_detail.is.null,whatsapp_notification_detail.neq.manual_link_pending')
            .select('id').maybeSingle();
        if (claimError || !claim) return { ok: false, message: 'Já existe um envio em andamento ou esta cobrança precisa ser atualizada. Confira o relatório antes de tentar novamente.' };

        let sent: { id: string };
        try { sent = await WhatsAppService.sendImageOn(line, conversation.external_id, qrCodeDataUrl, body); } catch (error) {
            await db.from('monthly_billing_charges').update({ whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'manual_send_failed_check_conversation' })
                .eq('id', chargeId).eq('organization_id', organizationId).eq('whatsapp_notification_status', 'sending');
            return { ok: false, message: `${describeWhatsAppError(error)} Confira a conversa antes de tentar novamente.` };
        }
        try {
            await WhatsAppService.storeOutbound(organizationId, conversation.id, 'human', userId, body, sent.id, {
                monthly_pix_charge_id: chargeId, automation: 'monthly_pix_charge',
                pix_qr_media: true, pix_qr_caption: true,
                contact_authorization_confirmed_by: userId, contact_authorization_confirmed_at: new Date().toISOString(),
            });
            const { error: sentStateError } = await db.from('monthly_billing_charges').update({
                whatsapp_notification_status: 'sent_manual',
                whatsapp_notification_attempted_at: new Date().toISOString(),
                whatsapp_notification_sent_at: new Date().toISOString(),
                whatsapp_notification_message_id: sent.id,
                whatsapp_notification_detail: null,
            }).eq('id', chargeId).eq('organization_id', organizationId).eq('status', 'open');
            if (sentStateError) throw new Error('WHATSAPP_CHARGE_STATE_SAVE_FAILED');
            await db.from('omnichannel_conversations').update({ handled_by: 'human', status: 'active', closed_at: null })
                .eq('id', conversation.id).eq('organization_id', organizationId);
        } catch {
            await db.from('monthly_billing_charges').update({ whatsapp_notification_status: 'needs_review', whatsapp_notification_detail: 'manual_send_state_uncertain' })
                .eq('id', chargeId).eq('organization_id', organizationId).eq('whatsapp_notification_status', 'sending');
            return { ok: false, message: 'O WhatsApp pode ter enviado a mensagem, mas o CRM não conseguiu registrá-la. Confira a conversa antes de tentar novamente.' };
        }
        return { ok: true, mode: 'crm' };
    }

    /**
     * A consultation can be marked paid on the agenda while its charge stays
     * open; such a charge is never sent. NULL when it could not be checked.
     */
    private static async chargeHasPaidSession(organizationId: string, appointmentIds: string[]): Promise<boolean | null> {
        const db = createAdminClient();
        for (let index = 0; index < appointmentIds.length; index += 200) {
            const { data, error } = await db.from('appointments').select('id').eq('organization_id', organizationId)
                .eq('payment_status', 'paid').in('id', appointmentIds.slice(index, index + 200)).limit(1);
            if (error || !Array.isArray(data)) return null;
            if (data.length) return true;
        }
        return false;
    }

    /** Explicit operator acknowledgement closes a manual delivery task, never its payment. */
    static async confirmManualPixDelivery(organizationId: string, userId: string, chargeId: string): Promise<boolean> {
        const db = createAdminClient();
        const result = await db.rpc('resolve_charge_manual_delivery', {
            p_org: organizationId, p_charge: chargeId, p_actor: userId, p_sent: true,
        });
        return !result.error && result.data === true;
    }

    static async cancelManualPixDelivery(organizationId: string, userId: string, chargeId: string): Promise<boolean> {
        const db = createAdminClient();
        const { data, error } = await db.rpc('resolve_charge_manual_delivery', {
            p_org: organizationId, p_charge: chargeId, p_actor: userId, p_sent: false,
        });
        return !error && data === true;
    }

    /** Automated delivery is limited to newly issued charges with recorded patient consent. */
    static async sendAutomaticMonthlyPixCharge(organizationId: string, chargeId: string, templateName: string | null, templateLanguage: string): Promise<
        | { ok: true; externalId: string; mode: 'text' | 'template' }
        | { ok: false; code: string }
    > {
        const db = createAdminClient();
        const { data: chargeData, error: chargeError } = await db.from('monthly_billing_charges')
            .select('id,patient_id,amount_cents,due_on,pix_payload,status,appointment_ids,created_via,whatsapp_notification_status')
            .eq('organization_id', organizationId).eq('id', chargeId).maybeSingle();
        if (chargeError || !chargeData) return { ok: false, code: 'charge_unavailable' };
        const charge = chargeData as {
            id: string; patient_id: string; amount_cents: number; due_on: string; pix_payload: string;
            status: string; appointment_ids: string[]; created_via: string; whatsapp_notification_status: string;
        };
        if (charge.status !== 'open' || charge.created_via !== 'automatic' || charge.whatsapp_notification_status !== 'sending'
            || !Number.isSafeInteger(charge.amount_cents) || charge.amount_cents < 1
            || !/^\d{4}-\d{2}-\d{2}$/.test(charge.due_on) || !Number.isFinite(Date.parse(`${charge.due_on}T00:00:00.000Z`))
            || typeof charge.pix_payload !== 'string' || charge.pix_payload.length < 40 || charge.pix_payload.length > 512
            || !/^[\x20-\x7e]+$/.test(charge.pix_payload)
            || !Array.isArray(charge.appointment_ids) || charge.appointment_ids.length < 1 || charge.appointment_ids.length > 5000) {
            return { ok: false, code: 'charge_invalid_or_not_open' };
        }

        const [{ data: leadData, error: leadError }, { data: consent, error: consentError }] = await Promise.all([
            db.from('leads').select('id,contact_name,company,phone,mobile_phone')
                .eq('organization_id', organizationId).eq('id', charge.patient_id).maybeSingle(),
            db.from('patient_monthly_due_preferences')
                .select('whatsapp_billing_opt_in,whatsapp_billing_opt_in_phone')
                .eq('organization_id', organizationId).eq('lead_id', charge.patient_id).maybeSingle(),
        ]);
        if (leadError || !leadData || consentError) return { ok: false, code: 'patient_or_consent_unavailable' };
        const lead = leadData as { id: string; contact_name: string | null; company: string | null; phone: string | null; mobile_phone: string | null };
        let guardian: Awaited<ReturnType<typeof FinancialGuardianService.activeFor>>;
        try { guardian = await FinancialGuardianService.activeFor(organizationId, charge.patient_id); } catch { return { ok: false, code: 'guardian_unavailable' }; }
        const recipient = guardian ? guardian.phone : [lead.mobile_phone, lead.phone].map(whatsappDigits)
            .find((value): value is string => Boolean(value && /^\d{10,20}$/.test(value))) ?? null;
        if (!recipient) return { ok: false, code: 'phone_missing' };
        if ((guardian ? guardian.optedIn : consent?.whatsapp_billing_opt_in) !== true) return { ok: false, code: 'consent_missing_or_revoked' };
        if ((guardian ? guardian.optInPhone : consent?.whatsapp_billing_opt_in_phone) !== recipient) return { ok: false, code: 'phone_changed_since_consent' };

        let line: WhatsAppLine | null;
        try { line = await WhatsAppService.line(organizationId); } catch { return { ok: false, code: 'whatsapp_line_unavailable' }; }
        if (!line) return { ok: false, code: 'whatsapp_not_connected' };
        if (line.kind === 'evolution' && !isTestNumberAllowed(recipient, line.evolution.allowed ?? [])) {
            return { ok: false, code: 'number_not_allowed_by_evolution_test_mode' };
        }

        const channel = line.kind === 'evolution' ? EVOLUTION_CHANNEL : 'whatsapp';
        const { data: conversationRows, error: conversationError } = await db.from('omnichannel_conversations')
            .select(CONVERSATION).eq('organization_id', organizationId).eq('lead_id', lead.id).eq('channel', channel)
            .order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(20);
        if (conversationError || !Array.isArray(conversationRows)) return { ok: false, code: 'conversation_lookup_failed' };
        const rows = conversationRows as ConversationRow[];
        const matching = rows.filter((row) => !row.is_simulated && typeof row.external_id === 'string'
            && /^\d{6,20}$/.test(row.external_id) && whatsappNumbersMatch(row.external_id, recipient));
        const inside = line.kind === 'cloud'
            ? matching.find((row) => isInsideCustomerWindow(row.last_inbound_at)) ?? null
            : null;
        const existing = inside ?? matching[0] ?? null;
        if (line.kind === 'cloud' && !inside && !templateName) return { ok: false, code: 'approved_template_required_outside_24h' };

        const patientName = lead.contact_name?.trim() || lead.company?.trim() || '';
        const name = guardian ? guardian.name : patientName;
        const amount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(charge.amount_cents / 100);
        const due = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'long' })
            .format(new Date(`${charge.due_on}T12:00:00.000Z`));
        const body = [
            `Olá, ${firstNameOf(name) || 'tudo bem'}!`,
            `Segue o Pix referente a ${charge.appointment_ids.length} consulta(s)${guardian && firstNameOf(patientName) ? ` de ${firstNameOf(patientName)}` : ''}, no valor de ${amount}, com vencimento em ${due}.`,
            'Pix copia e cola:', charge.pix_payload,
            'Após o pagamento, envie a imagem ou o PDF do comprovante com a palavra COMPROVANTE na legenda. A equipe financeira vai conferir o crédito no banco.',
        ].join('\n\n');
        if (body.length > WHATSAPP_LIMITS.text) return { ok: false, code: 'message_too_long' };

        const { data: previous, error: previousError } = await db.from('omnichannel_messages').select('id')
            .eq('organization_id', organizationId).eq('direction', 'outbound')
            .contains('metadata', { monthly_pix_charge_id: chargeId }).limit(1).maybeSingle();
        if (previousError) return { ok: false, code: 'duplicate_check_failed' };
        if (previous) return { ok: false, code: 'charge_message_already_exists' };

        const paid = await WhatsAppService.chargeHasPaidSession(organizationId, charge.appointment_ids);
        if (paid === null) return { ok: false, code: 'payment_check_failed' };
        if (paid) return { ok: false, code: 'charge_has_paid_sessions' };

        let conversation = existing;
        if (!conversation) {
            const created = await db.from('omnichannel_conversations').insert([{
                organization_id: organizationId, channel, external_id: recipient, lead_id: lead.id,
                contact_name: name, contact_phone: (guardian ? null : normalizePhone(lead.mobile_phone || lead.phone)) || recipient,
                handled_by: 'agent', assigned_to: null, status: 'active', unread_count: 0, is_simulated: false,
                last_message_at: new Date().toISOString(), last_inbound_at: null,
            }]).select(CONVERSATION).single();
            if (created.error || !created.data) return { ok: false, code: 'conversation_create_failed' };
            conversation = created.data as ConversationRow;
        }
        if (!conversation.external_id) return { ok: false, code: 'conversation_recipient_missing' };

        let sent: { id: string; waId?: string | null };
        let mode: 'text' | 'template' = 'text';
        try {
            if (line.kind === 'evolution' || inside) sent = await WhatsAppService.sendTextOn(line, conversation.external_id, body);
            else {
                mode = 'template';
                sent = await WhatsAppService.sendTemplateOn(line, conversation.external_id, {
                    name: templateName!, language: templateLanguage,
                    values: [firstNameOf(name) || 'Paciente', String(charge.appointment_ids.length), amount, due, charge.pix_payload],
                }, body);
            }
        } catch { return { ok: false, code: 'provider_send_failed_check_conversation' }; }

        try {
            await WhatsAppService.storeOutbound(organizationId, conversation.id, 'agent', null, body, sent.id, {
                monthly_pix_charge_id: chargeId,
                automation: 'monthly_pix_charge',
                delivery_mode: mode,
                ...(mode === 'template' ? { template: templateName } : {}),
                contact_authorization_confirmed_at: new Date().toISOString(),
            });
        } catch { return { ok: false, code: 'provider_may_have_sent_check_conversation' }; }
        return { ok: true, externalId: sent.id, mode };
    }

    /**
     * A billing message other than the Pix charge itself (due-date reminder, statement). It goes only to
     * who is billed, with their recorded authorization for the current number. Outside the 24-hour window
     * of the official API it needs an approved template.
     */
    static async sendBillingMessage(organizationId: string, patientId: string, compose: (contact: BillingContact) => BillingMessage,
        sender: { userId: string | null; metadata: Record<string, unknown> }): Promise<BillingSendResult> {
        const refused = (code: BillingSendCode, manual?: { phone: string; text: string }): BillingSendResult =>
            ({ ok: false, code, attempted: false, ...(manual ? { manual } : {}) });
        const db = createAdminClient();
        const { data: leadData, error: leadError } = await db.from('leads').select('id,contact_name,company,phone,mobile_phone')
            .eq('organization_id', organizationId).eq('id', patientId).maybeSingle();
        if (leadError || !leadData) return refused('patient_unavailable');
        const lead = leadData as { id: string; contact_name: string | null; company: string | null; phone: string | null; mobile_phone: string | null };
        let guardian: Awaited<ReturnType<typeof FinancialGuardianService.activeFor>>;
        try { guardian = await FinancialGuardianService.activeFor(organizationId, patientId); } catch { return refused('patient_unavailable'); }
        const recipient = guardian ? guardian.phone : [lead.mobile_phone, lead.phone].map(whatsappDigits)
            .find((value): value is string => Boolean(value && /^\d{10,20}$/.test(value))) ?? null;
        if (!recipient) return refused('phone_missing');
        const { data: consent, error: consentError } = guardian
            ? { data: { whatsapp_billing_opt_in: guardian.optedIn, whatsapp_billing_opt_in_phone: guardian.optInPhone }, error: null }
            : await db.from('patient_monthly_due_preferences').select('whatsapp_billing_opt_in,whatsapp_billing_opt_in_phone')
                .eq('organization_id', organizationId).eq('lead_id', patientId).maybeSingle();
        if (consentError) return refused('patient_unavailable');
        const given = consent as { whatsapp_billing_opt_in: boolean; whatsapp_billing_opt_in_phone: string | null } | null;
        if (given?.whatsapp_billing_opt_in !== true) return refused('consent_missing_or_revoked');
        if (given.whatsapp_billing_opt_in_phone !== recipient) return refused('phone_changed_since_consent');

        const patientName = lead.contact_name?.trim() || lead.company?.trim() || '';
        const name = guardian ? guardian.name : patientName;
        const message = compose({ name, patientName, forGuardian: Boolean(guardian) });
        const text = cleanOutgoingText(message.text);
        if (!text || text.length > WHATSAPP_LIMITS.text) return refused('message_too_long');
        const manual = { phone: recipient, text };

        let line: WhatsAppLine | null;
        try { line = await WhatsAppService.line(organizationId); } catch { return refused('whatsapp_unavailable', manual); }
        if (!line) return refused('whatsapp_not_connected', manual);
        if (line.kind === 'evolution' && !isTestNumberAllowed(recipient, line.evolution.allowed ?? [])) return refused('number_not_allowed_by_test_mode');

        const channel = line.kind === 'evolution' ? EVOLUTION_CHANNEL : 'whatsapp';
        const { data: conversationRows, error: conversationError } = await db.from('omnichannel_conversations')
            .select(CONVERSATION).eq('organization_id', organizationId).eq('lead_id', lead.id).eq('channel', channel)
            .order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(20);
        if (conversationError || !Array.isArray(conversationRows)) return refused('conversation_unavailable', manual);
        const matching = (conversationRows as ConversationRow[]).filter((row) => !row.is_simulated && typeof row.external_id === 'string'
            && /^\d{6,20}$/.test(row.external_id) && whatsappNumbersMatch(row.external_id, recipient));
        const inside = line.kind === 'cloud' ? matching.find((row) => isInsideCustomerWindow(row.last_inbound_at)) ?? null : null;
        const useTemplate = line.kind === 'cloud' && !inside;
        if (useTemplate && !message.template) return refused('approved_template_required_outside_24h', manual);

        let conversation = inside ?? matching[0] ?? null;
        if (!conversation) {
            const created = await db.from('omnichannel_conversations').insert([{
                organization_id: organizationId, channel, external_id: recipient, lead_id: lead.id,
                contact_name: name, contact_phone: (guardian ? null : normalizePhone(lead.mobile_phone || lead.phone)) || recipient,
                handled_by: sender.userId ? 'human' : 'agent', assigned_to: sender.userId, status: 'active', unread_count: 0, is_simulated: false,
                last_message_at: new Date().toISOString(), last_inbound_at: null,
            }]).select(CONVERSATION).single();
            // The number may already belong to another patient's conversation (siblings of one guardian).
            if (created.error || !created.data) return refused('conversation_unavailable', manual);
            conversation = created.data as ConversationRow;
        }
        if (!conversation.external_id) return refused('conversation_unavailable');

        let sent: { id: string };
        try {
            sent = useTemplate
                ? await WhatsAppService.sendTemplateOn(line, conversation.external_id, message.template!, text)
                : await WhatsAppService.sendTextOn(line, conversation.external_id, text);
        } catch {
            return { ok: false, code: 'provider_send_failed', attempted: true };
        }
        try {
            await WhatsAppService.storeOutbound(organizationId, conversation.id, sender.userId ? 'human' : 'agent', sender.userId, text, sent.id, {
                ...sender.metadata, ...(useTemplate ? { template: message.template!.name } : {}),
            });
        } catch {
            return { ok: false, code: 'provider_send_failed', attempted: true };
        }
        return { ok: true, mode: useTemplate ? 'template' : 'text' };
    }

    static async handToTeam(organizationId: string, conversationId: string, reason: string) {
        const supabase = createAdminClient();
        await supabase.from('omnichannel_conversations').update({ handled_by: 'human', status: 'pending' })
            .eq('id', conversationId).eq('organization_id', organizationId);
        await WhatsAppService.systemLine(organizationId, conversationId, reason);
        await AlertService.syncConversation(organizationId, conversationId).catch(() => undefined);
    }

    /**
     * When the team hands a conversation back, the assistant answers what the
     * contact wrote and nobody answered yet, only within the last 24 hours
     * (older questions stay with the team, and WhatsApp would refuse the
     * reply outside its window anyway). agentReply skips when the last
     * message is not from the contact.
     */
    static async answerPending(organizationId: string, conversationId: string, now = Date.now()): Promise<'replied' | 'handed_over' | 'skipped'> {
        const conversation = await WhatsAppService.conversation(organizationId, conversationId);
        if (conversation.handled_by === 'human' || conversation.status === 'closed' || !conversation.last_inbound_at) return 'skipped';
        if (now - Date.parse(conversation.last_inbound_at) > 24 * 3_600_000) return 'skipped';
        return WhatsAppService.agentReply(organizationId, conversationId);
    }

    /**
     * The assistant answers the latest contact message when it holds the
     * conversation. It hands over when it decides to, and when it cannot
     * answer (no AI key, provider error), so the contact is never left alone.
     */
    static async agentReply(organizationId: string, conversationId: string): Promise<'replied' | 'handed_over' | 'skipped'> {
        const conversation = await WhatsAppService.conversation(organizationId, conversationId);
        if (conversation.handled_by === 'human' || conversation.status === 'closed') return 'skipped';
        const supabase = createAdminClient();
        const { data } = await supabase.from('omnichannel_messages').select('sender_type,content,created_at')
            .eq('organization_id', organizationId).eq('conversation_id', conversationId)
            .order('created_at', { ascending: false }).limit(40);
        const rows = ((data || []) as { sender_type: string; content: string | null; created_at: string }[]).reverse();
        const history = agentConversation(rows.map((row) => ({ senderType: row.sender_type, content: row.content || '' })));
        if (!history) return 'skipped';
        if (agentRepliesInLastHour(rows.map((row) => ({ senderType: row.sender_type, createdAt: row.created_at }))) >= AGENT_REPLIES_PER_HOUR) {
            await WhatsAppService.handToTeam(organizationId, conversationId, 'O assistente chegou ao limite de respostas por hora nesta conversa e passou para a equipe.');
            return 'handed_over';
        }

        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const [settings, org, documents, scheduling, payment, policyNames] = await Promise.all([
            SettingsService.getServiceAgentSettings(organizationId, funnel.preset === 'psychology_clinic'),
            SettingsService.getOrgSettings(organizationId).catch(() => null),
            ServiceAgentDocumentService.enabledContents(organizationId),
            SchedulingService.settings(organizationId),
            PaymentService.settings(organizationId).catch(() => null),
            PaymentService.policyNames(organizationId).catch(() => undefined),
        ]);
        const schedulingTools = SchedulingService.agentTools(organizationId, scheduling, { id: conversation.id, leadId: conversation.lead_id, isSimulated: conversation.is_simulated });
        // The organization's Fluxo de atendimento, when one is on for this person: it adds the current step and its recording tool.
        const flow = await ServiceFlowService.prepare(organizationId, { id: conversation.id, leadId: conversation.lead_id }, { agent: settings, scheduling, schedulingTools })
            .catch(() => null);
        // Remarcar e cancelar pelo assistente, when the clinic turned it on (Agente de IA, Diretrizes).
        const changes = AppointmentChangeService.agentTools(organizationId, { id: conversation.id, leadId: conversation.lead_id, isSimulated: conversation.is_simulated },
            { mode: settings.appointmentChanges, scheduling, payment });
        const tools = mergeAgentTools(flow?.tools ?? schedulingTools, changes?.tools);
        const instructions = buildServiceAgentInstructions(settings, (org as { name?: string } | null)?.name || '', documents)
            + '\n\n' + whatsappAgentNote(schedulingTools ? schedulingAgentNote(scheduling) : null, { ongoing: isOngoingAgentConversation(history) })
            + (flow ? `\n${flow.note}` : '')
            + (payment && policyNames !== undefined ? `\n${paymentAgentNote(payment, policyNames)}` : '')
            + (changes?.note ? `\n${changes.note}` : '');
        const answer = await ServiceAgentLlmService.reply(organizationId, instructions, history, tools ?? undefined);
        if (!answer.ok) {
            await WhatsAppService.handToTeam(organizationId, conversationId, `O assistente não conseguiu responder (${answer.message}) e passou a conversa para a equipe.`);
            return 'handed_over';
        }
        const { text, handoff } = splitAgentReply(answer.text);
        if (text) {
            try {
                const sent = await WhatsAppService.deliver(organizationId, conversation, cleanOutgoingText(text));
                await WhatsAppService.storeOutbound(organizationId, conversationId, 'agent', null, cleanOutgoingText(text), sent.id);
            } catch {
                await WhatsAppService.handToTeam(organizationId, conversationId, 'A resposta do assistente não pôde ser enviada. A conversa passou para a equipe.');
                return 'handed_over';
            }
        }
        if (text) await WhatsAppService.markAnswered(organizationId, conversation.lead_id, { type: 'agent' }).catch(() => undefined);
        const flowHandoff = [flow?.handoffNote(), changes?.handoffNote()].filter(Boolean).join(' ') || null;
        if (handoff || flowHandoff) {
            await WhatsAppService.handToTeam(organizationId, conversationId, flowHandoff
                ? `O assistente passou a conversa para a equipe: ${flowHandoff}`
                : 'O assistente passou a conversa para a equipe.');
            return 'handed_over';
        }
        return 'replied';
    }

    static async firstContactSettings(organizationId: string) {
        const supabase = createAdminClient();
        const { data } = await supabase.from('app_settings').select('value')
            .eq('key', WHATSAPP_FIRST_CONTACT_KEY).eq('organization_id', organizationId).maybeSingle();
        return sanitizeFirstContactSettings((data as { value: unknown } | null)?.value ?? null);
    }

    /**
     * Picks a conversation up again after the 24-hour window closed, with the
     * same approved template as the first message to a lead registered by
     * hand. The team takes the conversation (the assistant pauses). Simulated
     * conversations never leave the CRM.
     */
    static async resumeConversation(organizationId: string, conversationId: string, userId: string):
        Promise<{ ok: true; id: string; createdAt: string; text: string } | { ok: false; message: string }> {
        const conversation = await WhatsAppService.conversation(organizationId, conversationId);
        if (conversation.channel !== 'whatsapp' || !conversation.external_id) return { ok: false, message: 'Esta conversa não é do WhatsApp.' };
        if (isInsideCustomerWindow(conversation.last_inbound_at)) return { ok: false, message: 'O contato escreveu nas últimas 24 horas: responda normalmente.' };
        const settings = await WhatsAppService.firstContactSettings(organizationId);
        const line = conversation.is_simulated ? null : await WhatsAppService.line(organizationId);
        if (line?.kind === 'evolution' ? !settings.text : !settings.templateName) return { ok: false, message: 'Falta o modelo aprovado. Um administrador configura em Configurações, Canais, Primeira mensagem.' };
        const supabase = createAdminClient();
        const { data: named } = await supabase.from('omnichannel_conversations').select('contact_name')
            .eq('id', conversationId).eq('organization_id', organizationId).maybeSingle();
        const name = (named as { contact_name: string | null } | null)?.contact_name?.replace(/\s*\(simulado\)$/, '') ?? null;
        const values = settings.withName ? [firstNameOf(name)] : [];
        let sent: { id: string };
        try {
            if (conversation.is_simulated) sent = await simulatedProvider.sendText('', '', conversation.external_id, firstContactText(settings, name));
            else {
                if (!line) return { ok: false, message: 'O WhatsApp da organização não está conectado. Veja em Configurações, Canais.' };
                sent = await WhatsAppService.sendTemplateOn(line, conversation.external_id, {
                    name: settings.templateName || '', language: settings.templateLanguage, values,
                }, firstContactText(settings, name));
            }
        } catch (error) {
            return { ok: false, message: describeWhatsAppError(error) };
        }
        await supabase.from('omnichannel_conversations').update({ handled_by: 'human', status: 'active' })
            .eq('id', conversationId).eq('organization_id', organizationId);
        await supabase.from('omnichannel_conversations').update({ assigned_to: userId })
            .eq('id', conversationId).eq('organization_id', organizationId).is('assigned_to', null);
        const text = firstContactText(settings, name);
        const stored = await WhatsAppService.storeOutbound(organizationId, conversationId, 'human', userId, text, sent.id, { template: settings.templateName, automation: 'resume' });
        await WhatsAppService.markAnswered(organizationId, conversation.lead_id, { type: 'user', userId }).catch(() => undefined);
        return { ok: true, id: stored.id, createdAt: stored.created_at, text };
    }

    /**
     * The team writes first to a lead who never wrote (registered by hand).
     * WhatsApp only takes an approved template here, so the organization's
     * first-contact template goes out; the conversation opens with the team
     * (the assistant stays quiet) and the contact's answer lands in it.
     */
    static async startConversation(organizationId: string, leadId: string, userId: string):
        Promise<{ ok: true; conversationId: string } | { ok: false; message: string; conversationId?: string }> {
        const supabase = createAdminClient();
        const { data: lead } = await supabase.from('leads').select('id,contact_name,company,phone,mobile_phone')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        const row = lead as { id: string; contact_name: string | null; company: string | null; phone: string | null; mobile_phone: string | null } | null;
        if (!row) return { ok: false, message: 'Lead não encontrado.' };
        const { data: existing } = await supabase.from('omnichannel_conversations').select('id')
            .eq('organization_id', organizationId).eq('lead_id', leadId).limit(1).maybeSingle();
        if (existing) return { ok: true, conversationId: (existing as { id: string }).id };

        const to = whatsappDigits(row.mobile_phone || row.phone);
        if (!to) return { ok: false, message: 'O lead não tem um telefone válido para o WhatsApp.' };
        const taken = await WhatsAppService.conversationFor(organizationId, to);
        if (taken) return { ok: false, message: 'Este número já tem uma conversa na central, ligada a outro lead.', conversationId: taken.id };

        const settings = await WhatsAppService.firstContactSettings(organizationId);
        const line = await WhatsAppService.line(organizationId);
        if (line?.kind === 'evolution' ? !settings.text : !settings.templateName) return { ok: false, message: 'Falta o modelo de primeira mensagem. Um administrador configura em Configurações, Canais.' };
        if (!line) return { ok: false, message: 'O WhatsApp da organização não está conectado. Veja em Configurações, Canais.' };

        const name = row.contact_name || row.company;
        let sent: { id: string; waId?: string | null };
        try {
            sent = await WhatsAppService.sendTemplateOn(line, to, {
                name: settings.templateName || '', language: settings.templateLanguage, values: settings.withName ? [firstNameOf(name)] : [],
            }, firstContactText(settings, name));
        } catch (error) {
            return { ok: false, message: describeWhatsAppError(error) };
        }

        const externalId = sent.waId || to;
        const now = new Date().toISOString();
        const { data: created, error } = await supabase.from('omnichannel_conversations').insert([{
            organization_id: organizationId, channel: 'whatsapp', external_id: externalId, lead_id: leadId,
            contact_name: name, contact_phone: normalizePhone(phoneFromWaId(externalId)) || row.phone,
            handled_by: 'human', assigned_to: userId, status: 'active', unread_count: 0, is_simulated: false,
            last_message_at: now, last_inbound_at: null,
        }]).select('id').single();
        let conversationId = (created as { id: string } | null)?.id ?? null;
        if (error || !conversationId) {
            // The contact wrote at the same moment and opened it.
            conversationId = (await WhatsAppService.conversationFor(organizationId, externalId))?.id ?? null;
            if (!conversationId) return { ok: false, message: 'A mensagem foi enviada, mas a conversa não foi registrada.' };
        }
        await WhatsAppService.storeOutbound(organizationId, conversationId, 'human', userId, firstContactText(settings, name), sent.id, { template: settings.templateName });
        await WhatsAppService.markAnswered(organizationId, leadId, { type: 'user', userId }).catch(() => undefined);
        return { ok: true, conversationId };
    }

    /** One real request to Meta with the saved token: reads the number's name. */
    static async testConnection(organizationId: string) {
        const row = await ChannelConnectionService.row(organizationId, 'whatsapp');
        const { accessToken } = row ? ChannelConnectionService.secrets(row) : { accessToken: null };
        if (!row?.external_id || !accessToken) return { ok: false, message: 'Salve o ID do número e o token antes de testar.' };
        let result: { ok: boolean; message: string; displayName?: string | null };
        try {
            const number = await cloudApiProvider.fetchNumber(row.external_id, accessToken);
            result = { ok: true, message: 'Conexão funcionando.', displayName: [number.verifiedName, number.displayPhone].filter(Boolean).join(' · ') || null };
        } catch (error) {
            result = { ok: false, message: describeWhatsAppError(error) };
        }
        await ChannelConnectionService.recordTest(organizationId, 'whatsapp', result);
        return result;
    }
}
