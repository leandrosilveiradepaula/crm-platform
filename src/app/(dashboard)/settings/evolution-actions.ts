'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { isSecretBoxReady, openSecret } from '@/lib/secret-box';
import { ChannelConnectionService } from '@/services/ChannelConnectionService';
import { EvolutionService, describeEvolutionError } from '@/services/EvolutionService';
import {
    EVOLUTION_CHANNEL, EVOLUTION_DEFAULT_INSTANCE, EVOLUTION_TEST_NUMBERS_MAX, evolutionServerUrl, isEvolutionInstance, parseTestNumbers, type EvolutionView,
} from '../../../config/evolution';

type Result<T> = { success: true; value: T } | { success: false; error: string };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const isApiKey = (value: string) => /^[A-Za-z0-9_-]{16,200}$/.test(value);

async function view(organizationId: string): Promise<EvolutionView> {
    const row = await EvolutionService.row(organizationId).catch(() => null);
    return {
        serverUrl: row?.server_url ?? null,
        instance: row?.external_id ?? null,
        hasApiKey: Boolean(row?.access_token_ciphertext),
        displayName: row?.display_name ?? null,
        enabled: row?.enabled ?? false,
        encryptionReady: isSecretBoxReady(),
        lastEventAt: row?.last_event_at ?? null,
        lastTest: row?.last_test_at ? { at: row.last_test_at, ok: Boolean(row.last_test_ok), message: row.last_test_message || '' } : null,
        testNumbers: row?.allowed_numbers ?? [],
    };
}

/** Settings → Canais: the Evolution API connection, without the API key. */
export async function getEvolutionConnection(): Promise<EvolutionView> {
    const { organizationId } = await requirePermission('integrations:manage');
    return view(organizationId);
}

/**
 * Saves the server and key, points the instance's webhook at this CRM and
 * returns the QR code to read with the phone (null when already connected).
 */
export async function connectEvolution(input: { serverUrl: string; apiKey?: string; instance?: string; appOrigin: string; testNumbers?: string }):
    Promise<Result<{ view: EvolutionView; qr: string | null }>> {
    const { organizationId, userId } = await requireAuditedAdminAction('channels.whatsapp.manage');
    const serverUrl = evolutionServerUrl(input?.serverUrl);
    const apiKey = text(input?.apiKey);
    const instance = text(input?.instance) || EVOLUTION_DEFAULT_INSTANCE;
    const appOrigin = evolutionServerUrl(input?.appOrigin);
    if (!serverUrl) return { success: false, error: 'Cole o endereço da Evolution como o instalador mostrou, começando com https://.' };
    if (apiKey && !isApiKey(apiKey)) return { success: false, error: 'A chave da API não parece válida. Copie sem espaços.' };
    if (!isEvolutionInstance(instance)) return { success: false, error: 'O nome da conexão usa só letras, números, - e _.' };
    if (!appOrigin) return { success: false, error: 'Abra o CRM pelo endereço com https para conectar.' };
    const testNumbers = parseTestNumbers(input?.testNumbers);
    if (!testNumbers) return { success: false, error: `Números de teste: até ${EVOLUTION_TEST_NUMBERS_MAX}, com DDI e DDD, um por linha (ex.: 55 51 99999-9999).` };
    const current = await EvolutionService.row(organizationId).catch(() => null);
    if (!apiKey && !current?.access_token_ciphertext) return { success: false, error: 'Informe a chave da API.' };
    try {
        await ChannelConnectionService.save(organizationId, EVOLUTION_CHANNEL, userId, {
            externalId: instance, appSecret: null, accessToken: apiKey || null, extra: { server_url: serverUrl, allowed_numbers: testNumbers },
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message === 'SECRET_BOX_NOT_CONFIGURED') return { success: false, error: 'O servidor ainda não tem a chave de criptografia (CRM_SECRETS_KEY).' };
        return { success: false, error: message.startsWith('Esta conta') ? 'Esta conexão já está ligada a outra organização.' : 'Não foi possível salvar a conexão.' };
    }
    const line = await EvolutionService.line(organizationId);
    const row = await EvolutionService.row(organizationId);
    let secret: string | null = null;
    try { secret = row?.verify_token_ciphertext ? openSecret(row.verify_token_ciphertext) : null; } catch { secret = null; }
    if (!line || !secret) return { success: false, error: 'Não foi possível ler a conexão salva.' };
    try {
        const result = await EvolutionService.connect(line, appOrigin, secret);
        if (result.state === 'open') {
            const profile = await EvolutionService.profile(line);
            await ChannelConnectionService.recordTest(organizationId, EVOLUTION_CHANNEL, { ok: true, message: 'Celular conectado.', displayName: profile });
        } else {
            await ChannelConnectionService.recordTest(organizationId, EVOLUTION_CHANNEL, { ok: false, message: 'Aguardando a leitura do QR Code.' });
        }
        return { success: true, value: { view: await view(organizationId), qr: result.qr } };
    } catch (error) {
        const message = describeEvolutionError(error);
        await ChannelConnectionService.recordTest(organizationId, EVOLUTION_CHANNEL, { ok: false, message });
        return { success: false, error: message };
    }
}

/** Asks the server whether the phone is connected, and records it. */
export async function checkEvolution(): Promise<Result<EvolutionView>> {
    const { organizationId } = await requireAuditedAdminAction('channels.whatsapp.manage');
    const line = await EvolutionService.line(organizationId);
    if (!line) return { success: false, error: 'Conecte a Evolution primeiro.' };
    try {
        const state = await EvolutionService.state(line);
        if (state === 'open') {
            const profile = await EvolutionService.profile(line);
            await ChannelConnectionService.recordTest(organizationId, EVOLUTION_CHANNEL, { ok: true, message: 'Celular conectado.', displayName: profile });
        } else {
            await ChannelConnectionService.recordTest(organizationId, EVOLUTION_CHANNEL, {
                ok: false, message: state === 'connecting' ? 'Aguardando a leitura do QR Code.' : 'O celular está desconectado. Clique em Conectar e leia o QR Code.',
            });
        }
    } catch (error) {
        await ChannelConnectionService.recordTest(organizationId, EVOLUTION_CHANNEL, { ok: false, message: describeEvolutionError(error) });
    }
    return { success: true, value: await view(organizationId) };
}

/** Stops using Evolution: the CRM goes back to the official WhatsApp (when connected). The server keeps its data. */
export async function removeEvolution(): Promise<Result<EvolutionView>> {
    const { organizationId } = await requireAuditedAdminAction('channels.whatsapp.manage');
    try {
        await ChannelConnectionService.remove(organizationId, EVOLUTION_CHANNEL);
        return { success: true, value: await view(organizationId) };
    } catch {
        return { success: false, error: 'Não foi possível desligar a Evolution.' };
    }
}
