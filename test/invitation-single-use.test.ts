import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<[string, ...unknown[]]> = [];
let rows: Array<{ id: string }> = [{ id: 'invite-1' }];
let failure: { message: string } | null = null;

vi.mock('@/lib/supabase/admin', () => ({
    createAdminClient: () => {
        const chain: Record<string, unknown> = {};
        for (const name of ['update', 'eq', 'gt']) chain[name] = (...args: unknown[]) => { calls.push([name, ...args]); return chain; };
        chain.select = (...args: unknown[]) => { calls.push(['select', ...args]); return Promise.resolve({ data: rows, error: failure }); };
        // release has no select: the chain itself is awaited.
        chain.then = (resolveFn: (value: unknown) => unknown) => resolveFn({ data: null, error: failure });
        return { from: (table: string) => { calls.push(['from', table]); return chain; } };
    },
}));

import { UserService } from '../src/services/UserService';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

beforeEach(() => { calls.length = 0; rows = [{ id: 'invite-1' }]; failure = null; });

describe('invitation is single use', () => {
    it('accepts only a pending, unexpired invitation, in one statement', async () => {
        expect(await UserService.acceptInvitation('invite-1')).toEqual({ success: true });
        expect(calls).toContainEqual(['eq', 'id', 'invite-1']);
        expect(calls).toContainEqual(['eq', 'status', 'pending']);
        expect(calls.some(([name, column]) => name === 'gt' && column === 'expires_at')).toBe(true);
    });

    it('refuses when no row changed (already used, expired or unknown)', async () => {
        rows = [];
        const result = await UserService.acceptInvitation('invite-1');
        expect(result.success).toBe(false);
        expect(result).toMatchObject({ error: 'Convite inválido ou já utilizado.' });
    });

    it('refuses on a database error without leaking it', async () => {
        failure = { message: 'secret detail' };
        const result = await UserService.acceptInvitation('invite-1');
        expect(result).toEqual({ success: false, error: 'Não foi possível aceitar o convite.' });
    });

    it('gives back only an invitation that this request used up', async () => {
        expect(await UserService.releaseInvitation('invite-1')).toEqual({ success: true });
        expect(calls).toContainEqual(['eq', 'status', 'accepted']);
    });

    it('sign-up uses the invitation before creating the account and gives it back when creation fails', () => {
        const actions = source('src/app/login/actions.ts');
        const signup = actions.slice(actions.indexOf('export async function signup'));
        expect(signup.indexOf('UserService.acceptInvitation(invite_token)')).toBeGreaterThan(-1);
        expect(signup.indexOf('UserService.acceptInvitation(invite_token)')).toBeLessThan(signup.indexOf('supabase.auth.signUp'));
        expect(signup.match(/UserService\.releaseInvitation\(invite_token\)/g)).toHaveLength(2);
    });
});
