import { createAdminClient } from '@/lib/supabase/admin';
import { hashResetToken, newResetToken } from '@/lib/reset-token';
import { AUTH_LOCKED_MESSAGE } from '@/config/auth-guard';
import { RESET_LINK_HOURS, RESET_MESSAGES, RESET_TOKEN_PATTERN, isWeakPasswordMessage, passwordProblem } from '@/config/password-reset';
import { AuthGuardService } from './AuthGuardService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type IssueResult = { success: true; token: string; expiresAt: string } | { success: false; error: string };
export type RedeemResult = { success: true } | { success: false; error: string };

/**
 * New password links without an e-mail sender. An administrator issues one
 * for a person of the same company; the person opens it and chooses a
 * password. Only the SHA-256 of the token is stored, and a link works once.
 */
export class PasswordResetService {
    static async issue(organizationId: string, actorId: string, memberId: unknown, now = Date.now()): Promise<IssueResult> {
        if (typeof memberId !== 'string' || !UUID.test(memberId)) return { success: false, error: 'Pessoa inválida.' };
        if (memberId === actorId) return { success: false, error: 'Para trocar a sua própria senha, use Configurações → Segurança.' };
        const supabase = createAdminClient();
        const { data: member } = await supabase.from('profiles').select('id,status')
            .eq('id', memberId).eq('organization_id', organizationId).maybeSingle();
        if (!member || (member as { status?: string }).status !== 'active') return { success: false, error: 'Pessoa não encontrada ou sem acesso ativo.' };

        const stamp = new Date(now).toISOString();
        await supabase.from('password_reset_tokens').update({ revoked_at: stamp })
            .eq('organization_id', organizationId).eq('user_id', memberId).is('used_at', null).is('revoked_at', null);
        const token = newResetToken();
        const expiresAt = new Date(now + RESET_LINK_HOURS * 3_600_000).toISOString();
        const { error } = await supabase.from('password_reset_tokens').insert({
            organization_id: organizationId, user_id: memberId, token_hash: hashResetToken(token),
            created_by: actorId, created_at: stamp, expires_at: expiresAt,
        });
        if (error) return { success: false, error: 'Não foi possível criar o link.' };
        return { success: true, token, expiresAt };
    }

    /** Whether a link can still be used; does not spend it and does not count a failure. */
    static async isUsable(token: string, now = Date.now()): Promise<boolean> {
        if (!RESET_TOKEN_PATTERN.test(token)) return false;
        const { data } = await createAdminClient().from('password_reset_tokens').select('id')
            .eq('token_hash', hashResetToken(token)).is('used_at', null).is('revoked_at', null)
            .gt('expires_at', new Date(now).toISOString()).maybeSingle();
        return Boolean(data);
    }

    static async redeem(token: string, password: unknown, confirmation: unknown, ip: string, now = Date.now()): Promise<RedeemResult> {
        if (await AuthGuardService.lockedUntil([{ bucket: 'reset:ip', value: ip }])) return { success: false, error: AUTH_LOCKED_MESSAGE };
        const problem = passwordProblem(password, confirmation);
        if (problem) return { success: false, error: problem };
        if (typeof token !== 'string' || !RESET_TOKEN_PATTERN.test(token)) {
            await AuthGuardService.recordFailure('reset:ip', ip);
            return { success: false, error: RESET_MESSAGES.invalidLink };
        }
        const supabase = createAdminClient();
        const hash = hashResetToken(token);
        // Spend the link first, so a second attempt with it stops here.
        const { data: claimed } = await supabase.from('password_reset_tokens').update({ used_at: new Date(now).toISOString() })
            .eq('token_hash', hash).is('used_at', null).is('revoked_at', null).gt('expires_at', new Date(now).toISOString())
            .select('id,user_id,organization_id').maybeSingle();
        const row = claimed as { id: string; user_id: string; organization_id: string } | null;
        if (!row) {
            await AuthGuardService.recordFailure('reset:ip', ip);
            return { success: false, error: RESET_MESSAGES.invalidLink };
        }
        const release = () => supabase.from('password_reset_tokens').update({ used_at: null }).eq('id', row.id).eq('organization_id', row.organization_id);

        const { data: profile } = await supabase.from('profiles').select('id,status')
            .eq('id', row.user_id).eq('organization_id', row.organization_id).maybeSingle();
        if (!profile || (profile as { status?: string }).status !== 'active') {
            return { success: false, error: RESET_MESSAGES.invalidLink };
        }
        const { error } = await supabase.auth.admin.updateUserById(row.user_id, { password: password as string });
        if (error) {
            await release();
            return { success: false, error: isWeakPasswordMessage(error.message) ? RESET_MESSAGES.weakPassword : RESET_MESSAGES.unavailable };
        }
        // Every session opened before this moment ends.
        await supabase.from('profiles').update({ session_not_before: new Date(now).toISOString() })
            .eq('id', row.user_id).eq('organization_id', row.organization_id);
        return { success: true };
    }
}
