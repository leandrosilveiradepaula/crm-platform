import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createFakeDb } from './helpers/fake-supabase';

const db = createFakeDb();
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));

import { MfaService } from '../src/services/MfaService';
import { totpAt } from '../src/lib/totp';
import { openSecret } from '../src/lib/secret-box';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG = '11111111-1111-4111-8111-111111111111';
const NOW = 1_800_000_000_000;
const stepOf = (now: number) => Math.floor(now / 30_000);

beforeEach(() => {
    process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
    process.env.CRM_SECRETS_KEY = randomBytes(32).toString('base64');
    delete process.env.CRM_SECRETS_KEY_PREVIOUS;
    db.errors.tables.clear();
    db.tables = { organizations: [{ id: ORG, name: 'Clínica', status: 'active', require_mfa: false }] };
});

async function enroll() {
    const { secret } = await MfaService.beginEnrollment('pessoa@exemplo.com.br');
    const codes = await MfaService.confirmEnrollment(USER, ORG, secret, totpAt(secret, stepOf(NOW)), NOW);
    return { secret, codes: codes! };
}

describe('MfaService', () => {
    it('M-1: enrolling stores a sealed secret (never the plain one) and eight hashed recovery codes', async () => {
        const { secret, codes } = await enroll();
        expect(codes).toHaveLength(8);
        const stored = db.tables.user_mfa[0];
        expect(stored.secret_sealed).not.toContain(secret);
        expect(openSecret(String(stored.secret_sealed))).toBe(secret);
        expect(stored.last_step).toBe(stepOf(NOW));
        const hashes = db.tables.mfa_recovery_codes.map((row) => String(row.code_hash));
        expect(hashes).toHaveLength(8);
        for (const code of codes) {
            expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
            expect(hashes).toContain(MfaService.recoveryHash(code));
            expect(JSON.stringify(db.tables.mfa_recovery_codes)).not.toContain(code);
        }
        expect(await MfaService.isEnrolled(USER)).toBe(true);
    });

    it('M-1: a wrong code at confirmation stores nothing', async () => {
        const { secret } = await MfaService.beginEnrollment('pessoa@exemplo.com.br');
        expect(await MfaService.confirmEnrollment(USER, ORG, secret, '000000', NOW)).toBeNull();
        expect(db.tables.user_mfa ?? []).toHaveLength(0);
    });

    it('M-1: the QR code is an image of the app address', async () => {
        const { qr } = await MfaService.beginEnrollment('pessoa@exemplo.com.br');
        expect(qr).toMatch(/^data:image\/png;base64,/);
    });

    it('M-2/M-3: a code from the app works once; the same step is refused the second time', async () => {
        const { secret } = await enroll();
        const next = NOW + 30_000;
        const code = totpAt(secret, stepOf(next));
        expect(await MfaService.verify(USER, code, next)).toBe(true);
        expect(await MfaService.verify(USER, code, next)).toBe(false);
        // The step before the one already used is also refused (replay inside the window).
        expect(await MfaService.verify(USER, totpAt(secret, stepOf(NOW)), next)).toBe(false);
    });

    it('M-3: two requests with the same new step cannot both win', async () => {
        const { secret } = await enroll();
        const next = NOW + 30_000;
        const code = totpAt(secret, stepOf(next));
        const results = await Promise.all([MfaService.verify(USER, code, next), MfaService.verify(USER, code, next)]);
        expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('M-2: a wrong or malformed code is refused', async () => {
        await enroll();
        for (const bad of ['000000', '', 'abc', 'x'.repeat(60), '12345']) expect(await MfaService.verify(USER, bad, NOW + 30_000)).toBe(false);
    });

    it('M-4: a recovery code works once, in any case and with or without the dash', async () => {
        const { codes } = await enroll();
        expect(await MfaService.verify(USER, codes[0].toLowerCase().replace('-', ' '), NOW)).toBe(true);
        expect(await MfaService.verify(USER, codes[0], NOW)).toBe(false);
        expect(await MfaService.verify(USER, codes[1], NOW)).toBe(true);
        expect(await MfaService.recoveryCodesLeft(USER)).toBe(6);
    });

    it('M-4: a recovery code of another person is refused', async () => {
        const { codes } = await enroll();
        expect(await MfaService.verify('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', codes[0], NOW)).toBe(false);
    });

    it('renewing the recovery codes spends the old ones', async () => {
        const { codes } = await enroll();
        const fresh = await MfaService.replaceRecoveryCodes(USER, ORG);
        expect(await MfaService.verify(USER, codes[0], NOW)).toBe(false);
        expect(await MfaService.verify(USER, fresh[0], NOW)).toBe(true);
    });

    it('M-7: disabling removes the secret and the codes', async () => {
        await enroll();
        await MfaService.disable(USER);
        expect(await MfaService.isEnrolled(USER)).toBe(false);
        expect(db.tables.mfa_recovery_codes).toHaveLength(0);
    });

    it('M-5: login step is verify when enrolled, enroll when required, none otherwise', async () => {
        expect(await MfaService.loginStep(USER, ORG)).toBe('none');
        db.tables.organizations[0].require_mfa = true;
        expect(await MfaService.loginStep(USER, ORG)).toBe('enroll');
        await enroll();
        expect(await MfaService.loginStep(USER, ORG)).toBe('verify');
        db.tables.organizations[0].require_mfa = false;
        expect(await MfaService.loginStep(USER, ORG)).toBe('verify');
    });

    it('M-5: without the sealing key enforcement and verification are unavailable, not skipped', async () => {
        db.tables.organizations[0].require_mfa = true;
        delete process.env.CRM_SECRETS_KEY;
        expect(await MfaService.loginStep(USER, ORG)).toBe('unavailable');
        await expect(MfaService.beginEnrollment('a@b.co')).rejects.toThrow('SECRET_BOX_NOT_CONFIGURED');
    });

    it('fails closed when the state cannot be read', async () => {
        db.errors.tables.add('user_mfa');
        await expect(MfaService.loginStep(USER, ORG)).rejects.toThrow('MFA_UNAVAILABLE');
        await expect(MfaService.verify(USER, '123456')).rejects.toThrow('MFA_UNAVAILABLE');
    });

    it('M-6: the clinic requirement cannot be turned on without the key, and turns off freely', async () => {
        delete process.env.CRM_SECRETS_KEY;
        expect(await MfaService.setRequirement(ORG, true)).toEqual({ ok: false, reason: 'not_ready' });
        expect(db.tables.organizations[0].require_mfa).toBe(false);
        process.env.CRM_SECRETS_KEY = randomBytes(32).toString('base64');
        expect(await MfaService.setRequirement(ORG, true)).toEqual({ ok: true });
        expect(db.tables.organizations[0].require_mfa).toBe(true);
        delete process.env.CRM_SECRETS_KEY;
        expect(await MfaService.setRequirement(ORG, false)).toEqual({ ok: true });
    });

    it('a secret sealed with the previous key still opens after a rotation', async () => {
        const { secret } = await enroll();
        const previous = process.env.CRM_SECRETS_KEY!;
        process.env.CRM_SECRETS_KEY = randomBytes(32).toString('base64');
        await expect(MfaService.verify(USER, totpAt(secret, stepOf(NOW + 30_000)), NOW + 30_000)).rejects.toThrow();
        process.env.CRM_SECRETS_KEY_PREVIOUS = previous;
        expect(await MfaService.verify(USER, totpAt(secret, stepOf(NOW + 30_000)), NOW + 30_000)).toBe(true);
    });

    it('audit never throws', async () => {
        db.errors.tables.add('audit_logs');
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await expect(MfaService.audit(USER, ORG, 'enabled', 'x')).resolves.toBeUndefined();
    });
});
