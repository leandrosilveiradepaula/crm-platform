'use server';

import { headers } from 'next/headers';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { requireSessionContext } from '@/lib/auth-server';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { createAdminClient } from '@/lib/supabase/admin';
import { roleAllowsPermission } from '@/lib/permission-matrix';
import { openMfaToken, sealMfaToken } from '@/lib/mfa-tokens';
import { AuthGuardService } from '@/services/AuthGuardService';
import { MfaService } from '@/services/MfaService';
import { AUTH_LOCKED_MESSAGE } from '@/config/auth-guard';
import { MFA_ENROLLMENT_TTL_SECONDS, MFA_MESSAGES, type MfaOverview } from '@/config/mfa';

type Failure = { success: false; error: string };
const fail = (error: string): Failure => ({ success: false, error });
const personal = () => requireSessionContext({ allowOwnAgendaOnly: true, allowBillingOnly: true });

/**
 * Wrong passwords and wrong codes asked here count like wrong codes at sign-in:
 * an open computer must not be a way to guess either.
 */
async function guarded(userId: string): Promise<Failure | null> {
    const ip = AuthGuardService.clientIp(await headers());
    return (await AuthGuardService.lockedUntil([{ bucket: 'mfa:user', value: userId }, { bucket: 'mfa:ip', value: ip }]))
        ? fail(AUTH_LOCKED_MESSAGE) : null;
}

async function recordFailure(userId: string) {
    const ip = AuthGuardService.clientIp(await headers());
    await Promise.all([AuthGuardService.recordFailure('mfa:user', userId), AuthGuardService.recordFailure('mfa:ip', ip)]);
}

/** True when the password is the person's own. */
async function passwordMatches(userId: string, password: string): Promise<{ email: string } | null> {
    if (typeof password !== 'string' || !password) return null;
    const { data } = await createAdminClient().auth.admin.getUserById(userId);
    const email = data?.user?.email;
    if (!email) return null;
    const check = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { error } = await check.auth.signInWithPassword({ email, password });
    await check.auth.signOut().catch(() => null);
    return error ? null : { email };
}

export async function getMfaOverview(): Promise<MfaOverview> {
    const { userId, organizationId, role } = await personal();
    const [enrolled, required, recoveryCodesLeft] = await Promise.all([
        MfaService.isEnrolled(userId), MfaService.isRequired(organizationId), MfaService.recoveryCodesLeft(userId),
    ]);
    return {
        enrolled, required, recoveryCodesLeft, ready: MfaService.isReady(),
        canManagePolicy: roleAllowsPermission(role, 'settings:manage_organization'),
    };
}

/** Step 1 of turning it on: the password again, then a secret and QR code. Nothing is stored yet. */
export async function startMfaEnrollment(password: string): Promise<{ success: true; token: string; qr: string; secret: string } | Failure> {
    const { userId } = await personal();
    if (!MfaService.isReady()) return fail(MFA_MESSAGES.notReady);
    if (await MfaService.isEnrolled(userId)) return fail(MFA_MESSAGES.alreadyOn);
    const locked = await guarded(userId);
    if (locked) return locked;
    const account = await passwordMatches(userId, password);
    if (!account) { await recordFailure(userId); return fail(MFA_MESSAGES.wrongPassword); }
    const enrollment = await MfaService.beginEnrollment(account.email);
    const token = await sealMfaToken('enroll', { userId, secret: enrollment.secret }, MFA_ENROLLMENT_TTL_SECONDS);
    return { success: true, token, qr: enrollment.qr, secret: enrollment.secret };
}

/** Step 2: the code from the app proves the secret was read; the recovery codes come back once. */
export async function confirmMfaEnrollment(token: string, code: string): Promise<{ success: true; recoveryCodes: string[] } | Failure> {
    const { userId, organizationId } = await personal();
    const pending = await openMfaToken<{ userId: string; secret: string }>('enroll', token);
    if (!pending || pending.userId !== userId) return fail(MFA_MESSAGES.expired);
    const locked = await guarded(userId);
    if (locked) return locked;
    const recoveryCodes = await MfaService.confirmEnrollment(userId, organizationId, pending.secret, code);
    if (!recoveryCodes) { await recordFailure(userId); return fail(MFA_MESSAGES.wrongCode); }
    await AuthGuardService.clear('mfa:user', userId);
    await MfaService.audit(userId, organizationId, 'enabled', 'Two-step sign-in turned on');
    return { success: true, recoveryCodes };
}

/** Turning it off needs the password and a current code, and is refused when the clinic requires it. */
export async function disableMfa(password: string, code: string): Promise<{ success: true } | Failure> {
    const { userId, organizationId } = await personal();
    if (!(await MfaService.isEnrolled(userId))) return fail(MFA_MESSAGES.notOn);
    if (await MfaService.isRequired(organizationId)) return fail(MFA_MESSAGES.required);
    const locked = await guarded(userId);
    if (locked) return locked;
    if (!(await passwordMatches(userId, password))) { await recordFailure(userId); return fail(MFA_MESSAGES.wrongPassword); }
    if (!(await MfaService.verify(userId, code))) { await recordFailure(userId); return fail(MFA_MESSAGES.wrongCode); }
    await MfaService.disable(userId);
    await AuthGuardService.clear('mfa:user', userId);
    await MfaService.audit(userId, organizationId, 'disabled', 'Two-step sign-in turned off');
    return { success: true };
}

/** A new set of recovery codes (the old ones stop working). Needs the password and a current code. */
export async function regenerateRecoveryCodes(password: string, code: string): Promise<{ success: true; recoveryCodes: string[] } | Failure> {
    const { userId, organizationId } = await personal();
    if (!(await MfaService.isEnrolled(userId))) return fail(MFA_MESSAGES.notOn);
    const locked = await guarded(userId);
    if (locked) return locked;
    if (!(await passwordMatches(userId, password))) { await recordFailure(userId); return fail(MFA_MESSAGES.wrongPassword); }
    if (!(await MfaService.verify(userId, code))) { await recordFailure(userId); return fail(MFA_MESSAGES.wrongCode); }
    const recoveryCodes = await MfaService.replaceRecoveryCodes(userId, organizationId);
    await AuthGuardService.clear('mfa:user', userId);
    await MfaService.audit(userId, organizationId, 'recovery_codes_renewed', 'Recovery codes replaced');
    return { success: true, recoveryCodes };
}

/** The clinic requires the second step of every person. Audited; never on without the sealing key. */
export async function setMfaPolicy(required: boolean): Promise<{ success: true } | Failure> {
    const { organizationId } = await requireAuditedAdminAction('mfa.policy');
    const result = await MfaService.setRequirement(organizationId, required === true);
    if (!result.ok) return fail(result.reason === 'not_ready' ? MFA_MESSAGES.notReady : 'Não foi possível salvar agora.');
    return { success: true };
}
