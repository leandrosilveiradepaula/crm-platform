import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Server-side encryption for third-party credentials saved by an organization
 * (e.g. the virtual assistant's AI provider key). AES-256-GCM with the key in
 * CRM_SECRETS_KEY (32 bytes, base64). Values never leave the server decrypted.
 */
const VERSION = 'v1';

function keyFrom(raw: string | undefined): Buffer | null {
    if (!raw) return null;
    try {
        const key = Buffer.from(raw, 'base64');
        return key.length === 32 ? key : null;
    } catch {
        return null;
    }
}

function secretKey(): Buffer | null {
    return keyFrom(process.env.CRM_SECRETS_KEY);
}

/** The key that was current before a rotation; values sealed with it still open (docs/OPERATIONS_RUNBOOKS.md). */
function previousKey(): Buffer | null {
    return keyFrom(process.env.CRM_SECRETS_KEY_PREVIOUS);
}

export function isSecretBoxReady(): boolean {
    return secretKey() !== null;
}

export function sealSecret(plain: string): string {
    const key = secretKey();
    if (!key) throw new Error('SECRET_BOX_NOT_CONFIGURED');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function openSecret(sealed: string): string {
    const key = secretKey();
    if (!key) throw new Error('SECRET_BOX_NOT_CONFIGURED');
    const [version, iv, tag, data] = sealed.split(':');
    if (version !== VERSION || !iv || !tag || !data) throw new Error('SECRET_BOX_INVALID');
    const attempt = (candidate: Buffer) => {
        const decipher = createDecipheriv('aes-256-gcm', candidate, Buffer.from(iv, 'base64'));
        decipher.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
    };
    try {
        return attempt(key);
    } catch (error) {
        // After a rotation, values still sealed with the previous key open until they are saved again.
        const previous = previousKey();
        if (!previous) throw error;
        return attempt(previous);
    }
}
