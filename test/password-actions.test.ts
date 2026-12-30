import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, installAuthAttemptRpcs } from './helpers/fake-supabase';

const db = createFakeDb();
const signIn = vi.fn();
const updateUser = vi.fn();
const session = { issuedAt: 0, save: vi.fn(async () => undefined) };

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { signInWithPassword: signIn, signOut: async () => undefined } }) }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.9' : null) }) }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: async () => ({ userId: USER, organizationId: ORG, role: 'admin' }) }));
vi.mock('@/lib/session', () => ({ getSession: async () => session }));

import { changeOwnPassword } from '../src/app/(dashboard)/settings/password-actions';
import { AUTH_LIMITS, AUTH_LOCKED_MESSAGE } from '../src/config/auth-guard';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

beforeEach(() => {
    process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
    db.errors.tables.clear();
    db.tables = { profiles: [{ id: USER, organization_id: ORG }] };
    updateUser.mockReset();
    updateUser.mockResolvedValue({ error: null });
    db.client.auth.admin = { getUserById: async () => ({ data: { user: { email: 'pessoa@exemplo.com.br' } } }), updateUserById: updateUser };
    installAuthAttemptRpcs(db);
    signIn.mockReset();
    signIn.mockResolvedValue({ error: null });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('changing the own password', () => {
    it('changes it when the current password is right and clears the counter', async () => {
        expect(await changeOwnPassword('senha-atual-1', 'senha-nova-123')).toEqual({ success: true });
        expect(updateUser).toHaveBeenCalledWith(USER, { password: 'senha-nova-123' });
    });

    it('locks after the limit of wrong current passwords: no more guesses reach the password check', async () => {
        signIn.mockResolvedValue({ error: { message: 'Invalid login credentials' } });
        for (let i = 0; i < AUTH_LIMITS['password:user'].max; i += 1) {
            expect(await changeOwnPassword('errada-123', 'senha-nova-123')).toEqual({ success: false, error: 'A senha atual não confere.' });
        }
        signIn.mockClear();
        signIn.mockResolvedValue({ error: null });
        expect(await changeOwnPassword('senha-atual-1', 'senha-nova-123')).toEqual({ success: false, error: AUTH_LOCKED_MESSAGE });
        expect(signIn).not.toHaveBeenCalled();
        expect(updateUser).not.toHaveBeenCalled();
    });

    it('a right password clears earlier wrong tries', async () => {
        signIn.mockResolvedValueOnce({ error: { message: 'x' } }).mockResolvedValueOnce({ error: { message: 'x' } });
        await changeOwnPassword('errada-123', 'senha-nova-123');
        await changeOwnPassword('errada-123', 'senha-nova-123');
        expect((await changeOwnPassword('senha-atual-1', 'senha-nova-123')).success).toBe(true);
        for (let i = 0; i < AUTH_LIMITS['password:user'].max - 1; i += 1) {
            signIn.mockResolvedValueOnce({ error: { message: 'x' } });
            expect(await changeOwnPassword('errada-123', 'senha-nova-123')).toEqual({ success: false, error: 'A senha atual não confere.' });
        }
    });
});
