import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    uploads: [] as string[], removed: [] as string[], sequence: 0,
    line: 'cloud' as 'cloud' | 'evolution',
    matches: [] as Array<{ id: string; source: string }>,
}));

/** A small in-memory stand-in for the parts of the Supabase client these flows use. */
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: (table: string) => {
        const filters: Array<(row: Row) => boolean> = [];
        let action: { kind: 'select' | 'insert' | 'update' | 'delete' | 'upsert'; values?: Row; options?: { onConflict?: string; ignoreDuplicates?: boolean } } = { kind: 'select' };
        let counting = false;
        const rows = () => (db.tables[table] ??= []);
        const run = () => {
            if (action.kind === 'insert') {
                const row = { id: `id-${++db.sequence}`, ...action.values };
                rows().push(row);
                return { data: [row], error: null };
            }
            if (action.kind === 'upsert') {
                const keys = (action.options?.onConflict ?? 'id').split(',');
                const existing = rows().find((row) => keys.every((key) => row[key] === action.values![key]));
                if (!existing) rows().push({ ...action.values });
                else if (!action.options?.ignoreDuplicates) Object.assign(existing, action.values);
                return { data: null, error: null };
            }
            const found = rows().filter((row) => filters.every((test) => test(row)));
            if (action.kind === 'update') found.forEach((row) => Object.assign(row, action.values));
            if (action.kind === 'delete') db.tables[table] = rows().filter((row) => !found.includes(row));
            return { data: found, error: null, ...(counting ? { count: found.length } : {}) };
        };
        const query: Record<string, unknown> = {
            select: (_columns?: string, options?: { count?: string }) => { counting = Boolean(options?.count); return query; },
            insert: (values: Row | Row[]) => { action = { kind: 'insert', values: Array.isArray(values) ? values[0] : values }; return query; },
            update: (values: Row) => { action = { kind: 'update', values }; return query; },
            delete: () => { action = { kind: 'delete' }; return query; },
            upsert: (values: Row, options?: { onConflict?: string; ignoreDuplicates?: boolean }) => { action = { kind: 'upsert', values, options }; return query; },
            eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return query; },
            in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return query; },
            is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return query; },
            or: () => { filters.push((row) => !row.phone); return query; },
            gt: (column: string, value: string) => { filters.push((row) => String(row[column]) > value); return query; },
            lt: (column: string, value: string) => { filters.push((row) => String(row[column]) < value); return query; },
            gte: () => query, order: () => query, limit: () => query, range: () => query,
            maybeSingle: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
            single: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
            then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
        };
        return query;
    },
    storage: { from: () => ({
        upload: async (path: string) => { db.uploads.push(path); return { error: null }; },
        remove: async (paths: string[]) => { db.removed.push(...paths); return { error: null }; },
    }) },
}) }));

vi.mock('@/services/ChannelConnectionService', () => ({ ChannelConnectionService: {
    row: async () => ({ external_id: '1555000000', enabled: true }), secrets: () => ({ accessToken: 'token' }), touch: async () => undefined,
} }));
vi.mock('@/services/EvolutionService', () => ({ EvolutionError: class extends Error {}, describeEvolutionError: () => '', EvolutionService: {
    line: async () => db.line === 'evolution' ? { instance: 'x' } : null, sendText: async () => ({ id: 'evo-1' }),
} }));
vi.mock('@/services/LeadService', () => ({ LeadService: {
    findByPhone: async (_org: string, phone: string, excluded?: string) => phone ? db.matches.filter((item) => item.id !== excluded) : [],
    createIntegrationLead: async (organizationId: string, lead: Row, externalRef: string) => {
        (db.tables.leads ??= []).push({ id: `lead-${++db.sequence}`, organization_id: organizationId, external_ref: externalRef, ...lead });
        return 'created';
    },
    recordEvent: async () => undefined, latestConversationId: async () => null,
} }));
vi.mock('@/services/FinancialGuardianService', () => ({ FinancialGuardianService: { patientByPhone: async () => null } }));
vi.mock('@/services/SettingsService', () => ({ SettingsService: { getLeadFunnelSettings: async () => null } }));
vi.mock('@/services/SessionNoteService', () => ({ SessionNoteService: { professionalFor: async () => null, handleReply: async () => false } }));
vi.mock('@/services/ProfessionalPayoutService', () => ({ ProfessionalPayoutService: { professionalFor: async () => null } }));
vi.mock('@/services/ServiceFlowService', () => ({ TEAM_QUEUE: 'Equipe', ServiceFlowService: { teamMemberFor: async () => null } }));
vi.mock('@/services/AlertService', () => ({ AlertService: { syncConversation: async () => undefined, checkRisk: async () => undefined, tryRaise: async () => undefined } }));
vi.mock('@/services/ServiceAgentLlmService', () => ({ ServiceAgentLlmService: { openAiKey: async () => ({ apiKey: 'k' }) }, cleanCid: () => null }));

import { WhatsAppService } from '../src/services/WhatsAppService';
import { SchedulingService } from '../src/services/SchedulingService';
import { TranscriptionService } from '../src/services/TranscriptionService';
import { PatientMinorService } from '../src/services/PatientMinorService';
import { parseWhatsAppWebhook, type WhatsAppInbound } from '../src/config/whatsapp';
import { summarizeWhatsAppCharges } from '../src/config/whatsapp-usage';
import { isMinorOn, validBirthDate } from '../src/config/patient-minor';
import { cleanVideoUrl, reminderMessage, sanitizeSchedulingSettings, videoLinkFor } from '../src/config/scheduling';

const ORG = 'org-a';
const USER_ID = 'BR.13491208655302741918';
const LEAD = '33333333-3333-4333-8333-333333333333';
const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
let answered = 0;

beforeEach(() => {
    db.tables = {}; db.uploads = []; db.removed = []; db.sequence = 0; db.line = 'cloud'; db.matches = []; sent.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
        sent.push({ url: String(url), body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ messages: [{ id: `wamid.${++answered}` }] }), { status: 200 });
    }));
});
afterEach(() => vi.unstubAllGlobals());

const delivery = (value: Row) => parseWhatsAppWebhook({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1555000000' }, ...value } }] }],
})[0];
const hidden = { contacts: [{ profile: { name: 'Ana', username: 'ana.l' }, user_id: USER_ID }] };
const text = (id: string, extra: Row = {}) => ({ id, from_user_id: USER_ID, timestamp: '1800000000', type: 'text', text: { body: 'Olá' }, ...extra });
const shared = (origin: string) => text('m2', { type: 'contacts', contacts: [{ origin, phones: [{ phone: '+55 51 99999-0000', wa_id: '5551999990000' }] }] });
const inbound = (value: Row): WhatsAppInbound => delivery(value).inbound[0];
const conversations = () => db.tables.omnichannel_conversations ?? [];

describe('WhatsApp usernames', () => {
    it('reads a message that carries only the user ID, and ignores one with neither ID nor phone', () => {
        expect(inbound({ ...hidden, messages: [text('m1')] })).toMatchObject({ waId: '', userId: USER_ID, name: 'Ana', text: 'Olá' });
        expect(delivery({ messages: [{ id: 'm1', type: 'text', text: { body: 'x' } }] }).inbound).toEqual([]);
        expect(inbound({ contacts: [{ profile: { username: 'ana.l' }, user_id: USER_ID }], messages: [text('m1')] }).name).toBe('@ana.l');
    });

    it('takes the phone only from the share button, never from a forwarded card', () => {
        expect(inbound({ ...hidden, messages: [shared('contact_request')] })).toMatchObject({ waId: '5551999990000', text: '[Telefone compartilhado]' });
        expect(inbound({ ...hidden, messages: [shared('other')] })).toMatchObject({ waId: '', text: '[Contato compartilhado]' });
    });

    it('opens the conversation by ID, asks for the phone and replies with recipient', async () => {
        const result = await WhatsAppService.receive(ORG, inbound({ ...hidden, messages: [text('m1')] }));
        expect(result).toMatchObject({ askPhone: true, leadCreated: true, duplicate: false });
        expect(conversations()[0]).toMatchObject({ external_id: USER_ID, wa_user_id: USER_ID, contact_phone: null });
        expect(db.tables.leads[0]).toMatchObject({ contact_name: 'Ana', phone: '' });

        await WhatsAppService.requestPhone(ORG, result.conversationId);
        expect(sent[0].body).toMatchObject({ recipient: USER_ID, type: 'interactive', interactive: { type: 'request_contact_info' } });
        expect(sent[0].body).not.toHaveProperty('to');

        conversations()[0].last_inbound_at = new Date().toISOString();
        expect(await WhatsAppService.sendTeamReply(ORG, result.conversationId, 'user-1', 'Oi')).toMatchObject({ ok: true });
        expect(sent[1].body).toMatchObject({ recipient: USER_ID, type: 'text' });
        expect(sent[1].body).not.toHaveProperty('to');
    });

    it('says why the unofficial connection cannot reach a contact without phone', async () => {
        const result = await WhatsAppService.receive(ORG, inbound({ ...hidden, messages: [text('m1')] }));
        conversations()[0].last_inbound_at = new Date().toISOString();
        db.line = 'evolution';
        expect(await WhatsAppService.sendTeamReply(ORG, result.conversationId, 'user-1', 'Oi')).toMatchObject({ ok: false, message: expect.stringContaining('não compartilhou o telefone') });
    });

    it('gives the conversation the shared phone and the lead its number', async () => {
        const first = await WhatsAppService.receive(ORG, inbound({ ...hidden, messages: [text('m1')] }));
        const second = await WhatsAppService.receive(ORG, inbound({ ...hidden, messages: [shared('contact_request')] }));
        expect(second.conversationId).toBe(first.conversationId);
        expect(conversations()).toHaveLength(1);
        expect(conversations()[0]).toMatchObject({ external_id: '5551999990000', wa_user_id: USER_ID });
        expect(String(db.tables.leads[0].phone).replace(/\D/g, '')).toContain('51999990000');
    });

    it('joins the chat to the patient who already has that phone', async () => {
        await WhatsAppService.receive(ORG, inbound({ ...hidden, messages: [text('m1')] }));
        db.matches = [{ id: 'patient-1', source: 'Indicação' }];
        await WhatsAppService.receive(ORG, inbound({ ...hidden, messages: [shared('contact_request')] }));
        expect(conversations()[0].lead_id).toBe('patient-1');
        expect(db.tables.leads[0].phone).toBe('');
    });

    it('keeps one conversation when a known person writes again without the phone', async () => {
        const first = await WhatsAppService.receive(ORG, inbound({
            contacts: [{ profile: { name: 'Ana' }, wa_id: '5551999990000', user_id: USER_ID }],
            messages: [text('m1', { from: '5551999990000' })],
        }));
        const again = await WhatsAppService.receive(ORG, inbound({ ...hidden, messages: [text('m2')] }));
        expect(again.conversationId).toBe(first.conversationId);
        expect(again.askPhone).toBeUndefined();
        expect(conversations()).toHaveLength(1);
    });
});

describe('WhatsApp message count', () => {
    const status = (pricing: Row) => delivery({ statuses: [{ id: 'wamid.9', status: 'sent', timestamp: '1800000000', pricing }] }).statuses[0];

    it('keeps one record per priced message', async () => {
        const priced = status({ billable: true, pricing_model: 'PMP', type: 'regular', category: 'utility' });
        await WhatsAppService.applyStatus(ORG, priced);
        await WhatsAppService.applyStatus(ORG, { ...priced, status: 'delivered' });
        expect(db.tables.whatsapp_message_charges).toEqual([expect.objectContaining({ category: 'utility', pricing_type: 'regular' })]);
        // Meta's ID can embed the number: the row that survives erasure keeps only its hash.
        expect(JSON.stringify(db.tables.whatsapp_message_charges)).not.toContain('wamid');
        expect(db.tables.whatsapp_message_charges[0].message_hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('separates what was charged, the free allowance and other free messages', () => {
        expect(summarizeWhatsAppCharges([
            { category: 'utility', pricing_type: 'regular', subtype: null },
            { category: 'service', pricing_type: 'regular', subtype: null },
            { category: 'utility', pricing_type: 'regular', subtype: null },
            { category: 'service', pricing_type: 'free_customer_service', subtype: 'free_tier' },
            { category: 'utility', pricing_type: 'free_customer_service', subtype: null },
        ])).toEqual({ charged: 3, chargedByCategory: [{ label: 'Utilidade', count: 2 }, { label: 'Atendimento', count: 1 }], freeAllowanceUsed: 1, otherFree: 1 });
    });
});

describe('transcription', () => {
    it('sends no patient name to the provider', async () => {
        let prompt = '';
        const fetcher = vi.fn(async (_url: unknown, init: { body: FormData }) => {
            prompt = String(init.body.get('prompt'));
            return new Response(JSON.stringify({ text: 'anotação' }), { status: 200 });
        });
        expect(await TranscriptionService.transcribe(ORG, new Uint8Array([1]), 'audio/ogg', fetcher as unknown as typeof fetch)).toEqual({ ok: true, text: 'anotação' });
        expect(prompt).toBe('Anotação de um atendimento de psicologia, em português do Brasil.');
        expect(readFileSync('src/services/SessionNoteService.ts', 'utf8')).toContain('TranscriptionService.transcribe(organizationId, file.bytes, file.mimeType);');
    });
});

describe('patients under 18', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    const record = () => ({ organization_id: ORG, lead_id: LEAD, birth_date: '2015-03-10' });
    const save = (input: Partial<{ guardianName: string; signedOn: string; file: Uint8Array | null }>) => PatientMinorService.saveAuthorization(ORG, 'user-1', LEAD,
        { guardianName: 'Maria', relationship: 'mother', signedOn: '2026-12-01', file: null, ...input }, '2026-12-30');

    it('counts the age on the day of the session', () => {
        expect(isMinorOn('2008-12-30', '2026-12-29')).toBe(true);
        expect(isMinorOn('2008-12-30', '2026-12-30')).toBe(false);
        expect(validBirthDate('2027-01-01', '2026-12-30')).toBeNull();
        expect(validBirthDate('2015-02-30', '2026-12-30')).toBeNull();
    });

    it('flags only sessions of a minor without authorization', async () => {
        db.tables.patient_minor_records = [record()];
        const sessions = [{ key: 'a', leadId: LEAD, day: '2026-12-30' }, { key: 'b', leadId: LEAD, day: '2040-01-01' }, { key: 'c', leadId: null, day: '2026-12-30' }];
        expect([...await PatientMinorService.pendingSessions(ORG, sessions)]).toEqual(['a']);
        await save({});
        expect([...await PatientMinorService.pendingSessions(ORG, sessions)]).toEqual([]);
    });

    it('records who authorized, refusing a future date or a file that is not a photo or PDF', async () => {
        db.tables.patient_minor_records = [record()];
        await expect(save({ signedOn: '2027-01-01' })).rejects.toThrow('data da assinatura');
        await expect(save({ file: new Uint8Array([0x4d, 0x5a, 0x90, 0]) })).rejects.toThrow('foto (JPG ou PNG) ou um PDF');
        expect(db.uploads).toEqual([]);
        await save({ file: png });
        expect(db.uploads[0].startsWith(`${ORG}/${LEAD}/`)).toBe(true);
        expect(db.tables.patient_minor_records[0]).toMatchObject({ guardian_name: 'Maria', authorized_by: 'user-1', signed_on: '2026-12-01' });
        expect(db.tables.audit_logs[0]).toMatchObject({ action: 'clinical.guardian_authorization.saved' });
    });

    it('erases on request only when the patient was never attended', async () => {
        const stored = () => ({ ...record(), storage_path: `${ORG}/${LEAD}/doc.png` });
        db.tables.patient_minor_records = [stored()];
        db.tables.appointments = [{ id: 'x', organization_id: ORG, lead_id: LEAD, attendance: 'attended' }];
        await PatientMinorService.eraseForLead(ORG, LEAD);
        expect(db.tables.patient_minor_records).toHaveLength(1);
        db.tables.appointments = [];
        await PatientMinorService.eraseForLead(ORG, LEAD);
        expect(db.tables.patient_minor_records).toHaveLength(0);
        expect(db.removed).toEqual([`${ORG}/${LEAD}/doc.png`]);
    });
});

describe('teleconsultation link', () => {
    const URL_ROOM = 'https://meet.google.com/abc-defg-hij';
    const settings = (onlineTemplateName?: string) => sanitizeSchedulingSettings({
        provider: 'crm',
        services: [{ id: 'svc', name: 'Consulta', durationMinutes: 50 }],
        professionals: [{ id: 'pro', name: 'Ana', serviceIds: ['svc'], videoUrl: URL_ROOM }],
        reminder: { enabled: true, templateName: 'lembrete', ...(onlineTemplateName ? { onlineTemplateName } : {}) },
    });
    const now = Date.parse('2026-12-30T12:00:00Z');
    const schedule = (lastInboundAt: string) => {
        db.tables.appointments = [{
            id: 'ap1', organization_id: ORG, lead_id: 'lead-1', conversation_id: 'conv-1', provider: 'crm', status: 'confirmed', modality: 'online',
            professional_id: 'pro', professional_name: 'Ana', service_name: 'Consulta', starts_at: '2026-12-31T12:00:00.000Z', ends_at: '2026-12-31T12:50:00.000Z',
        }];
        db.tables.omnichannel_conversations = [{ id: 'conv-1', organization_id: ORG, channel: 'whatsapp', external_id: '5551999990000', is_simulated: false, last_inbound_at: lastInboundAt }];
    };
    const remind = (onlineTemplateName?: string) => SchedulingService.sendReminders(ORG, settings(onlineTemplateName), now, { from: '2026-12-30T12:00:00Z', to: '2027-01-02T00:00:00Z' });
    const stored = () => db.tables.omnichannel_messages ?? [];

    it('accepts only a plain https address, for online appointments', () => {
        expect(cleanVideoUrl(URL_ROOM)).toBe(URL_ROOM);
        for (const value of ['http://x.com/a', 'javascript:alert(1)', 'https://a b.com', 'https://user:pass@x.com/a', '']) expect(cleanVideoUrl(value), value).toBeNull();
        const professionals = settings().professionals;
        expect(videoLinkFor(professionals, { modality: 'online', professionalId: 'pro' })).toBe(URL_ROOM);
        expect(videoLinkFor(professionals, { modality: 'in_person', professionalId: 'pro' })).toBeNull();
        expect(reminderMessage({ start: '2026-12-31T12:00:00Z', serviceName: 'Consulta', professionalName: 'Ana' }, 'America/Sao_Paulo', URL_ROOM)).toContain(URL_ROOM);
    });

    it('puts the link in the reminder inside the 24-hour window', async () => {
        schedule(new Date().toISOString());
        expect(await remind()).toEqual({ sent: 1, failed: 0 });
        expect(sent[0].body).toMatchObject({ type: 'text', text: { body: expect.stringContaining(URL_ROOM) } });
    });

    it('outside the window uses the template with four values', async () => {
        schedule('2026-01-01T00:00:00Z');
        await remind('lembrete_online');
        expect(sent[0].body).toMatchObject({ type: 'template', template: { name: 'lembrete_online' } });
        expect(JSON.stringify(sent[0].body)).toContain(URL_ROOM);
        expect(stored()[0].content).toContain(URL_ROOM);
    });

    it('without that template sends the usual one and says the link did not go', async () => {
        schedule('2026-01-01T00:00:00Z');
        await remind();
        expect(sent[0].body).toMatchObject({ template: { name: 'lembrete' } });
        expect(JSON.stringify(sent[0].body)).not.toContain(URL_ROOM);
        expect(stored().map((message) => String(message.content)).join('\n')).not.toContain(URL_ROOM);
        expect(stored().some((message) => String(message.content).includes('sem o link'))).toBe(true);
    });
});
