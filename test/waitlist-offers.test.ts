import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const ORG = 'org-a';
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const db = vi.hoisted(() => ({
    tables: {} as Record<string, Row[]>, sequence: 0,
    entries: [] as Row[], free: new Set<string>(), booked: false, bookFails: false,
    conversations: {} as Record<string, string | null>, sendFails: new Set<string>(),
    sent: [] as Array<{ conversationId: string; message: Record<string, unknown> }>, notices: [] as string[], raised: [] as Array<{ kind: string; ref: string }>,
    bookCalls: [] as Array<Record<string, unknown>>,
}));

/** A small in-memory stand-in for the parts of the Supabase client these flows use. */
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: (table: string) => {
        const filters: Array<(row: Row) => boolean> = [];
        let action: { kind: 'select' | 'insert' | 'update' | 'upsert'; values?: Row; options?: { onConflict?: string } } = { kind: 'select' };
        let sort: { column: string; ascending: boolean } | null = null;
        let max = Infinity;
        const rows = () => (db.tables[table] ??= []);
        const unique: Record<string, string[]> = { waitlist_offers: ['slot_id', 'entry_id'], waitlist_open_slots: ['organization_id', 'professional_id', 'starts_at'] };
        const run = () => {
            if (action.kind === 'insert') {
                const keys = unique[table];
                if (keys && rows().some((row) => keys.every((key) => row[key] === action.values![key]))) return { data: null, error: { code: '23505' } };
                const row = { id: `00000000-0000-4000-8000-${String(++db.sequence + 900).padStart(12, '0')}`, created_at: new Date().toISOString(), status: 'sent', ...action.values };
                rows().push(row);
                return { data: [row], error: null };
            }
            if (action.kind === 'upsert') {
                const keys = (action.options?.onConflict ?? 'id').split(',');
                const existing = rows().find((row) => keys.every((key) => row[key] === action.values![key]));
                if (existing) { Object.assign(existing, action.values); return { data: [existing], error: null }; }
                const row = { id: `00000000-0000-4000-8000-${String(++db.sequence + 900).padStart(12, '0')}`, ...action.values };
                rows().push(row);
                return { data: [row], error: null };
            }
            let found = rows().filter((row) => filters.every((test) => test(row)));
            if (action.kind === 'update') found.forEach((row) => Object.assign(row, action.values));
            if (sort) { const { column, ascending } = sort; found = [...found].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1)); }
            return { data: found.slice(0, max), error: null };
        };
        const query: Record<string, unknown> = {
            select: () => query,
            insert: (values: Row) => { action = { kind: 'insert', values }; return query; },
            update: (values: Row) => { action = { kind: 'update', values }; return query; },
            upsert: (values: Row, options?: { onConflict?: string }) => { action = { kind: 'upsert', values, options }; return query; },
            eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return query; },
            in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return query; },
            gt: (column: string, value: string) => { filters.push((row) => Date.parse(String(row[column])) > Date.parse(value)); return query; },
            order: (column: string, options?: { ascending?: boolean }) => { sort = { column, ascending: options?.ascending !== false }; return query; },
            limit: (count: number) => { max = count; return query; },
            maybeSingle: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
            single: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
            then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
        };
        return query;
    },
}) }));

const settings = {
    provider: 'crm', timeZone: 'America/Sao_Paulo',
    services: [{ id: 's1', name: 'Psicoterapia', durationMinutes: 50 }, { id: 's2', name: 'Avaliação', durationMinutes: 50 }],
    professionals: [{ id: 'p1', name: 'Dra. Ana', serviceIds: ['s1', 's2'] }],
    reminder: { templateLanguage: 'pt_BR', offerTemplateName: 'vaga_aberta' },
};
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: {
    settings: async () => settings,
    isNewPatient: async () => false,
    search: async (_org: string, query: { serviceId: string }) => ({ ok: true, slots: db.free.has(query.serviceId) ? [{ ref: `p1@${db.slotStart}` }] : [] }),
    book: async (_org: string, input: Record<string, unknown>) => {
        db.bookCalls.push(input);
        if (db.bookFails || db.booked) return { ok: false, message: 'Este horário não está mais livre.' };
        db.booked = true;
        const { WaitlistOfferService: service } = await import('../src/services/WaitlistOfferService');
        await service.slotTaken(ORG, 'p1', db.slotStart);
        return { ok: true, slot: { start: db.slotStart }, timeZone: settings.timeZone };
    },
} }));
vi.mock('@/services/WaitlistService', () => ({ WaitlistService: { list: async () => db.entries } }));
vi.mock('@/services/LeadService', () => ({ LeadService: { latestConversationId: async (_org: string, lead: string) => db.conversations[lead] ?? null } }));
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {
    sendAutomated: async (_org: string, conversationId: string, message: Record<string, unknown>) => {
        db.sent.push({ conversationId, message });
        return db.sendFails.has(conversationId) ? { ok: false, message: 'O WhatsApp recusou o envio.' } : { ok: true };
    },
    sendNotice: async (_org: string, _conversation: string, text: string) => { db.notices.push(text); },
} }));
vi.mock('@/services/AlertService', () => ({ AlertService: {
    settings: async () => ({ quietEnabled: true, quietFrom: '20:00', quietTo: '07:00', escalationMinutes: {}, retentionDays: 90 }),
    tryRaise: async (_org: string, kind: string, input: { ref: string }) => { db.raised.push({ kind, ref: input.ref }); },
    resolve: async () => undefined,
} }));

import { WaitlistOfferService } from '../src/services/WaitlistOfferService';
import {
    OFFER_BUTTON_TITLE, cleanWaitlistPeriods, cleanWaitlistWeekdays, isOfferAcceptance, offerReplyId, offerTemplateValues, offerText, parseOfferReplyId,
    waitlistAcceptsTime, type WaitlistEntry,
} from '../src/config/waitlist';
import { weeklyOf } from '../src/config/scheduling';
import { ALERT_KIND_CONFIG } from '../src/config/alerts';

// A Tuesday, 10:00 in São Paulo, three days after "now".
const NOW = Date.UTC(2027, 2, 1, 13, 0);
const START = new Date(Date.UTC(2027, 2, 4, 17, 0)).toISOString();
const NIGHT = Date.UTC(2027, 2, 2, 2, 0);
const slotRows = () => (db.tables.waitlist_open_slots ??= []);
const offerRows = () => (db.tables.waitlist_offers ??= []);
const entry = (n: number, extra: Partial<WaitlistEntry> = {}): WaitlistEntry => ({
    id: ID(n), leadId: ID(100 + n), leadName: `Paciente ${n}`, serviceId: 's1', serviceName: 'Psicoterapia', professionalId: null, professionalName: null,
    preference: null, weekdays: [], periods: [], notifyConsent: true, createdAt: `2027-01-0${n}T10:00:00.000Z`, ...extra,
});
const freed = { professionalId: 'p1', start: START, end: null, serviceId: 's1', serviceName: 'Psicoterapia', professionalName: 'Dra. Ana' };

beforeEach(() => {
    db.tables = {}; db.sequence = 0; db.entries = [entry(1), entry(2), entry(3)]; db.free = new Set(['s1', 's2']); db.booked = false; db.bookFails = false;
    db.conversations = { [ID(101)]: ID(201), [ID(102)]: ID(202), [ID(103)]: ID(203), [ID(104)]: ID(204) };
    db.sendFails = new Set(); db.sent = []; db.notices = []; db.raised = []; db.bookCalls = [];
    (db as unknown as { slotStart: string }).slotStart = START;
});
afterEach(() => vi.unstubAllGlobals());

describe('A freed time (O1)', () => {
    it('opens one slot and one alert, however many times the same time is reported', async () => {
        expect(await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW)).toBe(3);
        await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW);
        expect(slotRows()).toHaveLength(1);
        expect(slotRows()[0]).toMatchObject({ professional_id: 'p1', service_id: 's1', status: 'open' });
        expect(new Set(db.raised.map((item) => item.ref))).toEqual(new Set([slotRows()[0].id]));
        expect(db.raised.every((item) => item.kind === 'waitlist_slot_open')).toBe(true);
    });

    it('creates nothing off the CRM agenda, for a time in the past, or when nobody fits', async () => {
        expect(await WaitlistOfferService.offerFreedTime(ORG, { ...settings, provider: 'clinica_total' } as never, freed, null, NOW)).toBe(0);
        expect(await WaitlistOfferService.offerFreedTime(ORG, settings as never, { ...freed, start: new Date(NOW - 3_600_000).toISOString() }, null, NOW)).toBe(0);
        db.entries = [entry(1, { professionalId: 'other' })];
        expect(await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW)).toBe(0);
        db.entries = [entry(1, { leadId: ID(150) })];
        expect(await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, ID(150), NOW)).toBe(0);
        expect(slotRows()).toHaveLength(0);
        expect(db.raised).toEqual([]);
    });

    it('lists the open slots with how many people fit, and drops one nobody fits any more', async () => {
        await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW);
        expect(await WaitlistOfferService.openSlots(ORG, settings as never, NOW)).toMatchObject([{ professionalName: 'Dra. Ana', fits: 3 }]);
        db.entries = [];
        expect(await WaitlistOfferService.openSlots(ORG, settings as never, NOW)).toEqual([]);
    });
});

describe('Who can receive it (O2)', () => {
    it('keeps arrival order and names the reason of each person who cannot', async () => {
        const weekday = weeklyOf(START, settings.timeZone).weekday;
        db.entries = [
            entry(1), entry(2, { notifyConsent: false }), entry(3, { weekdays: [(weekday + 1) % 7] }), entry(4), entry(5, { serviceId: 's2' }),
        ];
        db.free = new Set(['s1']);
        await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW);
        const slotId = String(slotRows()[0].id);
        offerRows().push({ id: ID(800), organization_id: ORG, slot_id: slotId, entry_id: ID(4), status: 'sent' });
        const view = await WaitlistOfferService.candidates(ORG, settings as never, slotId, NOW);
        expect(view!.candidates.map((item) => [item.entryId, item.block])).toEqual([
            [ID(1), null], [ID(2), 'no_consent'], [ID(3), 'preference'], [ID(4), 'already_offered'], [ID(5), 'unavailable'],
        ]);
    });

    it('refuses a slot that is closed or already past', async () => {
        await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW);
        const slotId = String(slotRows()[0].id);
        expect(await WaitlistOfferService.candidates(ORG, settings as never, slotId, Date.parse(START) + 1)).toBeNull();
        await WaitlistOfferService.slotTaken(ORG, 'p1', START);
        expect(await WaitlistOfferService.candidates(ORG, settings as never, slotId, NOW)).toBeNull();
    });
});

describe('Sending the offer (O3)', () => {
    const open = async () => { await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW); return String(slotRows()[0].id); };

    it('sends one message per chosen person with a button, a template and the plain wording, naming nobody', async () => {
        db.entries = [entry(1), entry(2)];
        const slotId = await open();
        const result = await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, [ID(1), ID(2)], NOW);
        expect(result).toEqual({ ok: true, results: [{ leadName: 'Paciente 1', ok: true }, { leadName: 'Paciente 2', ok: true }] });
        expect(db.sent).toHaveLength(2);
        const first = db.sent[0].message as { text: string; plainText: string; kind: string; button: { id: string; title: string }; template: { name: string; values: string[]; buttonPayload: string } };
        expect(first.kind).toBe('waitlist_offer');
        expect(first.button).toEqual({ id: offerReplyId(String(offerRows()[0].id)), title: OFFER_BUTTON_TITLE });
        expect(first.template).toMatchObject({ name: 'vaga_aberta', buttonPayload: first.button.id });
        expect(first.template.values).toHaveLength(2);
        expect(first.plainText).toContain('responda SIM');
        for (const text of [first.text, first.plainText, ...first.template.values]) {
            expect(text).not.toMatch(/Paciente|Psicoterapia|Dra\. Ana|cancel/i);
        }
        expect(offerRows().map((row) => row.status)).toEqual(['sent', 'sent']);
        expect(db.tables.audit_logs).toHaveLength(1);
        expect(JSON.stringify(db.tables.audit_logs)).not.toContain('Paciente');
    });

    it('sends nothing in the quiet hours, to more than three people, or to nobody', async () => {
        const slotId = await open();
        const quiet = await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, [ID(1)], NIGHT);
        expect(quiet).toMatchObject({ ok: false, message: expect.stringContaining('20:00') });
        expect(await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, [ID(1), ID(2), ID(3), ID(4)], NOW)).toMatchObject({ ok: false });
        expect(await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, [], NOW)).toMatchObject({ ok: false });
        expect(await WaitlistOfferService.send(ORG, 'user-1', { ...settings, provider: 'simulated' } as never, slotId, [ID(1)], NOW)).toMatchObject({ ok: false });
        expect(db.sent).toEqual([]);
        expect(offerRows()).toEqual([]);
    });

    it('skips someone without consent, without conversation or already offered, and one failure never stops the others', async () => {
        db.entries = [entry(1), entry(2, { notifyConsent: false }), entry(3), entry(4)];
        db.conversations[ID(104)] = null;
        db.sendFails.add(ID(203));
        const slotId = await open();
        const result = await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, [ID(1), ID(2), ID(3)], NOW);
        expect(result).toMatchObject({ ok: true, results: [
            { leadName: 'Paciente 1', ok: true }, { leadName: 'Paciente 2', ok: false, message: 'Sem autorização para avisar por WhatsApp' },
            { leadName: 'Paciente 3', ok: false, message: 'O WhatsApp recusou o envio.' },
        ] });
        expect(offerRows().map((row) => [row.entry_id, row.status])).toEqual([[ID(1), 'sent'], [ID(3), 'failed']]);
        // A second try reaches only the person whose send failed.
        db.sendFails.clear();
        const again = await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, [ID(1), ID(3)], NOW);
        expect(again).toMatchObject({ ok: true, results: [{ ok: false, message: 'Já recebeu esta oferta' }, { ok: true }] });
        expect(offerRows().map((row) => row.status)).toEqual(['sent', 'sent']);
        const noConversation = await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, [ID(4)], NOW);
        expect(noConversation).toMatchObject({ ok: true, results: [{ ok: false, message: 'Sem conversa de WhatsApp com este paciente.' }] });
    });
});

describe('Answering the offer (O4, O5)', () => {
    const offered = async (people: number[] = [1, 2]) => {
        db.entries = people.map((n) => entry(n));
        await WaitlistOfferService.offerFreedTime(ORG, settings as never, freed, null, NOW);
        const slotId = String(slotRows()[0].id);
        await WaitlistOfferService.send(ORG, 'user-1', settings as never, slotId, people.map((n) => ID(n)), NOW);
        // The offers were stamped with the test clock; give them real recent times for the word rule.
        for (const row of offerRows()) row.created_at = new Date(Date.now() - 60_000).toISOString();
        const futureStart = new Date(Date.now() + 3 * 86_400_000).toISOString();
        (db as unknown as { slotStart: string }).slotStart = futureStart;
        slotRows()[0].starts_at = futureStart;
        return offerRows().map((row) => String(row.id));
    };

    it('books the first to tap, tells them, and tells the second it was filled', async () => {
        const [first, second] = await offered();
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, OFFER_BUTTON_TITLE, offerReplyId(first))).toBe(true);
        expect(db.bookCalls).toHaveLength(1);
        expect(db.bookCalls[0]).toMatchObject({ serviceId: 's1', leadId: ID(101), conversationId: ID(201), actor: { type: 'agent' } });
        expect(db.notices[0]).toMatch(/^Pronto! Seu horário está marcado/);
        expect(db.raised.at(-1)).toMatchObject({ kind: 'waitlist_offer_accepted', ref: first });
        expect(offerRows().map((row) => row.status)).toEqual(['accepted', 'filled']);
        expect(slotRows()[0].status).toBe('closed');

        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(202), leadId: ID(102) }, OFFER_BUTTON_TITLE, offerReplyId(second))).toBe(true);
        expect(db.bookCalls).toHaveLength(1);
        expect(db.notices[1]).toMatch(/já foi preenchida/);
    });

    it('tells the person it is gone, and keeps them listed, when the booking is refused', async () => {
        const [first] = await offered([1]);
        db.bookFails = true;
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, '', offerReplyId(first))).toBe(true);
        expect(db.notices[0]).toMatch(/não está mais disponível/);
        expect(offerRows()[0]).toMatchObject({ status: 'filled' });
        expect(db.raised.some((item) => item.kind === 'waitlist_offer_accepted')).toBe(false);
    });

    it('reads a plain "sim" only while nothing else was sent to the person after the offer', async () => {
        await offered([1]);
        db.tables.omnichannel_messages = [{ id: 'm1', organization_id: ORG, conversation_id: ID(201), direction: 'outbound', sender_type: 'agent', created_at: new Date().toISOString() }];
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, 'Sim', null)).toBe(false);
        expect(db.bookCalls).toEqual([]);
        db.tables.omnichannel_messages = [];
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, 'Sim!', null)).toBe(true);
        expect(db.bookCalls).toHaveLength(1);
    });

    it('does not read other sentences or people without an offer as an answer', async () => {
        await offered([1]);
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, 'sim, mas pode ser outro dia?', null)).toBe(false);
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(209), leadId: ID(109) }, 'sim', null)).toBe(false);
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, 'Quero', offerReplyId(ID(999)))).toBe(false);
        expect(db.bookCalls).toEqual([]);
    });

    it('answers a late tap with "filled" and books nothing once the time has passed', async () => {
        const [first] = await offered([1]);
        slotRows()[0].starts_at = new Date(Date.now() - 60_000).toISOString();
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, '', offerReplyId(first))).toBe(true);
        expect(db.notices[0]).toMatch(/já foi preenchida/);
        expect(db.bookCalls).toEqual([]);
    });

    it('ignores a second tap on an offer already accepted', async () => {
        const [first] = await offered([1]);
        await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, '', offerReplyId(first));
        const notices = db.notices.length;
        expect(await WaitlistOfferService.handleReply(ORG, { id: ID(201), leadId: ID(101) }, '', offerReplyId(first))).toBe(true);
        expect(db.notices).toHaveLength(notices);
        expect(db.bookCalls).toHaveLength(1);
    });
});

describe('What the person asked for (O6)', () => {
    it('cleans days and periods, and accepts a time only inside them', () => {
        expect(cleanWaitlistWeekdays([2, 2, 9, 'x', -1, 0])).toEqual([0, 2]);
        expect(cleanWaitlistPeriods(['evening', 'night', 'morning'])).toEqual(['morning', 'evening']);
        const { weekday } = weeklyOf(START, 'America/Sao_Paulo');
        // START is 14:00 in São Paulo: afternoon.
        expect(waitlistAcceptsTime({ weekdays: [], periods: [] }, START, 'America/Sao_Paulo')).toBe(true);
        expect(waitlistAcceptsTime({ weekdays: [weekday], periods: ['afternoon'] }, START, 'America/Sao_Paulo')).toBe(true);
        expect(waitlistAcceptsTime({ weekdays: [weekday], periods: ['morning'] }, START, 'America/Sao_Paulo')).toBe(false);
        expect(waitlistAcceptsTime({ weekdays: [(weekday + 1) % 7], periods: [] }, START, 'America/Sao_Paulo')).toBe(false);
    });

    it('reads short acceptances only, and the button id back', () => {
        for (const word of ['Sim', 'sim!', ' Quero ', 'Quero este horário', 'aceito', 'Pode ser.']) expect(isOfferAcceptance(word)).toBe(true);
        for (const word of ['', 'não', 'sim mas outro dia', 'qual o valor?', 'quero cancelar']) expect(isOfferAcceptance(word)).toBe(false);
        expect(parseOfferReplyId(offerReplyId(ID(5)))).toBe(ID(5));
        expect(parseOfferReplyId('wl:x')).toBeNull();
        expect(parseOfferReplyId(null)).toBeNull();
        expect(offerText(START, 'America/Sao_Paulo', true)).not.toContain('SIM');
        expect(offerTemplateValues(START, 'America/Sao_Paulo')).toEqual(['quinta, 04/03', '14:00']);
    });
});

describe('Where it plugs in', () => {
    const source = (path: string) => readFileSync(path, 'utf8');

    it('answers inside the conversation flow after the message was stored, and the assistant stays out', () => {
        const whatsapp = source('src/services/WhatsAppService.ts');
        expect(whatsapp).toContain('WaitlistOfferService.handleReply(');
        expect(whatsapp.indexOf('WaitlistOfferService.handleReply(')).toBeGreaterThan(whatsapp.indexOf("last_message_at: inbound.timestamp, last_inbound_at: inbound.timestamp,\n            unread_count"));
        expect(whatsapp).toMatch(/handledBy: pixReceiptId \|\| aboutOffer \? 'human' : handledBy/);
    });

    it('closes the slot when the time is booked, and offers the time after a missing-payment release and after ending a fixed time', () => {
        const scheduling = source('src/services/SchedulingService.ts');
        expect(scheduling).toContain('WaitlistOfferService.slotTaken(organizationId, slot.professionalId, slot.start)');
        expect((scheduling.match(/WaitlistOfferService\.offerFreedTime\(/g) ?? []).length).toBe(2);
    });

    it('has the two alert kinds for the Recepção and no value or name in them', () => {
        for (const kind of ['waitlist_slot_open', 'waitlist_offer_accepted'] as const) {
            expect(ALERT_KIND_CONFIG[kind].audience).toEqual(['vendedor']);
            expect(ALERT_KIND_CONFIG[kind].body).not.toMatch(/R\$|\d/);
        }
        expect(ALERT_KIND_CONFIG.waitlist_slot_open.showsPatient).toBe(false);
    });

    it('keeps the new tables server-only', () => {
        const migration = source('supabase/migrations/20270210000000_platform_waitlist_offers.sql');
        expect(migration).toContain('REVOKE ALL ON public.waitlist_open_slots, public.waitlist_offers FROM PUBLIC, anon, authenticated, service_role');
        expect(migration).toContain('GRANT SELECT, INSERT, UPDATE ON public.waitlist_open_slots, public.waitlist_offers TO service_role');
        expect(migration).not.toMatch(/GRANT[^;]*(anon|authenticated)/);
    });
});
