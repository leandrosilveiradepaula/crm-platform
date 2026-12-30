import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, generateTotpSecret, matchTotp, otpauthUri, totpAt } from '../src/lib/totp';

// RFC 6238 appendix B: the SHA-1 secret is the ASCII text 12345678901234567890; the RFC prints 8 digits.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
const rfc = (seconds: number) => totpAt(RFC_SECRET, Math.floor(seconds / 30), 8);

describe('TOTP', () => {
    it('matches the RFC 6238 test vectors', () => {
        expect(rfc(59)).toBe('94287082');
        expect(rfc(1111111109)).toBe('07081804');
        expect(rfc(1111111111)).toBe('14050471');
        expect(rfc(1234567890)).toBe('89005924');
        expect(rfc(2000000000)).toBe('69279037');
        expect(rfc(20000000000)).toBe('65353130');
    });

    it('uses 6 digits by default, which are the last 6 of the RFC value', () => {
        expect(totpAt(RFC_SECRET, Math.floor(59 / 30))).toBe('287082');
    });

    it('round-trips base32 and rejects other characters', () => {
        const bytes = Buffer.from([1, 2, 3, 250, 251, 252, 0, 99]);
        expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
        expect(base32Decode('gezd gndv-gy3t==')).toEqual(base32Decode('GEZDGNDVGY3T'));
        expect(() => base32Decode('A1!')).toThrow('TOTP_SECRET_INVALID');
    });

    it('generates a 160-bit secret in base32', () => {
        const secret = generateTotpSecret();
        expect(secret).toMatch(/^[A-Z2-7]{32}$/);
        expect(base32Decode(secret)).toHaveLength(20);
        expect(generateTotpSecret()).not.toBe(secret);
    });

    it('accepts the current step and one on each side, and says which step matched', () => {
        const now = 1_700_000_000_000;
        const current = Math.floor(now / 30_000);
        expect(matchTotp(RFC_SECRET, totpAt(RFC_SECRET, current), now)).toBe(current);
        expect(matchTotp(RFC_SECRET, totpAt(RFC_SECRET, current - 1), now)).toBe(current - 1);
        expect(matchTotp(RFC_SECRET, totpAt(RFC_SECRET, current + 1), now)).toBe(current + 1);
        expect(matchTotp(RFC_SECRET, totpAt(RFC_SECRET, current - 2), now)).toBeNull();
        expect(matchTotp(RFC_SECRET, totpAt(RFC_SECRET, current + 2), now)).toBeNull();
    });

    it('ignores spaces and refuses anything that is not six digits', () => {
        const now = 1_700_000_000_000;
        const code = totpAt(RFC_SECRET, Math.floor(now / 30_000));
        expect(matchTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now)).not.toBeNull();
        for (const bad of ['', '12345', '1234567', 'abcdef', '12 34']) expect(matchTotp(RFC_SECRET, bad, now)).toBeNull();
    });

    it('builds the address the authenticator apps read', () => {
        const uri = otpauthUri('ABC234', 'pessoa@exemplo.com.br', 'CRM Platform');
        expect(uri).toBe('otpauth://totp/CRM%20Platform:pessoa%40exemplo.com.br?secret=ABC234&issuer=CRM%20Platform&algorithm=SHA1&digits=6&period=30');
    });
});
