'use server';

import { randomInt } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { ChannelConnectionService } from '@/services/ChannelConnectionService';
import { WhatsAppService } from '@/services/WhatsAppService';
import type { ChannelView } from '../../../config/channels';
import {
    WHATSAPP_FIRST_CONTACT_KEY, cleanOutgoingText, sanitizeFirstContactSettings, type FirstContactSettings,
} from '../../../config/whatsapp';
import { createAdminClient } from '@/lib/supabase/admin';

type Result<T> = { success: true; value: T } | { success: false; error: string };

const NOT_READY = 'O servidor ainda não tem a chave de criptografia (CRM_SECRETS_KEY).';
const isNumberId = (value: string) => /^\d{5,32}$/.test(value);
const isAppSecret = (value: string) => /^[a-f0-9]{32}$/i.test(value);
const isAccessToken = (value: string) => /^[A-Za-z0-9_.|-]{20,1000}$/.test(value);
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

const whatsappView = async (organizationId: string) =>
    ChannelConnectionService.view(await ChannelConnectionService.row(organizationId, 'whatsapp'));

/** Settings → Canais: the WhatsApp connection, without secrets. */
export async function getWhatsAppConnection(): Promise<ChannelView> {
    const { organizationId } = await requirePermission('integrations:manage');
    return whatsappView(organizationId);
}

export async function saveWhatsAppConnection(input: { phoneNumberId: string; appSecret?: string; accessToken?: string }): Promise<Result<ChannelView>> {
    const { organizationId, userId } = await requireAuditedAdminAction('channels.whatsapp.manage');
    const phoneNumberId = text(input?.phoneNumberId);
    const appSecret = text(input?.appSecret);
    const accessToken = text(input?.accessToken);
    if (!isNumberId(phoneNumberId)) return { success: false, error: 'O ID do número de telefone tem só números. Copie em developers.facebook.com, WhatsApp, Configuração da API.' };
    if (appSecret && !isAppSecret(appSecret)) return { success: false, error: 'A chave secreta do app tem 32 letras e números. Copie em Configurações do app, Básico.' };
    if (accessToken && !isAccessToken(accessToken)) return { success: false, error: 'O token de acesso não parece válido. Copie o token sem espaços.' };
    const current = await ChannelConnectionService.row(organizationId, 'whatsapp');
    if (!appSecret && !current?.app_secret_ciphertext) return { success: false, error: 'Informe a chave secreta do app.' };
    if (!accessToken && !current?.access_token_ciphertext) return { success: false, error: 'Informe o token de acesso.' };
    try {
        await ChannelConnectionService.save(organizationId, 'whatsapp', userId, { externalId: phoneNumberId, appSecret: appSecret || null, accessToken: accessToken || null });
        return { success: true, value: await whatsappView(organizationId) };
    } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message === 'SECRET_BOX_NOT_CONFIGURED') return { success: false, error: NOT_READY };
        return { success: false, error: message.startsWith('Esta conta') ? 'Este número já está ligado a outra organização.' : 'Não foi possível salvar a conexão.' };
    }
}

export async function removeWhatsAppConnection(): Promise<Result<ChannelView>> {
    const { organizationId } = await requireAuditedAdminAction('channels.whatsapp.manage');
    try {
        await ChannelConnectionService.remove(organizationId, 'whatsapp');
        return { success: true, value: await whatsappView(organizationId) };
    } catch {
        return { success: false, error: 'Não foi possível desligar o WhatsApp.' };
    }
}

/** One real request to Meta with the saved token: reads the number's name. */
export async function testWhatsAppConnection(): Promise<Result<ChannelView>> {
    const { organizationId } = await requireAuditedAdminAction('channels.whatsapp.manage');
    await WhatsAppService.testConnection(organizationId);
    return { success: true, value: await whatsappView(organizationId) };
}

/**
 * Simulator: a contact writes to the organization, optionally from an
 * Instagram ad. Runs the real intake (lead, conversation, assistant) without
 * Meta; replies to this conversation are never sent anywhere.
 */
export async function simulateWhatsAppMessage(input: { name: string; message: string; fromInstagramAd: boolean }):
    Promise<Result<{ conversationId: string; leadCreated: boolean; agent: 'replied' | 'handed_over' | 'skipped' }>> {
    const { organizationId } = await requireAuditedAdminAction('channels.whatsapp.simulate');
    const name = text(input?.name).slice(0, 80) || 'Contato de teste';
    const message = cleanOutgoingText(input?.message);
    if (!message) return { success: false, error: 'Escreva a mensagem do contato.' };
    const waId = `55119${String(randomInt(10_000_000, 99_999_999))}`;
    try {
        const result = await WhatsAppService.receive(organizationId, {
            waId, name: `${name} (simulado)`, messageId: `sim.in.${Date.now()}.${randomInt(1000, 9999)}`, timestamp: new Date().toISOString(), text: message,
            referral: input?.fromInstagramAd ? {
                sourceUrl: 'https://www.instagram.com/p/simulado/', sourceId: '0', sourceType: 'ad',
                headline: 'Anúncio de teste', body: null, ctwaClid: null,
            } : null,
        }, { simulated: true });
        const agent = result.handledBy === 'agent' ? await WhatsAppService.agentReply(organizationId, result.conversationId) : 'skipped';
        revalidatePath('/atendimento');
        revalidatePath('/leads');
        return { success: true, value: { conversationId: result.conversationId, leadCreated: result.leadCreated, agent } };
    } catch {
        return { success: false, error: 'Não foi possível simular a mensagem.' };
    }
}

/** Settings → Canais: the approved template for the first message to a lead registered by hand. */
export async function getFirstContactSettings(): Promise<FirstContactSettings> {
    const { organizationId } = await requirePermission('integrations:manage');
    return WhatsAppService.firstContactSettings(organizationId);
}

export async function saveFirstContactSettings(input: unknown): Promise<Result<FirstContactSettings>> {
    const { organizationId } = await requireAuditedAdminAction('channels.whatsapp.manage');
    const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const value = sanitizeFirstContactSettings(input);
    if (text(raw.templateName) && !value.templateName) return { success: false, error: 'O nome do modelo usa só letras minúsculas, números e _ (como aparece no WhatsApp Manager).' };
    const supabase = createAdminClient();
    const { error } = await supabase.from('app_settings').upsert({
        key: WHATSAPP_FIRST_CONTACT_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
    }, { onConflict: 'organization_id,key' });
    if (error) return { success: false, error: 'Não foi possível salvar o modelo.' };
    return { success: true, value };
}
