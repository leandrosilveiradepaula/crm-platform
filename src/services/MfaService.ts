import { createHmac, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSecretBoxReady, openSecret, sealSecret } from '@/lib/secret-box';
import { generateTotpSecret, matchTotp, otpauthUri } from '@/lib/totp';
import { MFA_ISSUER, MFA_RECOVERY_CODE_COUNT, type MfaLoginStep } from '@/config/mfa';

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Application-level two-step sign-in (TOTP). Supabase Auth is not involved:
 * the secret is sealed with the platform key, recovery codes are stored as
 * keyed hashes, and a code is accepted once. The tables are server-only.
 * Unlike the attempt counters, this fails closed: when the state cannot be
 * read, the sign-in does not go on.
 */
export class MfaService {
    /** Normalised form of a recovery code: upper case, no dashes or spaces. */
    static normalizeRecoveryCode(code: string): string {
        return code.toUpperCase().replace(/[\s-]/g, '');
    }

    static recoveryHash(code: string): string {
        const secret = process.env.SESSION_SECRET || '';
        return createHmac('sha256', secret).update(`mfa-recovery:${this.normalizeRecoveryCode(code)}`).digest('hex');
    }

    /** Eight codes like `K7M2P-9XQ4R`, 50 bits each. They are shown once. */
    static generateRecoveryCodes(count = MFA_RECOVERY_CODE_COUNT): string[] {
        return Array.from({ length: count }, () => {
            const bytes = randomBytes(10);
            const chars = Array.from(bytes, (b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]).join('');
            return `${chars.slice(0, 5)}-${chars.slice(5)}`;
        });
    }

    static isReady(): boolean {
        return isSecretBoxReady();
    }

    static async isEnrolled(userId: string): Promise<boolean> {
        const { data, error } = await createAdminClient().from('user_mfa').select('user_id').eq('user_id', userId).maybeSingle();
        if (error) throw new Error('MFA_UNAVAILABLE');
        return !!data;
    }

    static async isRequired(organizationId: string): Promise<boolean> {
        const { data, error } = await createAdminClient().from('organizations').select('require_mfa').eq('id', organizationId).maybeSingle();
        if (error) throw new Error('MFA_UNAVAILABLE');
        return (data as { require_mfa?: boolean } | null)?.require_mfa === true;
    }

    /** What the sign-in must do after the password was accepted. */
    static async loginStep(userId: string, organizationId: string): Promise<MfaLoginStep> {
        const [enrolled, required] = await Promise.all([this.isEnrolled(userId), this.isRequired(organizationId)]);
        if (enrolled) return this.isReady() ? 'verify' : 'unavailable';
        if (!required) return 'none';
        return this.isReady() ? 'enroll' : 'unavailable';
    }

    /** A new unconfirmed secret and the QR code for it. Nothing is stored yet. */
    static async beginEnrollment(account: string): Promise<{ secret: string; qr: string }> {
        if (!this.isReady()) throw new Error('SECRET_BOX_NOT_CONFIGURED');
        const secret = generateTotpSecret();
        const qr = await QRCode.toDataURL(otpauthUri(secret, account, MFA_ISSUER), { margin: 1, width: 192 });
        return { secret, qr };
    }

    /**
     * Stores the enrollment when the code from the app matches the secret, and returns
     * the recovery codes (shown once). Null when the code is wrong.
     */
    static async confirmEnrollment(userId: string, organizationId: string, secret: string, code: string, now = Date.now()): Promise<string[] | null> {
        const step = matchTotp(secret, code, now);
        if (step === null) return null;
        const db = createAdminClient();
        const stored = await db.from('user_mfa').upsert({
            user_id: userId, organization_id: organizationId, secret_sealed: sealSecret(secret), last_step: step, updated_at: new Date(now).toISOString(),
        }, { onConflict: 'user_id' });
        if (stored.error) throw new Error('MFA_UNAVAILABLE');
        return this.replaceRecoveryCodes(userId, organizationId);
    }

    /** Spends the old recovery codes and issues a fresh set. */
    static async replaceRecoveryCodes(userId: string, organizationId: string): Promise<string[]> {
        const db = createAdminClient();
        const removed = await db.from('mfa_recovery_codes').delete().eq('user_id', userId);
        if (removed.error) throw new Error('MFA_UNAVAILABLE');
        const codes = this.generateRecoveryCodes();
        const inserted = await db.from('mfa_recovery_codes').insert(codes.map((code) => ({ user_id: userId, organization_id: organizationId, code_hash: this.recoveryHash(code) })));
        if (inserted.error) throw new Error('MFA_UNAVAILABLE');
        return codes;
    }

    /**
     * True when the code is the person's current app code (once per 30 s step) or an unspent
     * recovery code (spent now). Both consume atomically, so two requests cannot share a code.
     */
    static async verify(userId: string, code: string, now = Date.now()): Promise<boolean> {
        if (typeof code !== 'string' || code.length > 40) return false;
        const db = createAdminClient();
        const { data, error } = await db.from('user_mfa').select('secret_sealed,last_step').eq('user_id', userId).maybeSingle();
        if (error) throw new Error('MFA_UNAVAILABLE');
        const row = data as { secret_sealed: string; last_step: number } | null;
        if (!row) return false;
        const clean = code.replace(/\s/g, '');
        if (/^\d{6}$/.test(clean)) {
            const step = matchTotp(openSecret(row.secret_sealed), clean, now);
            if (step === null || step <= Number(row.last_step)) return false;
            // Only the first request to reach a newer step wins.
            const advanced = await db.from('user_mfa').update({ last_step: step, updated_at: new Date(now).toISOString() }).eq('user_id', userId).lt('last_step', step).select('user_id');
            if (advanced.error) throw new Error('MFA_UNAVAILABLE');
            return Array.isArray(advanced.data) && advanced.data.length === 1;
        }
        if (!/^[A-Z0-9]{10}$/.test(this.normalizeRecoveryCode(clean))) return false;
        const spent = await db.from('mfa_recovery_codes').update({ used_at: new Date(now).toISOString() })
            .eq('user_id', userId).eq('code_hash', this.recoveryHash(clean)).is('used_at', null).select('id');
        if (spent.error) throw new Error('MFA_UNAVAILABLE');
        return Array.isArray(spent.data) && spent.data.length === 1;
    }

    static async recoveryCodesLeft(userId: string): Promise<number> {
        const { data, error } = await createAdminClient().from('mfa_recovery_codes').select('id').eq('user_id', userId).is('used_at', null);
        if (error) throw new Error('MFA_UNAVAILABLE');
        return Array.isArray(data) ? data.length : 0;
    }

    static async disable(userId: string): Promise<void> {
        const db = createAdminClient();
        const [secret, codes] = await Promise.all([db.from('user_mfa').delete().eq('user_id', userId), db.from('mfa_recovery_codes').delete().eq('user_id', userId)]);
        if (secret.error || codes.error) throw new Error('MFA_UNAVAILABLE');
    }

    /** Turns the clinic requirement on or off. Never on without the sealing key. */
    static async setRequirement(organizationId: string, required: boolean): Promise<{ ok: true } | { ok: false; reason: 'not_ready' | 'failed' }> {
        if (required && !this.isReady()) return { ok: false, reason: 'not_ready' };
        const { error } = await createAdminClient().from('organizations').update({ require_mfa: required, updated_at: new Date().toISOString() }).eq('id', organizationId);
        return error ? { ok: false, reason: 'failed' } : { ok: true };
    }

    /** Security events of the two-step sign-in. Best effort: a failed record never stops the person. */
    static async audit(userId: string, organizationId: string, action: string, details: string): Promise<void> {
        try {
            await createAdminClient().from('audit_logs').insert({ user_name: userId, organization_id: organizationId, action: `mfa.${action}`, details, category: 'security' });
        } catch {
            console.error('[mfa] audit record failed');
        }
    }
}
