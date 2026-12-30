import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createFakeDb, installAuthAttemptRpcs } from './helpers/fake-supabase';

const db = createFakeDb();
const signIn = vi.fn();
const sessionStore: { isLoggedIn: boolean; userId?: string; organizationId?: string; issuedAt?: number; destroy: () => void; save: () => Promise<void> } = {
    isLoggedIn: false, destroy() { /* test double */ }, async save() { /* test double */ },
};
const jar = new Map<string, string>();
const cookieStore = {
    set: (name: string, value: string) => { jar.set(name, value); },
    delete: (name: string) => { jar.delete(name); },
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
};

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { signInWithPassword: signIn, signUp: vi.fn() } }) }));
vi.mock('@/lib/session', () => ({ getSession: async () => sessionStore, SESSION_TTL_SECONDS: 43200 }));
vi.mock('next/headers', () => ({
    headers: async () => ({ get: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.9' : null) }),
    cookies: async () => cookieStore,
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } }));

import { cancelMfaLogin, completeMfaLogin, login } from '../src/app/login/actions';
import { MfaService } from '../src/services/MfaService';
import { OrganizationService } from '../src/services/OrganizationService';
import { SubscriptionService } from '../src/services/SubscriptionService';
import { sealMfaToken } from '../src/lib/mfa-tokens';
import { stepOf, totpAt } from '../src/lib/totp';
import { AUTH_LOCKED_MESSAGE, AUTH_SUSPENDED_MESSAGE } from '../src/config/auth-guard';
import { MFA_MESSAGES, MFA_PENDING_COOKIE } from '../src/config/mfa';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const form = () => { const data = new FormData(); data.set('email', 'pessoa@exemplo.com.br'); data.set('password', 'senha-certa-123'); return data; };
const right = { data: { user: { id: USER }, session: { access_token: 'jwt-token' } }, error: null };
const redirected = async (work: Promise<unknown>) => work.then(() => 'no redirect', (error: Error) => error.message);

beforeEach(() => {
    process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
    process.env.CRM_SECRETS_KEY = randomBytes(32).toString('base64');
    jar.clear();
    OrganizationService.forget(ORG);
    SubscriptionService.forget(ORG);
    db.errors.tables.clear();
    db.errors.rpcs.clear();
    db.tables = {
        profiles: [{ id: USER, organization_id: ORG, status: 'active', role: 'admin' }],
        organizations: [{ id: ORG, name: 'Clínica Exemplo', status: 'active', require_mfa: false }],
    };
    installAuthAttemptRpcs(db);
    signIn.mockReset();
    signIn.mockResolvedValue(right);
    Object.assign(sessionStore, { isLoggedIn: false, userId: undefined, issuedAt: undefined });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

async function enrolledPerson() {
    const { secret } = await MfaService.beginEnrollment('pessoa@exemplo.com.br');
    const codes = await MfaService.confirmEnrollment(USER, ORG, secret, totpAt(secret, stepOf(Date.now()) - 1), Date.now());
    return { secret, codes: codes! };
}
const nextCode = (secret: string) => totpAt(secret, stepOf(Date.now()));

describe('two-step sign-in', () => {
    it('without enrollment or requirement the sign-in is unchanged: session and redirect', async () => {
        expect(await redirected(login(form()))).toBe('REDIRECT:/');
        expect(sessionStore.isLoggedIn).toBe(true);
        expect(jar.has(MFA_PENDING_COOKIE)).toBe(false);
    });

    it('M-2: with an enrollment the password alone opens nothing', async () => {
        await enrolledPerson();
        expect(await login(form())).toEqual({ mfa: 'verify' });
        expect(sessionStore.isLoggedIn).toBe(false);
        expect(jar.has('crm_access_token')).toBe(false);
        expect(jar.has(MFA_PENDING_COOKIE)).toBe(true);
        // The pending cookie is sealed: no token, user or clinic in the clear.
        expect(jar.get(MFA_PENDING_COOKIE)).not.toContain('jwt-token');
        expect(jar.get(MFA_PENDING_COOKIE)).not.toContain(USER);
    });

    it('M-2: the code from the app completes the sign-in once', async () => {
        const { secret } = await enrolledPerson();
        await login(form());
        // The enrollment used the step before the current one, so the current code is newer.
        expect(await redirected(completeMfaLogin(nextCode(secret)))).toBe('REDIRECT:/');
        expect(sessionStore).toMatchObject({ isLoggedIn: true, userId: USER, organizationId: ORG });
        expect(jar.get('crm_access_token')).toBe('jwt-token');
        expect(jar.has(MFA_PENDING_COOKIE)).toBe(false);
        expect(db.tables.audit_logs.some((row) => row.action === 'mfa.sign_in_verified')).toBe(true);
    });

    it('M-3: the same code cannot open a second sign-in', async () => {
        const { secret } = await enrolledPerson();
        const code = nextCode(secret);
        await login(form());
        await redirected(completeMfaLogin(code));
        sessionStore.isLoggedIn = false;
        await login(form());
        expect(await completeMfaLogin(code)).toEqual({ error: MFA_MESSAGES.wrongCode });
        expect(sessionStore.isLoggedIn).toBe(false);
    });

    it('M-4: a recovery code completes the sign-in and is spent', async () => {
        const { codes } = await enrolledPerson();
        await login(form());
        expect(await redirected(completeMfaLogin(codes[0]))).toBe('REDIRECT:/');
        sessionStore.isLoggedIn = false;
        await login(form());
        expect(await completeMfaLogin(codes[0])).toEqual({ error: MFA_MESSAGES.wrongCode });
    });

    it('M-2: five wrong codes lock the person, and even the right code is refused while locked', async () => {
        const { secret } = await enrolledPerson();
        await login(form());
        for (let i = 0; i < 5; i++) expect(await completeMfaLogin('000000')).toEqual({ error: MFA_MESSAGES.wrongCode });
        expect(await completeMfaLogin(nextCode(secret))).toEqual({ error: AUTH_LOCKED_MESSAGE });
        expect(sessionStore.isLoggedIn).toBe(false);
    });

    it('M-5: a clinic that requires it enrolls the person inside the sign-in, before any session', async () => {
        db.tables.organizations[0].require_mfa = true;
        const result = await login(form());
        expect(result).toMatchObject({ mfa: 'enroll' });
        if (!result || !('mfa' in result) || result.mfa !== 'enroll') throw new Error('expected enroll');
        expect(result.qr).toMatch(/^data:image\/png;base64,/);
        expect(sessionStore.isLoggedIn).toBe(false);
        expect(db.tables.user_mfa ?? []).toHaveLength(0);

        expect(await completeMfaLogin('000000')).toEqual({ error: MFA_MESSAGES.wrongCode });
        expect(db.tables.user_mfa ?? []).toHaveLength(0);

        const answer = await completeMfaLogin(totpAt(result.secret, stepOf(Date.now())));
        expect(answer).toMatchObject({ recoveryCodes: expect.any(Array) });
        expect((answer as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(8);
        expect(sessionStore.isLoggedIn).toBe(true);
        expect(db.tables.user_mfa).toHaveLength(1);
    });

    it('M-5: when the clinic requires it but the key is not configured, sign-in is refused', async () => {
        db.tables.organizations[0].require_mfa = true;
        delete process.env.CRM_SECRETS_KEY;
        expect(await login(form())).toEqual({ error: MFA_MESSAGES.unavailable });
        expect(sessionStore.isLoggedIn).toBe(false);
    });

    it('fails closed when the enrollment table cannot be read', async () => {
        db.errors.tables.add('user_mfa');
        expect(await login(form())).toEqual({ error: MFA_MESSAGES.unavailable });
        expect(sessionStore.isLoggedIn).toBe(false);
    });

    it('a missing, forged or other-purpose pending cookie is "expired"', async () => {
        await enrolledPerson();
        expect(await completeMfaLogin('123456')).toEqual({ error: MFA_MESSAGES.expired });
        jar.set(MFA_PENDING_COOKIE, 'Fe26.2**forged');
        expect(await completeMfaLogin('123456')).toEqual({ error: MFA_MESSAGES.expired });
        // A token made for the Configurações enrollment is not a pending sign-in.
        jar.set(MFA_PENDING_COOKIE, await sealMfaToken('enroll', { userId: USER, organizationId: ORG, accessToken: 'x' }, 300));
        expect(await completeMfaLogin('123456')).toEqual({ error: MFA_MESSAGES.expired });
    });

    it('a pending sign-in older than five minutes expires', async () => {
        const { secret } = await enrolledPerson();
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            await login(form());
            vi.setSystemTime(Date.now() + 6 * 60_000);
            expect(await completeMfaLogin(nextCode(secret))).toEqual({ error: MFA_MESSAGES.expired });
        } finally {
            vi.useRealTimers();
        }
    });

    it('a person archived or a clinic suspended while the code was typed gets no session', async () => {
        const { secret } = await enrolledPerson();
        await login(form());
        db.tables.profiles[0].status = 'archived';
        expect(await completeMfaLogin(nextCode(secret))).toEqual({ error: MFA_MESSAGES.expired });
        db.tables.profiles[0].status = 'active';
        db.tables.organizations[0].status = 'suspended';
        db.tables.organizations[0].suspended_at = new Date().toISOString();
        OrganizationService.forget(ORG);
        expect(await completeMfaLogin(nextCode(secret))).toEqual({ error: AUTH_SUSPENDED_MESSAGE });
        expect(sessionStore.isLoggedIn).toBe(false);
    });

    it('going back removes the pending cookie', async () => {
        await enrolledPerson();
        await login(form());
        await cancelMfaLogin();
        expect(jar.has(MFA_PENDING_COOKIE)).toBe(false);
    });
});
