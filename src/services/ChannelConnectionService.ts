import { createHash, randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSecretBoxReady, openSecret, sealSecret } from '@/lib/secret-box';
import type { ChannelView } from '@/config/channels';

export type { ChannelView };

export type ChannelKind = 'whatsapp' | 'whatsapp_evolution';

export type ChannelRow = {
    organization_id: string;
    channel: ChannelKind;
    external_id: string | null;
    display_name: string | null;
    verify_token_ciphertext: string | null;
    app_secret_ciphertext: string | null;
    access_token_ciphertext: string | null;
    access_token_hint: string | null;
    enabled: boolean;
    last_event_at: string | null;
    last_test_at: string | null;
    last_test_ok: boolean | null;
    last_test_message: string | null;
};

const COLUMNS = 'organization_id,channel,external_id,display_name,verify_token_ciphertext,app_secret_ciphertext,access_token_ciphertext,access_token_hint,enabled,last_event_at,last_test_at,last_test_ok,last_test_message';
const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

/**
 * Provider connections of an organization (WhatsApp). The admin
 * client bypasses RLS, so statements are keyed by organization, or by the
 * provider account id / verify token for webhook lookups. Secrets are sealed
 * before they are stored and only opened on the server.
 */
export class ChannelConnectionService {
    static async row(organizationId: string, channel: ChannelKind): Promise<ChannelRow | null> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('channel_connections').select(COLUMNS)
            .eq('organization_id', organizationId).eq('channel', channel).maybeSingle();
        if (error) throw new Error('Não foi possível carregar a conexão do canal.');
        return (data as ChannelRow | null) ?? null;
    }

    static view(row: ChannelRow | null): ChannelView {
        let verifyToken: string | null = null;
        if (row?.verify_token_ciphertext) { try { verifyToken = openSecret(row.verify_token_ciphertext); } catch { verifyToken = null; } }
        return {
            externalId: row?.external_id ?? null,
            displayName: row?.display_name ?? null,
            hasAppSecret: Boolean(row?.app_secret_ciphertext),
            hasAccessToken: Boolean(row?.access_token_ciphertext),
            tokenHint: row?.access_token_ciphertext ? row.access_token_hint : null,
            verifyToken,
            enabled: row?.enabled ?? false,
            encryptionReady: isSecretBoxReady(),
            lastEventAt: row?.last_event_at ?? null,
            lastTest: row?.last_test_at ? { at: row.last_test_at, ok: Boolean(row.last_test_ok), message: row.last_test_message || '' } : null,
        };
    }

    /**
     * Saves the account id; a new secret replaces the stored one and an empty
     * one keeps it. The verify token is created once, on the first save.
     */
    static async save(organizationId: string, channel: ChannelKind, userId: string,
        input: { externalId: string; appSecret: string | null; accessToken: string | null; extra?: Record<string, unknown> }) {
        const current = await ChannelConnectionService.row(organizationId, channel);
        const patch: Record<string, unknown> = {
            organization_id: organizationId, channel, external_id: input.externalId, enabled: true,
            updated_by: userId, updated_at: new Date().toISOString(), ...input.extra,
        };
        if (!current?.verify_token_ciphertext) {
            const token = randomBytes(24).toString('base64url');
            patch.verify_token_ciphertext = sealSecret(token);
            patch.verify_token_hash = hash(token);
        }
        if (input.appSecret) patch.app_secret_ciphertext = sealSecret(input.appSecret);
        if (input.accessToken) {
            patch.access_token_ciphertext = sealSecret(input.accessToken);
            patch.access_token_hint = input.accessToken.slice(-4);
        }
        if (input.externalId !== current?.external_id || input.accessToken) {
            Object.assign(patch, { display_name: null, last_test_at: null, last_test_ok: null, last_test_message: null });
        }
        const supabase = createAdminClient();
        const { error } = await supabase.from('channel_connections').upsert(patch, { onConflict: 'organization_id,channel' });
        if (error) {
            if (error.code === '23505') throw new Error('Esta conta já está ligada a outra organização.');
            throw new Error('Não foi possível salvar a conexão.');
        }
    }

    static async remove(organizationId: string, channel: ChannelKind) {
        const supabase = createAdminClient();
        const { error } = await supabase.from('channel_connections').delete()
            .eq('organization_id', organizationId).eq('channel', channel);
        if (error) throw new Error('Não foi possível desligar o canal.');
    }

    static async recordTest(organizationId: string, channel: ChannelKind, result: { ok: boolean; message: string; displayName?: string | null }) {
        const supabase = createAdminClient();
        const patch: Record<string, unknown> = { last_test_at: new Date().toISOString(), last_test_ok: result.ok, last_test_message: result.message };
        if (result.displayName !== undefined) patch.display_name = result.displayName;
        await supabase.from('channel_connections').update(patch).eq('organization_id', organizationId).eq('channel', channel);
    }

    static async touch(organizationId: string, channel: ChannelKind) {
        const supabase = createAdminClient();
        await supabase.from('channel_connections').update({ last_event_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('channel', channel);
    }

    /** Webhook: the enabled connection that owns a provider account id. */
    static async byExternalId(channel: ChannelKind, externalId: string): Promise<ChannelRow | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('channel_connections').select(COLUMNS)
            .eq('channel', channel).eq('external_id', externalId).eq('enabled', true).maybeSingle();
        return (data as ChannelRow | null) ?? null;
    }

    /** Webhook subscription check: does any enabled connection of the channel use this token? */
    static async verifyTokenMatches(channel: ChannelKind, token: string): Promise<boolean> {
        if (!token || token.length > 200) return false;
        const supabase = createAdminClient();
        const { data } = await supabase.from('channel_connections').select('organization_id')
            .eq('channel', channel).eq('verify_token_hash', hash(token)).eq('enabled', true).maybeSingle();
        return Boolean(data);
    }

    static secrets(row: ChannelRow): { appSecret: string | null; accessToken: string | null } {
        const open = (value: string | null) => { if (!value) return null; try { return openSecret(value); } catch { return null; } };
        return { appSecret: open(row.app_secret_ciphertext), accessToken: open(row.access_token_ciphertext) };
    }
}
