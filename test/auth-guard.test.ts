import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, installAuthAttemptRpcs } from './helpers/fake-supabase';

const db = createFakeDb();
let clock = Date.UTC(2027, 0, 10, 12, 0, 0);
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));

import { AuthGuardService } from '../src/services/AuthGuardService';
import { AUTH_LIMITS } from '../src/config/auth-guard';

beforeEach(() => {
    process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
    db.tables = {};
    db.errors.rpcs.clear();
    db.errors.tables.clear();
    clock = Date.UTC(2027, 0, 10, 12, 0, 0);
    installAuthAttemptRpcs(db, () => clock);
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const emailKey = (value: string) => [{ bucket: 'login:email' as const, value }];

describe('failed sign-in counters', () => {
    it('keeps no readable e-mail or address and tells buckets apart', () => {
        const hash = AuthGuardService.keyHash('login:email', 'Pessoa@Exemplo.com ');
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(hash).toBe(AuthGuardService.keyHash('login:email', 'pessoa@exemplo.com'));
        expect(hash).not.toBe(AuthGuardService.keyHash('login:ip', 'pessoa@exemplo.com'));
        process.env.SESSION_SECRET = 'another-secret-with-more-than-thirty-two-characters';
        expect(hash).not.toBe(AuthGuardService.keyHash('login:email', 'pessoa@exemplo.com'));
    });

    it('reads the caller address from the proxy headers', () => {
        const headers = (entries: Record<string, string>) => ({ get: (name: string) => entries[name] ?? null });
        expect(AuthGuardService.clientIp(headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }))).toBe('203.0.113.9');
        expect(AuthGuardService.clientIp(headers({ 'x-vercel-forwarded-for': '198.51.100.4', 'x-forwarded-for': '203.0.113.9' }))).toBe('198.51.100.4');
        expect(AuthGuardService.clientIp(headers({ 'x-real-ip': '192.0.2.7' }))).toBe('192.0.2.7');
        expect(AuthGuardService.clientIp(headers({}))).toBe('unknown');
    });

    it('L-1: five failures lock the e-mail for fifteen minutes, known account or not', async () => {
        for (let i = 0; i < AUTH_LIMITS['login:email'].max - 1; i++) await AuthGuardService.recordFailure('login:email', 'ninguem@exemplo.com');
        expect(await AuthGuardService.lockedUntil(emailKey('ninguem@exemplo.com'))).toBeNull();
        await AuthGuardService.recordFailure('login:email', 'ninguem@exemplo.com');
        const until = await AuthGuardService.lockedUntil(emailKey('ninguem@exemplo.com'));
        expect(until?.getTime()).toBe(clock + 15 * 60_000);
        expect(await AuthGuardService.lockedUntil(emailKey('outra@exemplo.com'))).toBeNull();
        clock += 15 * 60_000 + 1;
        expect(await AuthGuardService.lockedUntil(emailKey('ninguem@exemplo.com'))).toBeNull();
    });

    it('L-2: twenty failures from one address lock the address, not another one', async () => {
        for (let i = 0; i < AUTH_LIMITS['login:ip'].max; i++) await AuthGuardService.recordFailure('login:ip', '203.0.113.9');
        expect(await AuthGuardService.lockedUntil([{ bucket: 'login:ip', value: '203.0.113.9' }])).not.toBeNull();
        expect(await AuthGuardService.lockedUntil([{ bucket: 'login:ip', value: '203.0.113.10' }])).toBeNull();
    });

    it('starts counting again when the window has passed', async () => {
        for (let i = 0; i < 4; i++) await AuthGuardService.recordFailure('login:email', 'a@exemplo.com');
        clock += 16 * 60_000;
        await AuthGuardService.recordFailure('login:email', 'a@exemplo.com');
        expect(await AuthGuardService.lockedUntil(emailKey('a@exemplo.com'))).toBeNull();
    });

    it('L-3: a success clears the counter', async () => {
        for (let i = 0; i < 4; i++) await AuthGuardService.recordFailure('login:email', 'a@exemplo.com');
        await AuthGuardService.clear('login:email', 'a@exemplo.com');
        await AuthGuardService.recordFailure('login:email', 'a@exemplo.com');
        expect(await AuthGuardService.lockedUntil(emailKey('a@exemplo.com'))).toBeNull();
        expect(db.tables.auth_attempts).toHaveLength(1);
    });

    it('L-4: lets the person through when the counter storage is down', async () => {
        db.errors.rpcs.add('auth_locked_until');
        db.errors.rpcs.add('register_auth_failure');
        db.errors.tables.add('auth_attempts');
        expect(await AuthGuardService.lockedUntil(emailKey('a@exemplo.com'))).toBeNull();
        await expect(AuthGuardService.recordFailure('login:email', 'a@exemplo.com')).resolves.toBeUndefined();
        await expect(AuthGuardService.clear('login:email', 'a@exemplo.com')).resolves.toBeUndefined();
    });
});
