'use server';

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { requireSessionContext } from '@/lib/auth-server';
import { getSession } from '@/lib/session';
import { isWeakPasswordMessage } from '@/config/password-reset';
import { createAdminClient } from '@/lib/supabase/admin';
import { headers } from 'next/headers';
import { AuthGuardService } from '@/services/AuthGuardService';
import { AUTH_LOCKED_MESSAGE } from '@/config/auth-guard';

const PASSWORD_MIN_LENGTH = 8;

/**
 * Changes the signed-in person's own password. The current password is
 * checked first, so a computer left open cannot be used to take the account.
 * Supabase still applies the project's own password rules.
 */
export async function changeOwnPassword(current: string, next: string): Promise<{ success: true } | { success: false; error: string }> {
    const { userId, organizationId } = await requireSessionContext();
    if (typeof current !== 'string' || typeof next !== 'string' || !current || !next) return { success: false, error: 'Preencha a senha atual e a nova.' };
    if (next.length < PASSWORD_MIN_LENGTH) return { success: false, error: `A nova senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.` };
    if (next.length > 72) return { success: false, error: 'A nova senha pode ter até 72 caracteres.' };
    if (next === current) return { success: false, error: 'A nova senha precisa ser diferente da atual.' };

    // The current password is a guess target for anyone on a computer left open: wrong tries are counted and lock.
    const ip = AuthGuardService.clientIp(await headers());
    if (await AuthGuardService.lockedUntil([{ bucket: 'password:user', value: userId }, { bucket: 'password:ip', value: ip }])) {
        return { success: false, error: AUTH_LOCKED_MESSAGE };
    }

    const admin = createAdminClient();
    const { data: found } = await admin.auth.admin.getUserById(userId);
    const email = found?.user?.email;
    if (!email) return { success: false, error: 'Não foi possível trocar a senha agora.' };

    const check = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { error: signInError } = await check.auth.signInWithPassword({ email, password: current });
    if (signInError) {
        await Promise.all([AuthGuardService.recordFailure('password:user', userId), AuthGuardService.recordFailure('password:ip', ip)]);
        return { success: false, error: 'A senha atual não confere.' };
    }
    await AuthGuardService.clear('password:user', userId);
    await check.auth.signOut().catch(() => null);

    const { error } = await admin.auth.admin.updateUserById(userId, { password: next });
    if (error) {
        const weak = isWeakPasswordMessage(error.message);
        return { success: false, error: weak ? 'Essa senha não segue as regras de segurança. Use letras maiúsculas, minúsculas, números e símbolos.' : 'Não foi possível trocar a senha agora.' };
    }
    // Every other sign-in of this person ends; this one is renewed so the person is not thrown out.
    const now = Date.now();
    await admin.from('profiles').update({ session_not_before: new Date(now).toISOString() }).eq('id', userId).eq('organization_id', organizationId);
    const session = await getSession();
    session.issuedAt = now;
    await session.save();
    return { success: true };
}
