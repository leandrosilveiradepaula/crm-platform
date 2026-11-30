import { createHmac, timingSafeEqual } from 'node:crypto';

/** Constant-time check of Meta's `X-Hub-Signature-256: sha256=<hex>` header over the raw body. */
export function verifyHubSignature(rawBody: string, header: string | null, appSecret: string): boolean {
    const match = /^sha256=([a-f0-9]{64})$/i.exec(header?.trim() || '');
    if (!match) return false;
    const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
    const received = Buffer.from(match[1], 'hex');
    return received.length === expected.length && timingSafeEqual(received, expected);
}
