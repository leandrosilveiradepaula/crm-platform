import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Runs the agenda alert migration on a real PostgreSQL engine (PGlite, in memory, nothing hosted) and plays the
 * interleavings of two checks of the same organization: who owns the lease, who may save the reading, who may free it.
 */
const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-14T08:00:00Z';
const row = (key: string, extra: Record<string, unknown> = {}) => ({
    appointment_key: key, professional_id: 'ana', starts_at: '2026-12-15T17:00:00.000Z', patient_name: 'Maria', service_name: 'Sessão', unit: null, ...extra,
});

let db: PGlite;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const claim = (org = ORG, throttle = 0, lock = 120, now = NOW) =>
    rows<{ out_token: string; out_source: string | null }>('select * from public.claim_agenda_alert_check($1, $2, $3, $4)', [org, now, throttle, lock]);
const replace = async (token: string | null, items: unknown[], source = 'crm', org = ORG) =>
    (await rows<{ replace_agenda_alert_watch: boolean }>('select public.replace_agenda_alert_watch($1, $2, $3, $4, $5, $6::jsonb)',
        [org, token, source, '2026-12-21T08:00:00Z', ['ana'], JSON.stringify(items)]))[0].replace_agenda_alert_watch;
const release = async (token: string | null, org = ORG) => (await rows<{ r: boolean }>('select public.release_agenda_alert_check($1, $2) as r', [org, token]))[0].r;
const expire = (org = ORG) => db.query(`update public.agenda_alert_state set lock_until = clock_timestamp() - interval '1 second' where organization_id = $1`, [org]);
const watching = async (org = ORG) => (await rows<{ appointment_key: string }>('select appointment_key from public.agenda_alert_watch where organization_id = $1 order by 1', [org])).map((item) => item.appointment_key);

beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
        create role anon nologin; create role authenticated nologin; create role service_role nologin;
        create table public.profiles (id uuid primary key);
    `);
    const sql = readFileSync('supabase/migrations/20270107000000_platform_agenda_alerts.sql', 'utf8');
    await db.exec(sql);
    await db.exec(sql); // idempotent
}, 60_000);
afterAll(async () => { await db.close(); });

describe('agenda alert lease, on a real PostgreSQL engine', () => {
    it('one check at a time: a second one, even forced, gets nothing while the lease is live', async () => {
        const first = await claim();
        expect(first).toHaveLength(1);
        expect(first[0].out_token).toMatch(/^[0-9a-f-]{36}$/);
        expect(await claim()).toEqual([]);
        expect(await claim(OTHER_ORG)).toHaveLength(1); // another organization is not held
        expect(await release(first[0].out_token)).toBe(true);
        expect(await release(first[0].out_token)).toBe(false);
        expect(await claim(OTHER_ORG, 0)).toEqual([]);
    });

    it('the throttle holds an unforced check back, and a forced one passes it', async () => {
        await db.query(`update public.agenda_alert_state set lock_until = null, lock_token = null, checked_at = $2::timestamptz where organization_id = $1`, [ORG, NOW]);
        expect(await claim(ORG, 300, 120, '2026-12-14T08:03:00Z')).toEqual([]);
        const later = await claim(ORG, 300, 120, '2026-12-14T08:06:00Z');
        expect(later).toHaveLength(1);
        await release(later[0].out_token);
        expect(await claim(ORG, 0, 120, '2026-12-14T08:06:01Z')).toHaveLength(1);
    });

    it('a check that outlived its lease neither frees the lease of the one that took over nor overwrites its reading', async () => {
        await db.query(`update public.agenda_alert_state set lock_until = null, lock_token = null where organization_id = $1`, [ORG]);
        const a = (await claim())[0].out_token;
        expect(await replace(a, [row('a-old')])).toBe(true);
        await expire(); // A is slow: its lease runs out
        const b = (await claim())[0].out_token;
        expect(b).not.toBe(a);
        expect(await claim()).toEqual([]); // B holds it now
        // A wakes up: it can neither free B's lease ...
        expect(await release(a)).toBe(false);
        expect(await claim()).toEqual([]); // ... so C still cannot enter while B runs
        // ... nor save over B's reading
        expect(await replace(a, [row('a-late')])).toBe(false);
        expect(await watching()).toEqual(['a-old']);
        // B saves, then frees its own lease
        expect(await replace(b, [row('b-new')], 'clinica_total')).toBe(true);
        expect(await watching()).toEqual(['b-new']);
        expect((await rows('select source from public.agenda_alert_state where organization_id = $1', [ORG]))[0]).toEqual({ source: 'clinica_total' });
        expect(await release(b)).toBe(true);
        expect(await claim()).toHaveLength(1);
    });

    it('a check whose lease expired cannot save even if nobody took over', async () => {
        await db.query(`update public.agenda_alert_state set lock_until = null, lock_token = null where organization_id = $1`, [ORG]);
        const a = (await claim())[0].out_token;
        await expire();
        expect(await replace(a, [row('late')])).toBe(false);
        expect(await replace('99999999-9999-4999-8999-999999999999', [row('stranger')])).toBe(false);
        expect(await watching()).not.toContain('late');
        expect(await watching()).not.toContain('stranger');
    });

    it('forgetting the reading without a lease only runs while no check holds the organization', async () => {
        await db.query(`update public.agenda_alert_state set lock_until = null, lock_token = null where organization_id = $1`, [ORG]);
        const holder = (await claim())[0].out_token;
        expect(await replace(null, [])).toBe(false);
        expect((await watching()).length).toBeGreaterThan(0);
        await release(holder);
        expect(await replace(null, [], null as unknown as string)).toBe(true);
        expect(await watching()).toEqual([]);
    });

    it('a bad row aborts the whole replacement: the previous reading stays whole', async () => {
        await db.query(`update public.agenda_alert_state set lock_until = null, lock_token = null where organization_id = $1`, [ORG]);
        const token = (await claim())[0].out_token;
        expect(await replace(token, [row('keep-1'), row('keep-2')])).toBe(true);
        await expect(replace(token, [row('new-1'), row('x'.repeat(90))])).rejects.toThrow();
        expect(await watching()).toEqual(['keep-1', 'keep-2']);
        await expect(db.query(`select public.replace_agenda_alert_watch($1, $2, 'crm', null, '{}', '{"a":1}'::jsonb)`, [ORG, token])).rejects.toThrow('AGENDA_ALERT_WATCH_INVALID');
    });

    it('only the service role runs the functions, as invoker, without a search path', async () => {
        const functions = await rows<{ proname: string; anon: boolean; auth: boolean; svc: boolean; prosecdef: boolean; config: string[] | null }>(`
            select p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
                   has_function_privilege('service_role', p.oid, 'EXECUTE') svc, p.prosecdef, p.proconfig as config
              from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('claim_agenda_alert_check', 'release_agenda_alert_check', 'replace_agenda_alert_watch') order by 1`);
        expect(functions.map((item) => item.proname)).toEqual(['claim_agenda_alert_check', 'release_agenda_alert_check', 'replace_agenda_alert_watch']);
        for (const item of functions) {
            expect(item).toMatchObject({ anon: false, auth: false, svc: true, prosecdef: false });
            expect(item.config).toContain('search_path=""');
        }
    });
});
