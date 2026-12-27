import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    appointment: null as Record<string, unknown> | null,
    upserts: [] as Record<string, unknown>[],
    uploads: [] as { path: string; contentType: string }[],
    uploadError: false,
    installment: null as Record<string, unknown> | null,
    signed: [] as string[],
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: (table: string) => {
        const builder: Record<string, unknown> = {
            select: () => builder, eq: () => builder,
            maybeSingle: async () => ({ data: table === 'appointments' ? db.appointment : db.installment, error: null }),
            upsert: async (row: Record<string, unknown>) => { db.upserts.push(row); return { error: null }; },
        };
        return builder;
    },
    storage: { from: () => ({
        upload: async (path: string, _bytes: unknown, options: { contentType: string }) => { db.uploads.push({ path, contentType: options.contentType }); return { error: db.uploadError ? { message: 'x' } : null }; },
        createSignedUrl: async (path: string) => { db.signed.push(path); return { data: { signedUrl: 'https://example.test/signed' }, error: null }; },
        remove: async () => ({ error: null }),
    }) },
}) }));

import { AGENT_REPLIES_PER_HOUR, agentRepliesInLastHour } from '../src/config/service-agent';
import { RefundReceiptService } from '../src/services/RefundReceiptService';
import { sniffMime } from '../src/services/PixReceiptService';
import { AppointmentPlanService } from '../src/services/AppointmentPlanService';

const ORG = '11111111-1111-4111-8111-111111111111';
const APPT = '22222222-2222-4222-8222-222222222222';
const file = (bytes: number[], name = 'x.bin') => new File([new Uint8Array(bytes)], name);

beforeEach(() => { db.appointment = null; db.upserts = []; db.uploads = []; db.uploadError = false; db.installment = null; db.signed = []; });

describe('limit of assistant replies', () => {
    const now = Date.parse('2026-12-27T12:00:00Z');
    const sent = (minutesAgo: number, senderType = 'agent') => ({ senderType, createdAt: new Date(now - minutesAgo * 60_000).toISOString() });

    it('counts only the assistant, only in the last hour', () => {
        expect(agentRepliesInLastHour([sent(5), sent(30), sent(59), sent(61), sent(10, 'contact'), sent(10, 'user')], now)).toBe(3);
        expect(agentRepliesInLastHour([], now)).toBe(0);
    });

    it('is reached after the configured number of replies', () => {
        const replies = Array.from({ length: AGENT_REPLIES_PER_HOUR }, (_, index) => sent(index + 1));
        expect(agentRepliesInLastHour(replies, now)).toBeGreaterThanOrEqual(AGENT_REPLIES_PER_HOUR);
        expect(agentRepliesInLastHour(replies.slice(1), now)).toBeLessThan(AGENT_REPLIES_PER_HOUR);
    });
});

describe('limit in the assistant reply', () => {
    it('is checked before the model is called and hands over to the team', () => {
        const source = readFileSync('src/services/WhatsAppService.ts', 'utf8');
        const reply = source.slice(source.indexOf('static async agentReply'));
        const limit = reply.indexOf('agentRepliesInLastHour(');
        expect(limit).toBeGreaterThan(-1);
        expect(limit).toBeLessThan(reply.indexOf('ServiceAgentLlmService.reply('));
        expect(reply.slice(limit, limit + 500)).toContain("handToTeam(");
    });
});

describe('receipt files', () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];

    it('recognises the real file type, not the name', () => {
        expect(sniffMime(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1]))).toBe('application/pdf');
        expect(sniffMime(new Uint8Array(png))).toBe('image/png');
        expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff, 0]))).toBe('image/jpeg');
        expect(sniffMime(new Uint8Array([0x4d, 0x5a, 0x90, 0, 3]))).toBeNull(); // an .exe renamed to .pdf
    });

    it('stores a refund receipt privately under the organization, and refuses anything else', async () => {
        const stored = await RefundReceiptService.store(ORG, file(png, 'recibo.pdf'));
        expect(stored).toMatchObject({ ok: true, mime: 'image/png' });
        expect(db.uploads[0].path.startsWith(`refunds/${ORG}/`)).toBe(true);
        expect(db.uploads[0].path.endsWith('.png')).toBe(true);
        expect(await RefundReceiptService.store(ORG, new File([], 'vazio.pdf'))).toMatchObject({ ok: false });
        expect(await RefundReceiptService.store(ORG, file([0x4d, 0x5a, 0x90, 0, 3], 'virus.pdf'))).toMatchObject({ ok: false });
        db.uploadError = true;
        expect(await RefundReceiptService.store(ORG, file(png))).toMatchObject({ ok: false });
        expect(db.uploads).toHaveLength(2);
    });

    it('opens a refund receipt only for an id that is a uuid and a path of the organization', async () => {
        expect(await RefundReceiptService.url(ORG, 'not-a-uuid')).toBeNull();
        db.installment = { receipt_path: 'refunds/other-org/a.png' };
        expect(await RefundReceiptService.url(ORG, APPT)).toBeNull();
        db.installment = { receipt_path: `refunds/${ORG}/a.png` };
        expect(await RefundReceiptService.url(ORG, APPT)).toBe('https://example.test/signed');
        expect(db.signed).toEqual([`refunds/${ORG}/a.png`]);
    });
});

describe('plan authorization of an appointment', () => {
    it('refuses an appointment that does not use plan rules', async () => {
        await expect(AppointmentPlanService.recordToken(ORG, 'user', 'bad', 'T')).rejects.toThrow('Consulta inválida.');
        db.appointment = { id: APPT, lead_id: 'l', service_id: 's', starts_at: '2026-12-28T12:00:00Z', status: 'cancelled', attendance: null, provider: 'crm' };
        await expect(AppointmentPlanService.recordToken(ORG, 'user', APPT, 'T')).rejects.toThrow('Esta consulta não usa as regras do plano.');
        db.appointment = { id: APPT, lead_id: 'l', service_id: 's', starts_at: '2026-12-28T12:00:00Z', status: 'confirmed', attendance: null, provider: 'simulated' };
        await expect(AppointmentPlanService.recordToken(ORG, 'user', APPT, 'T')).rejects.toThrow('Esta consulta não usa as regras do plano.');
    });

    it('cleans the token and clears it when empty', async () => {
        db.appointment = { id: APPT, lead_id: 'l', service_id: 's', starts_at: '2026-12-28T12:00:00Z', status: 'confirmed', attendance: null, provider: 'crm' };
        await AppointmentPlanService.recordToken(ORG, 'user', APPT, ' AB\u0000 12\n34 ');
        expect(db.upserts[0]).toMatchObject({ organization_id: ORG, appointment_id: APPT, token: 'AB 12 34', token_recorded_by: 'user' });
        await AppointmentPlanService.recordToken(ORG, 'user', APPT, '   ');
        expect(db.upserts[1]).toMatchObject({ token: null, token_recorded_by: null });
    });

    it('accepts only the two particular reasons', async () => {
        await expect(AppointmentPlanService.confirmParticular(ORG, 'user', APPT, 'card')).rejects.toThrow('Motivo inválido.');
        await expect(AppointmentPlanService.confirmParticular(ORG, 'user', APPT, undefined)).rejects.toThrow('Motivo inválido.');
        expect(db.upserts).toHaveLength(0);
    });
});
