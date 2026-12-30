import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, installAuthAttemptRpcs } from './helpers/fake-supabase';

const db = createFakeDb();
let updatePassword: (id: string, attrs: { password: string }) => Promise<{ error: { message: string } | null }>;
(db.client.auth.admin as Record<string, unknown>).updateUserById = (id: string, attrs: { password: string }) => updatePassword(id, attrs);
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));

import { PasswordResetService } from '../src/services/PasswordResetService';
import { hashResetToken } from '../src/lib/reset-token';
import { AUTH_LOCKED_MESSAGE } from '../src/config/auth-guard';
import { RESET_LINK_HOURS, RESET_MESSAGES, RESET_TOKEN_PATTERN, passwordProblem } from '../src/config/password-reset';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSON = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OUTSIDER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const NOW = Date.UTC(2027, 0, 10, 12, 0, 0);
const GOOD = 'Senha#Forte2027';

beforeEach(() => {
    process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
    db.tables = {
        profiles: [
            { id: ADMIN, organization_id: ORG, status: 'active', session_not_before: null },
            { id: PERSON, organization_id: ORG, status: 'active', session_not_before: null },
            { id: OUTSIDER, organization_id: OTHER_ORG, status: 'active', session_not_before: null },
        ],
    };
    db.errors.rpcs.clear();
    installAuthAttemptRpcs(db, () => NOW);
    updatePassword = async () => ({ error: null });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const issue = async (member = PERSON) => {
    const result = await PasswordResetService.issue(ORG, ADMIN, member, NOW);
    if (!result.success) throw new Error(result.error);
    return result;
};
const tokens = () => db.tables.password_reset_tokens ?? [];

describe('password links issued by an administrator', () => {
    it('P-1: stores only the hash, expires in 24 hours and revokes the older link', async () => {
        const first = await issue();
        expect(first.token).toMatch(RESET_TOKEN_PATTERN);
        expect(JSON.stringify(tokens())).not.toContain(first.token);
        expect(tokens()[0]).toMatchObject({ organization_id: ORG, user_id: PERSON, created_by: ADMIN, token_hash: hashResetToken(first.token) });
        expect(new Date(first.expiresAt).getTime()).toBe(NOW + RESET_LINK_HOURS * 3_600_000);

        const second = await issue();
        expect(tokens()).toHaveLength(2);
        expect(tokens()[0].revoked_at).toBeTruthy();
        expect(await PasswordResetService.isUsable(first.token, NOW)).toBe(false);
        expect(await PasswordResetService.isUsable(second.token, NOW)).toBe(true);
    });

    it('P-1: refuses another company, the administrator themself and an inactive person', async () => {
        expect(await PasswordResetService.issue(ORG, ADMIN, OUTSIDER, NOW)).toMatchObject({ success: false });
        expect(await PasswordResetService.issue(ORG, ADMIN, ADMIN, NOW)).toMatchObject({ success: false });
        expect(await PasswordResetService.issue(ORG, ADMIN, 'not-a-uuid', NOW)).toMatchObject({ success: false });
        db.tables.profiles.find((p) => p.id === PERSON)!.status = 'inactive';
        expect(await PasswordResetService.issue(ORG, ADMIN, PERSON, NOW)).toMatchObject({ success: false });
        expect(tokens()).toHaveLength(0);
    });

    it('P-2: sets the password, spends the link and ends the earlier sessions', async () => {
        const { token } = await issue();
        const seen: Array<[string, string]> = [];
        updatePassword = async (id, attrs) => { seen.push([id, attrs.password]); return { error: null }; };
        expect(await PasswordResetService.redeem(token, GOOD, GOOD, '203.0.113.9', NOW + 60_000)).toEqual({ success: true });
        expect(seen).toEqual([[PERSON, GOOD]]);
        expect(tokens()[0].used_at).toBeTruthy();
        expect(db.tables.profiles.find((p) => p.id === PERSON)!.session_not_before).toBe(new Date(NOW + 60_000).toISOString());
        expect(db.tables.profiles.find((p) => p.id === ADMIN)!.session_not_before).toBeNull();
    });

    it('P-3: a second use, an expired link and a made-up link fail with the same message and count against the address', async () => {
        const { token } = await issue();
        await PasswordResetService.redeem(token, GOOD, GOOD, '203.0.113.9', NOW + 1000);
        const again = await PasswordResetService.redeem(token, GOOD, GOOD, '203.0.113.9', NOW + 2000);
        expect(again).toEqual({ success: false, error: RESET_MESSAGES.invalidLink });
        const expired = await issue();
        expect(await PasswordResetService.redeem(expired.token, GOOD, GOOD, '203.0.113.9', NOW + 25 * 3_600_000)).toEqual({ success: false, error: RESET_MESSAGES.invalidLink });
        expect(await PasswordResetService.redeem('f'.repeat(64), GOOD, GOOD, '203.0.113.9', NOW)).toEqual({ success: false, error: RESET_MESSAGES.invalidLink });
        expect(await PasswordResetService.redeem('short', GOOD, GOOD, '203.0.113.9', NOW)).toEqual({ success: false, error: RESET_MESSAGES.invalidLink });
        const counter = (db.tables.auth_attempts ?? []).filter((r) => r.bucket === 'reset:ip');
        expect(counter).toHaveLength(1);
        expect(counter[0].failures).toBe(4);
    });

    it('locks the address after ten wrong links, even for a valid one', async () => {
        for (let i = 0; i < 10; i++) await PasswordResetService.redeem(String(i).repeat(64).slice(0, 64).replace(/[^0-9a-f]/g, 'a'), GOOD, GOOD, '198.51.100.4', NOW);
        const { token } = await issue();
        expect(await PasswordResetService.redeem(token, GOOD, GOOD, '198.51.100.4', NOW)).toEqual({ success: false, error: AUTH_LOCKED_MESSAGE });
        expect(tokens()[0].used_at ?? null).toBeNull();
    });

    it('keeps the link usable when the password is refused, and says why', async () => {
        const { token } = await issue();
        updatePassword = async () => ({ error: { message: 'Password is known to be weak' } });
        expect(await PasswordResetService.redeem(token, GOOD, GOOD, '203.0.113.9', NOW)).toEqual({ success: false, error: RESET_MESSAGES.weakPassword });
        expect(tokens()[0].used_at ?? null).toBeNull();
        updatePassword = async () => ({ error: { message: 'boom' } });
        expect(await PasswordResetService.redeem(token, GOOD, GOOD, '203.0.113.9', NOW)).toEqual({ success: false, error: RESET_MESSAGES.unavailable });
        expect(db.tables.profiles.find((p) => p.id === PERSON)!.session_not_before).toBeNull();
        expect(await PasswordResetService.isUsable(token, NOW)).toBe(true);
    });

    it('does not spend a link when the password is unacceptable', async () => {
        const { token } = await issue();
        expect(await PasswordResetService.redeem(token, 'curta', 'curta', '203.0.113.9', NOW)).toMatchObject({ success: false });
        expect(await PasswordResetService.redeem(token, GOOD, 'outra', '203.0.113.9', NOW)).toMatchObject({ success: false });
        expect(tokens()[0].used_at ?? null).toBeNull();
        expect(passwordProblem('x'.repeat(73))).toMatch(/72/);
    });

    it('refuses a link whose person was archived after it was issued', async () => {
        const { token } = await issue();
        db.tables.profiles.find((p) => p.id === PERSON)!.status = 'inactive';
        expect(await PasswordResetService.redeem(token, GOOD, GOOD, '203.0.113.9', NOW)).toEqual({ success: false, error: RESET_MESSAGES.invalidLink });
    });
});
