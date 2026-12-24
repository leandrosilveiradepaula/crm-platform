import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ runs: 0 }));
vi.mock('@/services/ProfessionalPayoutService', () => ({ ProfessionalPayoutService: { runClosing: async () => { fixture.runs++; return { ok: true }; } } }));
vi.mock('@/services/MonthlyBillingPreviewService', () => ({ MonthlyBillingPreviewService: { runAutomaticIssuance: async () => { fixture.runs++; return { ok: true }; } } }));
vi.mock('@/services/MonthlyPixWhatsAppService', () => ({ MonthlyPixWhatsAppService: { runAutomaticNotifications: async () => ({ ok: true }) } }));

import { GET as payouts } from '../src/app/api/cron/professional-payouts/route';
import { GET as issuance } from '../src/app/api/cron/monthly-pix-issuance/route';
import { buildPixPayload } from '../src/config/pix';

const call = (handler: (request: Request) => Promise<Response>, header?: string) =>
    handler(new Request('https://example.test/cron', { headers: header ? { authorization: header } : {} }));

beforeEach(() => { fixture.runs = 0; process.env.CRON_SECRET = 'a-secret-with-16-chars'; });

describe.each([['professional-payouts', payouts], ['monthly-pix-issuance', issuance]])('cron %s', (_name, handler) => {
    it('refuses a missing, wrong or short secret and runs nothing', async () => {
        expect((await call(handler)).status).toBe(401);
        expect((await call(handler, 'Bearer wrong-secret-value-here')).status).toBe(401);
        process.env.CRON_SECRET = 'short';
        expect((await call(handler, 'Bearer short')).status).toBe(401);
        process.env.CRON_SECRET = '';
        expect((await call(handler, 'Bearer ')).status).toBe(401);
        expect(fixture.runs).toBe(0);
    });

    it('runs with the right secret', async () => {
        expect((await call(handler, 'Bearer a-secret-with-16-chars')).status).toBe(200);
        expect(fixture.runs).toBeGreaterThan(0);
    });
});

describe('static Pix payload', () => {
    const recipient = { key: 'clinic@example.test', name: 'Clinica Exemplo', city: 'Sao Paulo' };
    const base = { recipient, amountCents: 15050, txid: 'ABC123def456' };

    it('carries the amount, the TxID and a CRC16 that matches', () => {
        const payload = buildPixPayload(base);
        expect(payload).toContain('150.50');
        expect(payload).toContain('0512ABC123def456');
        const body = payload.slice(0, -4);
        let crc = 0xffff;
        for (const char of body) { crc ^= char.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
        expect(payload.slice(-4)).toBe(crc.toString(16).toUpperCase().padStart(4, '0'));
    });

    it('rejects bad values', () => {
        expect(() => buildPixPayload({ ...base, amountCents: 0 })).toThrow('INVALID_PIX_CHARGE');
        expect(() => buildPixPayload({ ...base, amountCents: 1.5 })).toThrow('INVALID_PIX_CHARGE');
        expect(() => buildPixPayload({ ...base, txid: 'has space' })).toThrow('INVALID_PIX_CHARGE');
        expect(() => buildPixPayload({ ...base, txid: 'x'.repeat(26) })).toThrow('INVALID_PIX_CHARGE');
        expect(() => buildPixPayload({ ...base, recipient: { ...recipient, key: '' } })).toThrow('INVALID_PIX_CHARGE');
        expect(() => buildPixPayload({ ...base, recipient: { ...recipient, city: '' } })).toThrow('INVALID_PIX_CHARGE');
    });
});
