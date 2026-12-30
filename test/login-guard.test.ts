import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, installAuthAttemptRpcs } from './helpers/fake-supabase';

const db = createFakeDb();
const signIn = vi.fn();
const sessionStore: { isLoggedIn: boolean; userId?: string; organizationId?: string; issuedAt?: number; destroy: () => void; save: () => Promise<void> } = {
    isLoggedIn: false, destroy() { /* test double */ }, async save() { /* test double */ },
};
const cookieSet = vi.fn();
let ip = '203.0.113.9';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { signInWithPassword: signIn, signUp: vi.fn() } }) }));
vi.mock('@/lib/session', () => ({ getSession: async () => sessionStore, SESSION_TTL_SECONDS: 43200 }));
vi.mock('next/headers', () => ({
    headers: async () => ({ get: (name: string) => (name === 'x-forwarded-for' ? ip : null) }),
    cookies: async () => ({ set: cookieSet, delete: vi.fn(), get: () => undefined }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } }));

import { login, validateInviteAction } from '../src/app/login/actions';
import { OrganizationService } from '../src/services/OrganizationService';
import { AUTH_LOCKED_MESSAGE, AUTH_SUSPENDED_MESSAGE } from '../src/config/auth-guard';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const form = (email: string, password = 'senha-qualquer') => { const data = new FormData(); data.set('email', email); data.set('password', password); return data; };
const wrong = { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
const right = { data: { user: { id: USER }, session: { access_token: 'jwt' } }, error: null };

beforeEach(() => {
    process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
    ip = '203.0.113.9';
    OrganizationService.forget(ORG);
    db.errors.rpcs.clear();
    db.tables = {
        profiles: [{ id: USER, organization_id: ORG, status: 'active', role: 'admin' }],
        organizations: [{ id: ORG, name: 'Clínica Exemplo', status: 'active' }],
    };
    installAuthAttemptRpcs(db);
    signIn.mockReset();
    cookieSet.mockReset();
    Object.assign(sessionStore, { isLoggedIn: false, userId: undefined, issuedAt: undefined });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('sign-in guard', () => {
    it('L-1: the sixth try is refused without asking Supabase, with the same message for any e-mail', async () => {
        signIn.mockResolvedValue(wrong);
        for (let i = 0; i < 5; i++) expect(await login(form('alguem@exemplo.com'))).toEqual({ error: 'Email ou senha incorretos.' });
        signIn.mockClear();
        expect(await login(form('alguem@exemplo.com', 'a-senha-certa'))).toEqual({ error: AUTH_LOCKED_MESSAGE });
        expect(signIn).not.toHaveBeenCalled();
        // Another e-mail from the same address is not locked yet.
        signIn.mockResolvedValue(wrong);
        expect(await login(form('outra@exemplo.com'))).toEqual({ error: 'Email ou senha incorretos.' });
    });

    it('L-2: many e-mails from one address lock the address', async () => {
        signIn.mockResolvedValue(wrong);
        for (let i = 0; i < 20; i++) await login(form(`pessoa${i}@exemplo.com`));
        signIn.mockClear();
        expect(await login(form('nova@exemplo.com'))).toEqual({ error: AUTH_LOCKED_MESSAGE });
        expect(signIn).not.toHaveBeenCalled();
        ip = '198.51.100.4';
        signIn.mockResolvedValue(wrong);
        expect(await login(form('nova@exemplo.com'))).toEqual({ error: 'Email ou senha incorretos.' });
    });

    it('L-3: a success clears the e-mail counter, starts the session with its issue time and redirects', async () => {
        signIn.mockResolvedValue(wrong);
        for (let i = 0; i < 4; i++) await login(form('alguem@exemplo.com'));
        signIn.mockResolvedValue(right);
        const before = Date.now();
        await expect(login(form('alguem@exemplo.com'))).rejects.toThrow('REDIRECT:/');
        expect(sessionStore).toMatchObject({ isLoggedIn: true, userId: USER, organizationId: ORG });
        expect(sessionStore.issuedAt).toBeGreaterThanOrEqual(before);
        expect((db.tables.auth_attempts ?? []).filter((r) => r.bucket === 'login:email')).toHaveLength(0);
    });

    it('O-2: a suspended company is refused after the right password, with no session', async () => {
        db.tables.organizations[0].status = 'suspended';
        signIn.mockResolvedValue(right);
        expect(await login(form('alguem@exemplo.com'))).toEqual({ error: AUTH_SUSPENDED_MESSAGE });
        expect(sessionStore.isLoggedIn).toBe(false);
        expect(cookieSet).not.toHaveBeenCalled();
    });

    it('L-4: signs in even when the counter storage is down', async () => {
        db.errors.rpcs.add('auth_locked_until');
        db.errors.rpcs.add('register_auth_failure');
        signIn.mockResolvedValue(right);
        await expect(login(form('alguem@exemplo.com'))).rejects.toThrow('REDIRECT:/');
    });

    it('counts wrong invitation links against the address and then refuses', async () => {
        db.tables.invitations = [];
        for (let i = 0; i < 10; i++) expect(await validateInviteAction('00000000-0000-4000-8000-00000000000' + (i % 10))).toMatchObject({ success: false });
        expect(await validateInviteAction('00000000-0000-4000-8000-000000000099')).toEqual({ success: false, error: AUTH_LOCKED_MESSAGE });
    });
});
