import { createHash, randomBytes } from 'node:crypto';

/** A new password link token: 256 random bits as 64 hex characters. Only its hash is stored. */
export function newResetToken(): string {
    return randomBytes(32).toString('hex');
}

/** SHA-256 hex of the token; the operator script computes the same value. */
export function hashResetToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}
