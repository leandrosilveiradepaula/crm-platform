import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Time-based one-time passwords (RFC 6238 on RFC 4226): HMAC-SHA1, 6 digits,
 * 30 second steps, which is what every authenticator app expects. No library:
 * the algorithm is a page long and the vectors of the RFC are in the tests.
 */
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Steps accepted on each side of the current one (clock drift of the phone). */
export const TOTP_WINDOW = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of bytes) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += BASE32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
    return out;
}

export function base32Decode(text: string): Buffer {
    const clean = text.replace(/[\s=-]/g, '').toUpperCase();
    let bits = 0;
    let value = 0;
    const out: number[] = [];
    for (const char of clean) {
        const index = BASE32.indexOf(char);
        if (index < 0) throw new Error('TOTP_SECRET_INVALID');
        value = (value << 5) | index;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(out);
}

/** A fresh 160-bit secret in the base32 form authenticator apps take. */
export function generateTotpSecret(): string {
    return base32Encode(randomBytes(20));
}

/** The code of one 30 second step. */
export function totpAt(secret: string, step: number, digits = TOTP_DIGITS): string {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
    const offset = hmac[hmac.length - 1] & 15;
    const binary = ((hmac[offset] & 127) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
    return String(binary % 10 ** digits).padStart(digits, '0');
}

export function stepOf(nowMs: number): number {
    return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

/**
 * The step a code belongs to, within the window, or null. The caller keeps the
 * last accepted step and refuses anything not newer, so a code works once.
 */
export function matchTotp(secret: string, code: string, nowMs: number = Date.now()): number | null {
    const clean = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(clean)) return null;
    const current = stepOf(nowMs);
    let found: number | null = null;
    // All steps are compared so the time taken does not say which one matched.
    for (let offset = -TOTP_WINDOW; offset <= TOTP_WINDOW; offset++) {
        const step = current + offset;
        if (step < 0) continue;
        const expected = Buffer.from(totpAt(secret, step));
        if (timingSafeEqual(expected, Buffer.from(clean)) && (found === null || step > found)) found = step;
    }
    return found;
}

/** The address the QR code carries; the app adds the account to its list. */
export function otpauthUri(secret: string, account: string, issuer: string): string {
    const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
    return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}
