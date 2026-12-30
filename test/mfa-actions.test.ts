import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createFakeDb, installAuthAttemptRpcs } from './helpers/fake-supabase';

const db = createFakeDb();
const signIn = vi.fn();
let role = 'admin';
const audited = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { signInWithPassword: signIn, signOut: async () => undefined } }) }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.9' : null) }) }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: async () => ({ userId: USER, organizationId: ORG, role }) }));
vi.mock('@/lib/admin-audit', () => ({ requireAuditedAdminAction: async (event: string) => { audited(event); if (role !== 'admin') throw new Error('Forbidden'); return { userId: USER, organizationId: ORG, role }; } }));

import { confirmMfaEnrollment, disableMfa, getMfaOverview, regenerateRecoveryCodes, setMfaPolicy, startMfaEnrollment } from '../src/app/(dashboard)/settings/mfa-actions';
import { MfaService } from '../src/services/MfaService';
import { sealMfaToken } from '../src/lib/mfa-tokens';
import { stepOf, totpAt } from '../src/lib/totp';
import { AUTH_LOCKED_MESSAGE } from '../src/config/auth-guard';
import { MFA_MESSAGES } from '../src/config/mfa';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

beforeEach(() => {
    process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
    process.env.CRM_SECRETS_KEY = randomBytes(32).toString('base64');
    role = 'admin';
    audited.mockReset();
    db.errors.tables.clear();
    db.tables = { organizations: [{ id: ORG, name: 'Clínica', status: 'active', require_mfa: false }] };
    db.client.auth.admin = { getUserById: async () => ({ data: { user: { email: 'pessoa@exemplo.com.br' } } }) };
    installAuthAttemptRpcs(db);
    signIn.mockReset();
    signIn.mockResolvedValue({ error: null });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

async function turnOn() {
    const started = await startMfaEnrollment('senha-certa');
    if (!started.success) throw new Error(started.error);
    const done = await confirmMfaEnrollment(started.token, totpAt(started.secret, stepOf(Date.now()) - 1));
    if (!done.success) throw new Error(done.error);
    return { secret: started.secret, codes: done.recoveryCodes };
}

describe('two-step sign-in in Configurações', () => {
    it('M-1: password, then secret and QR, then a code from the app turns it on and returns the recovery codes once', async () => {
        const result = await turnOn();
        expect(result.codes).toHaveLength(8);
        expect(await getMfaOverview()).toMatchObject({ enrolled: true, required: false, recoveryCodesLeft: 8, ready: true, canManagePolicy: true });
        expect(db.tables.audit_logs.some((row) => row.action === 'mfa.enabled')).toBe(true);
    });

    it('M-1: a wrong password stops before any secret is made', async () => {
        signIn.mockResolvedValue({ error: { message: 'Invalid login credentials' } });
        expect(await startMfaEnrollment('errada')).toEqual({ success: false, error: MFA_MESSAGES.wrongPassword });
        expect(db.tables.user_mfa ?? []).toHaveLength(0);
    });

    it('M-1: a wrong code at confirmation keeps it off; a token from another person is refused', async () => {
        const started = await startMfaEnrollment('senha-certa');
        if (!started.success) throw new Error('start failed');
        expect(await confirmMfaEnrollment(started.token, '000000')).toEqual({ success: false, error: MFA_MESSAGES.wrongCode });
        const foreign = await sealMfaToken('enroll', { userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', secret: started.secret }, 600);
        expect(await confirmMfaEnrollment(foreign, totpAt(started.secret, stepOf(Date.now())))).toEqual({ success: false, error: MFA_MESSAGES.expired });
        expect(await confirmMfaEnrollment('forged', '123456')).toEqual({ success: false, error: MFA_MESSAGES.expired });
        expect(await MfaService.isEnrolled(USER)).toBe(false);
    });

    it('M-1: without the sealing key it cannot be turned on', async () => {
        delete process.env.CRM_SECRETS_KEY;
        expect(await startMfaEnrollment('senha-certa')).toEqual({ success: false, error: MFA_MESSAGES.notReady });
    });

    it('M-1: it is not started twice', async () => {
        await turnOn();
        expect(await startMfaEnrollment('senha-certa')).toEqual({ success: false, error: MFA_MESSAGES.alreadyOn });
    });

    it('M-7: turning off needs the password and a current code, and is refused when the clinic requires it', async () => {
        const { secret } = await turnOn();
        const code = totpAt(secret, stepOf(Date.now()));
        db.tables.organizations[0].require_mfa = true;
        expect(await disableMfa('senha-certa', code)).toEqual({ success: false, error: MFA_MESSAGES.required });
        db.tables.organizations[0].require_mfa = false;
        expect(await disableMfa('senha-certa', '000000')).toEqual({ success: false, error: MFA_MESSAGES.wrongCode });
        signIn.mockResolvedValue({ error: { message: 'Invalid login credentials' } });
        expect(await disableMfa('errada', code)).toEqual({ success: false, error: MFA_MESSAGES.wrongPassword });
        signIn.mockResolvedValue({ error: null });
        expect(await disableMfa('senha-certa', code)).toEqual({ success: true });
        expect(await MfaService.isEnrolled(USER)).toBe(false);
        expect(db.tables.audit_logs.some((row) => row.action === 'mfa.disabled')).toBe(true);
    });

    it('M-7: five wrong attempts lock further tries, with the same message as sign-in', async () => {
        const { secret } = await turnOn();
        for (let i = 0; i < 5; i++) await disableMfa('senha-certa', '000000');
        expect(await disableMfa('senha-certa', totpAt(secret, stepOf(Date.now())))).toEqual({ success: false, error: AUTH_LOCKED_MESSAGE });
        expect(await MfaService.isEnrolled(USER)).toBe(true);
    });

    it('new recovery codes replace the old set', async () => {
        const { secret, codes } = await turnOn();
        const result = await regenerateRecoveryCodes('senha-certa', totpAt(secret, stepOf(Date.now())));
        if (!result.success) throw new Error(result.error);
        expect(result.recoveryCodes).toHaveLength(8);
        expect(await MfaService.verify(USER, codes[0])).toBe(false);
        expect(await MfaService.verify(USER, result.recoveryCodes[0])).toBe(true);
    });

    it('M-6: the policy is an audited administrator action, refused without the key', async () => {
        expect(await setMfaPolicy(true)).toEqual({ success: true });
        expect(audited).toHaveBeenCalledWith('mfa.policy');
        expect(db.tables.organizations[0].require_mfa).toBe(true);
        expect(await setMfaPolicy(false)).toEqual({ success: true });
        delete process.env.CRM_SECRETS_KEY;
        expect(await setMfaPolicy(true)).toEqual({ success: false, error: MFA_MESSAGES.notReady });
        expect(db.tables.organizations[0].require_mfa).toBe(false);
    });

    it('M-6: a person without the permission cannot change the policy', async () => {
        role = 'vendedor';
        await expect(setMfaPolicy(true)).rejects.toThrow('Forbidden');
        expect(db.tables.organizations[0].require_mfa).toBe(false);
    });
});
