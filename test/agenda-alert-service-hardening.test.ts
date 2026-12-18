import { beforeEach, describe, expect, it, vi } from 'vitest';

type Reply = { data?: unknown; error?: { message?: string } | null; count?: number | null };
const db = vi.hoisted(() => ({
    lists: {} as Record<string, unknown[]>,
    singles: {} as Record<string, unknown>,
    errors: {} as Record<string, boolean>,
    rpc: {} as Record<string, Reply>,
    calls: [] as Array<{ name: string; args?: unknown }>,
    sent: [] as unknown[],
}));
vi.mock('web-push', () => ({
    default: {
        sendNotification: async (...args: unknown[]) => { db.sent.push(args); return {}; },
        generateVAPIDKeys: () => ({ publicKey: 'p', privateKey: 'k' }),
    },
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: (table: string) => {
        const query: Record<string, unknown> = {};
        for (const name of ['select', 'eq', 'neq', 'in', 'lt', 'order', 'limit', 'delete']) query[name] = (...args: unknown[]) => { if (name === 'delete') db.calls.push({ name: `${table}.delete`, args }); return query; };
        query.update = (patch: unknown) => { db.calls.push({ name: `${table}.update`, args: patch }); return query; };
        query.upsert = (row: unknown) => { db.calls.push({ name: `${table}.upsert`, args: row }); return query; };
        query.maybeSingle = async () => (db.errors[`${table}_owner`] ? { data: null, error: { message: 'down' } } : { data: db.singles[table] ?? null, error: null });
        query.then = (resolve: (value: Reply) => unknown) => resolve(db.errors[table]
            ? { data: null, error: { message: 'down' }, count: null }
            : { data: db.lists[table] ?? [], error: null, count: (db.lists[table] ?? []).length });
        return query;
    },
    rpc: async (name: string, args: unknown) => { db.calls.push({ name: `rpc.${name}`, args }); return db.rpc[name] ?? { data: [], error: null }; },
}) }));

import { AgendaAlertService } from '../src/services/AgendaAlertService';
import { SchedulingService } from '../src/services/SchedulingService';
import { SessionNoteService } from '../src/services/SessionNoteService';
import { DEFAULT_SCHEDULING_SETTINGS } from '../src/config/scheduling';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const OTHER_USER = '33333333-3333-4333-8333-333333333333';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abcdef';
const keys = { p256dh: 'P'.repeat(87), auth: 'A'.repeat(22) };
const calls = (name: string) => db.calls.filter((call) => call.name === name);

beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VAPID_PUBLIC_KEY', 'public-key-for-tests');
    vi.stubEnv('VAPID_PRIVATE_KEY', 'private-key-for-tests');
    db.lists = {}; db.singles = {}; db.errors = {}; db.rpc = {}; db.calls = []; db.sent = [];
});

describe('push subscription: an address is not taken from its owner', () => {
    const subscribe = (userId: string, secrets = keys) => AgendaAlertService.subscribe(ORG, userId, { endpoint: ENDPOINT, keys: secrets }, 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36');

    it('saves a new address', async () => {
        expect(await subscribe(USER)).toBe(true);
        expect(calls('push_subscriptions.upsert')).toHaveLength(1);
    });

    it('moves a known address to another person only with the keys of that subscription', async () => {
        db.singles.push_subscriptions = { organization_id: ORG, user_id: USER, ...keys };
        expect(await subscribe(OTHER_USER)).toBe(true);
        expect(calls('push_subscriptions.upsert')).toHaveLength(1);
    });

    it('refuses to move a known address to another person who only knows the address', async () => {
        db.singles.push_subscriptions = { organization_id: ORG, user_id: USER, ...keys };
        expect(await subscribe(OTHER_USER, { p256dh: 'Q'.repeat(87), auth: 'B'.repeat(22) })).toBe(false);
        expect(await subscribe(OTHER_USER, { p256dh: keys.p256dh, auth: 'B'.repeat(22) })).toBe(false);
        expect(calls('push_subscriptions.upsert')).toHaveLength(0);
        expect(calls('push_subscriptions.delete')).toHaveLength(0);
    });

    it('refuses to move a known address to another organization without the keys', async () => {
        db.singles.push_subscriptions = { organization_id: '44444444-4444-4444-8444-444444444444', user_id: USER, ...keys };
        expect(await subscribe(USER, { p256dh: 'Q'.repeat(87), auth: 'B'.repeat(22) })).toBe(false);
        expect(calls('push_subscriptions.upsert')).toHaveLength(0);
    });

    it('does not move the address when it cannot be told who has it', async () => {
        db.errors.push_subscriptions_owner = true;
        expect(await subscribe(OTHER_USER)).toBe(false);
        expect(calls('push_subscriptions.upsert')).toHaveLength(0);
    });

    it('lets the owner refresh the own subscription', async () => {
        db.singles.push_subscriptions = { organization_id: ORG, user_id: USER, p256dh: 'old', auth: 'old' };
        expect(await subscribe(USER)).toBe(true);
    });
});

describe('agenda check: one at a time, all or nothing', () => {
    const NOW = Date.parse('2026-12-14T08:00:00Z'); // 05h in Brasília: no reminder or summary yet
    const tomorrow = '2026-12-15T17:00:00.000Z';

    function arrange() {
        db.singles.app_settings = { value: { enabled: true } };
        db.lists.push_subscriptions = [{ user_id: USER, id: 'sub-1', endpoint: ENDPOINT, ...keys }];
        db.rpc.claim_agenda_alert_check = { data: [{ out_token: 'token-1', out_source: 'crm', out_watched_until: new Date(NOW + 7 * 86_400_000).toISOString(), out_professional_ids: ['ana'] }], error: null };
        db.rpc.replace_agenda_alert_watch = { data: true, error: null };
        vi.spyOn(SessionNoteService, 'settings').mockResolvedValue({ professionalUsers: { ana: USER } } as never);
        vi.spyOn(SchedulingService, 'settings').mockResolvedValue({ ...DEFAULT_SCHEDULING_SETTINGS, provider: 'crm', timeZone: 'America/Sao_Paulo' } as never);
        const agenda = vi.spyOn(SchedulingService, 'agendaBetween').mockResolvedValue({
            appointments: [{ id: 'a1', start: tomorrow, end: '2026-12-15T17:50:00.000Z', status: 'confirmed', professionalId: 'ana', leadName: 'Maria Souza', serviceName: 'Sessão', unit: null }],
            free: null, source: 'crm', blocks: [],
        } as never);
        return agenda;
    }

    it('a check that cannot take the organization (another one is running) reads and sends nothing', async () => {
        const agenda = arrange();
        db.rpc.claim_agenda_alert_check = { data: [], error: null };
        const result = await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect(result).toMatchObject({ checked: false, sent: 0 });
        expect(agenda).not.toHaveBeenCalled();
        expect(db.sent).toHaveLength(0);
        expect(calls('rpc.replace_agenda_alert_watch')).toHaveLength(0);
        expect(db.calls.find((call) => call.name === 'rpc.claim_agenda_alert_check')?.args).toMatchObject({ p_throttle_seconds: 0 });
    });

    it('an unforced check asks to be throttled', async () => {
        arrange();
        await AgendaAlertService.check(ORG, { now: NOW });
        expect((db.calls.find((call) => call.name === 'rpc.claim_agenda_alert_check')?.args as { p_throttle_seconds: number }).p_throttle_seconds).toBeGreaterThan(0);
    });

    it('saves the whole reading in one call, tells the new booking, and frees the organization', async () => {
        arrange();
        const result = await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect(result).toMatchObject({ checked: true, changes: 1, sent: 1 });
        const saved = calls('rpc.replace_agenda_alert_watch');
        expect(saved).toHaveLength(1);
        expect((saved[0].args as { p_rows: unknown[] }).p_rows).toHaveLength(1);
        expect(calls('agenda_alert_watch.delete')).toHaveLength(0);
        expect(calls('agenda_alert_watch.insert')).toHaveLength(0);
        // The reading is saved, and the lease freed, with the token this check was given.
        expect(saved[0].args).toMatchObject({ p_lock_token: 'token-1' });
        expect(calls('rpc.release_agenda_alert_check')).toEqual([{ name: 'rpc.release_agenda_alert_check', args: { p_organization_id: ORG, p_lock_token: 'token-1' } }]);
        expect(calls('agenda_alert_state.update')).toHaveLength(0);
    });

    it('a check that lost its lease saves nothing and sends nothing, and frees only what it owns', async () => {
        arrange();
        db.rpc.replace_agenda_alert_watch = { data: false, error: null };
        const result = await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect(result).toMatchObject({ checked: true, sent: 0 });
        expect(db.sent).toHaveLength(0);
        expect(calls('rpc.release_agenda_alert_check')[0].args).toMatchObject({ p_lock_token: 'token-1' });
    });

    it('with nobody to tell, the reading is forgotten without a lease of its own', async () => {
        arrange();
        db.lists.push_subscriptions = [];
        await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect(calls('rpc.replace_agenda_alert_watch')[0].args).toMatchObject({ p_lock_token: null, p_rows: [] });
        expect(calls('rpc.claim_agenda_alert_check')).toHaveLength(0);
    });

    it('a professional id the table cannot keep is left out instead of failing every save', async () => {
        arrange();
        vi.spyOn(SessionNoteService, 'settings').mockResolvedValue({ professionalUsers: { ['x'.repeat(41)]: USER, ana: USER } } as never);
        await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect((calls('rpc.replace_agenda_alert_watch')[0].args as { p_professional_ids: string[] }).p_professional_ids).toEqual(['ana']);
    });

    it('a reading that could not be saved sends nothing, and the organization is freed', async () => {
        arrange();
        db.rpc.replace_agenda_alert_watch = { error: { message: 'down' } };
        const result = await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect(result).toMatchObject({ checked: true, sent: 0 });
        expect(db.sent).toHaveLength(0);
        expect(calls('rpc.release_agenda_alert_check')).toHaveLength(1);
    });

    it('without the last reading nothing is compared (everything would look like a new booking)', async () => {
        arrange();
        db.errors.agenda_alert_watch = true;
        const result = await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect(result.sent).toBe(0);
        expect(db.sent).toHaveLength(0);
        expect(calls('rpc.replace_agenda_alert_watch')).toHaveLength(0);
    });

    it('a phone list that did not load does not forget the last reading', async () => {
        arrange();
        db.errors.push_subscriptions = true;
        const result = await AgendaAlertService.check(ORG, { now: NOW, force: true });
        expect(result.checked).toBe(false);
        expect(calls('rpc.replace_agenda_alert_watch')).toHaveLength(0);
        expect(calls('rpc.claim_agenda_alert_check')).toHaveLength(0);
    });
});
