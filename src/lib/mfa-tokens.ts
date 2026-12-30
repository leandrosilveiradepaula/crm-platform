import { sealData, unsealData } from 'iron-session';

/**
 * Short-lived sealed tokens of the two-step sign-in. They are encrypted and
 * signed with SESSION_SECRET (iron-session), expire on their own and say what
 * they are for, so a pending sign-in cannot be used as an enrollment token or
 * the other way round.
 */
export type MfaTokenKind = 'login' | 'enroll';

interface Envelope<T> { kind: MfaTokenKind; data: T }

function password(): string {
    const secret = process.env.SESSION_SECRET || '';
    if (secret.length < 32) throw new Error('SESSION_SECRET_MISSING');
    return secret;
}

export async function sealMfaToken<T>(kind: MfaTokenKind, data: T, ttlSeconds: number): Promise<string> {
    const envelope: Envelope<T> = { kind, data };
    return sealData(envelope, { password: password(), ttl: ttlSeconds });
}

/** The data of a token of this kind, or null when it is missing, forged, expired or of another kind. */
export async function openMfaToken<T>(kind: MfaTokenKind, token: string | undefined | null): Promise<T | null> {
    if (!token) return null;
    try {
        const envelope = await unsealData<Envelope<T>>(token, { password: password(), ttl: 0 });
        return envelope && envelope.kind === kind ? envelope.data : null;
    } catch {
        return null;
    }
}
