import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cronJobSql, isPushEndpoint } from '../src/config/agenda-alerts';
import { createTtlCache } from '../src/lib/ttl-cache';

// Hoisted to the top of the file by vitest, so they are written there (vitest 5 refuses them inside a describe).
const stats = vi.hoisted(() => ({ renders: 0, lookups: 0, settings: {} as Record<string, unknown> }));
vi.mock('next/og', () => ({
    ImageResponse: class { constructor(public element: unknown, public options: unknown) {} arrayBuffer() { stats.renders += 1; return Promise.resolve(new ArrayBuffer(8)); } },
}));
vi.mock('@/services/SettingsService', () => ({
    SettingsService: { getOrgSettings: async (org: string) => { stats.lookups += 1; return stats.settings[org] ?? null; } },
}));

const read = (path: string) => readFileSync(path, 'utf8');

describe('push endpoints: only the real push services', () => {
    it('accepts the address of each browser vendor', () => {
        expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
        expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
        expect(isPushEndpoint('https://web.push.apple.com/QK9')).toBe(true);
        expect(isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=abc')).toBe(true);
    });

    it('refuses other subdomains of those companies and look-alike hosts', () => {
        for (const endpoint of [
            'https://storage.googleapis.com/bucket/x', 'https://evil.googleapis.com/x', 'https://googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x',
            'https://www.mozilla.com/x', 'https://evil.mozilla.com/x', 'https://push.services.mozilla.com.evil.example/x', 'https://mozilla.com/x',
            'https://evil.push.apple.com/x', 'https://push.apple.com/x', 'https://notify.windows.com/x', 'https://notify.windows.com.evil.example/x',
            'https://user@fcm.googleapis.com@evil.example/x', 'http://fcm.googleapis.com/x', 'ftp://fcm.googleapis.com/x', 'not a url', '',
        ]) expect(isPushEndpoint(endpoint), endpoint).toBe(false);
    });
});

describe('frequent trigger SQL: the code never travels in clear text', () => {
    const token = 'a'.repeat(64);
    afterEach(() => vi.unstubAllEnvs());

    it('needs https outside development', () => {
        for (const mode of ['production', 'test']) {
            vi.stubEnv('NODE_ENV', mode);
            expect(cronJobSql('https://crm.example.com/api/cron/agenda-alerts', token, 10)).toContain('https://crm.example.com/api/cron/agenda-alerts');
            expect(() => cronJobSql('http://crm.example.com/api/cron/agenda-alerts', token, 10)).toThrow('INVALID');
            expect(() => cronJobSql('http://localhost:3000/api/cron/agenda-alerts', token, 10)).toThrow('INVALID');
        }
    });

    it('allows plain http only while developing', () => {
        vi.stubEnv('NODE_ENV', 'development');
        expect(cronJobSql('http://localhost:3000/api/cron/agenda-alerts', token, 10)).toContain('http://localhost:3000/api/cron/agenda-alerts');
        expect(() => cronJobSql("http://localhost:3000/api/cron/agenda-alerts'; drop table x;--", token, 10)).toThrow('INVALID');
    });
});

describe('service worker: a notification opens only a page of the app', () => {
    const origin = 'https://crm.example.com';
    function load() {
        const listeners: Record<string, (event: unknown) => void> = {};
        const shown: Array<{ title: string; options: { data: { url: string } } }> = [];
        const opened: string[] = [];
        const self = {
            location: { origin },
            addEventListener: (type: string, listener: (event: unknown) => void) => { listeners[type] = listener; },
            skipWaiting: () => undefined,
            clients: {
                claim: () => undefined,
                matchAll: async () => [],
                openWindow: async (url: string) => { opened.push(url); },
            },
            registration: { showNotification: async (title: string, options: { data: { url: string } }) => { shown.push({ title, options }); } },
        };
        vm.runInNewContext(read('public/sw.js'), { self, URL, JSON, Promise, fetch: async () => undefined });
        const push = async (payload: unknown) => {
            const waits: Promise<unknown>[] = [];
            listeners.push({ data: { json: () => payload, text: () => '' }, waitUntil: (promise: Promise<unknown>) => waits.push(promise) });
            await Promise.all(waits);
            return shown.at(-1)!.options.data.url;
        };
        const click = async (url: unknown) => {
            const waits: Promise<unknown>[] = [];
            listeners.notificationclick({ notification: { close: () => undefined, data: { url } }, waitUntil: (promise: Promise<unknown>) => waits.push(promise) });
            await Promise.all(waits);
            return opened.at(-1);
        };
        return { push, click };
    }

    it('keeps a path of the app and replaces anything that could leave it', async () => {
        const { push } = load();
        expect(await push({ title: 'x', url: '/minha-agenda?data=2026-12-14' })).toBe('/minha-agenda?data=2026-12-14');
        expect(await push({ title: 'x', url: '/' })).toBe('/');
        for (const url of ['//evil.example.com', '//evil.example.com/path', '/\\evil.example.com', 'https://evil.example.com', 'javascript:alert(1)', '', null, 42, undefined]) {
            expect(await push({ title: 'x', url }), String(url)).toBe('/minha-agenda');
        }
    });

    it('opens an address of this origin even if the notification carries another', async () => {
        const { click } = load();
        expect(await click('/minha-agenda?data=2026-12-14')).toBe(`${origin}/minha-agenda?data=2026-12-14`);
        for (const url of ['//evil.example.com', '/\\evil.example.com', 'https://evil.example.com/x', '@evil.example.com', undefined]) {
            expect(await click(url), String(url)).toBe(`${origin}/minha-agenda`);
        }
    });
});

describe('the public app icon: kept, and the platform icon for anyone else', () => {
    const ORG = '0b1c2d3e-0000-4000-8000-000000000000';
    const OTHER = '0b1c2d3e-0000-4000-8000-000000000001';
    const call = async (org: string, size: string) => {
        const { GET } = await import('../src/app/app-icon/[org]/[size]/route');
        return GET(new Request('https://crm.example.com/x'), { params: Promise.resolve({ org, size }) });
    };
    beforeEach(() => { vi.resetModules(); stats.renders = 0; stats.lookups = 0; stats.settings = { [ORG]: { logo_url: 'data:image/png;base64,iVBORw0KGgo=' } }; });

    it('draws the platform icon once per size for organizations without a logo, and does not look them up again', async () => {
        for (let i = 0; i < 3; i++) expect((await call(OTHER, '192')).status).toBe(200);
        const made = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
        for (const org of made) expect((await call(org, '192')).status).toBe(200);
        expect(stats.renders).toBe(1);
        expect(stats.lookups).toBe(1 + made.length);
        for (const org of [OTHER, ...made]) await call(org, '192');
        expect(stats.lookups).toBe(1 + made.length);
        expect((await call('default', '192')).status).toBe(200);
        expect(stats.lookups).toBe(1 + made.length);
        expect(stats.renders).toBe(1);
    });

    it('draws the logo of an organization once per size', async () => {
        for (let i = 0; i < 3; i++) await call(ORG, '512');
        await call(ORG, '180');
        expect(stats.renders).toBe(2);
        expect(stats.lookups).toBe(2);
    });

    it('does not remember a failed settings read as "no logo", nor cache the answer', async () => {
        const settings = (await import('@/services/SettingsService')).SettingsService;
        const failing = vi.spyOn(settings, 'getOrgSettings').mockRejectedValueOnce(new Error('down'));
        const first = await call(ORG, '192');
        expect(first.status).toBe(200);
        expect(first.headers.get('cache-control')).toBe('no-store');
        failing.mockRestore();
        // The next request reads again and gets the logo of the organization.
        stats.lookups = 0;
        const second = await call(ORG, '512');
        expect(second.headers.get('cache-control')).toContain('s-maxage=86400');
        expect(stats.lookups).toBe(1);
    });

    it('answers with a long cache for browsers and for the CDN, and refuses what is not an icon', async () => {
        const response = await call(ORG, '192');
        expect(response.headers.get('content-type')).toBe('image/png');
        expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
        expect((await call('not-a-uuid', '192')).status).toBe(404);
        expect((await call(ORG, '999')).status).toBe(404);
        expect(stats.lookups).toBe(0 + 1);
    });
});

describe('ttl cache', () => {
    it('forgets after the expiry and keeps at most the limit, dropping the oldest', () => {
        const cache = createTtlCache<number>({ ttlMs: 1000, maxEntries: 2 });
        cache.set('a', 1, 0); cache.set('b', 2, 0); cache.set('c', 3, 0);
        expect(cache.get('a', 1)).toBeUndefined();
        expect(cache.get('b', 1)).toBe(2);
        expect(cache.get('c', 999)).toBe(3);
        expect(cache.get('c', 1000)).toBeUndefined();
        expect(cache.size).toBe(1);
    });
});

describe('root layout: the session is read only for an organization with its own logo', () => {
    it('does not add a database read for visitors or for organizations with the platform logo', () => {
        const layout = read('src/app/layout.tsx');
        expect(layout).toMatch(/const session = shell\.brand\.logoUrl \? await requireSessionContext\(\{ allowOwnAgendaOnly: true \}\)\.catch\(\(\) => null\) : null;/);
        expect(layout).not.toMatch(/Promise\.all\(\[\s*getUserTheme\(\), loadWorkspaceShell\(\), requireSessionContext/);
    });
});

describe('agenda alerts migration: the check and the saved reading are atomic and server-only', () => {
    const sql = read('supabase/migrations/20270107000000_platform_agenda_alerts.sql');

    it('keeps a lease per organization and replaces the reading in one function', () => {
        expect(sql).toContain('lock_until timestamptz');
        expect(sql).toContain('lock_token uuid');
        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.claim_agenda_alert_check(');
        expect(sql).toContain('FOR UPDATE');
        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.replace_agenda_alert_watch(');
        expect(sql).toMatch(/replace_agenda_alert_watch[\s\S]*DELETE FROM public\.agenda_alert_watch[\s\S]*INSERT INTO public\.agenda_alert_watch[\s\S]*UPDATE public\.agenda_alert_state/);
    });

    it('lets only the service role run them', () => {
        for (const signature of ['claim_agenda_alert_check(uuid, timestamptz, integer, integer)', 'release_agenda_alert_check(uuid, uuid)', 'replace_agenda_alert_watch(uuid, uuid, text, timestamptz, text[], jsonb)']) {
            expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon, authenticated;`);
            expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`);
        }
        expect(sql).not.toMatch(/SECURITY DEFINER/i);
        expect(sql.match(/SET search_path = ''/g)).toHaveLength(3);
    });

    it('the service no longer rewrites the reading statement by statement', () => {
        const service = read('src/services/AgendaAlertService.ts');
        expect(service).not.toMatch(/from\('agenda_alert_watch'\)\.(delete|insert)/);
        expect(service).toContain("rpc('replace_agenda_alert_watch'");
        expect(service).toContain("rpc('claim_agenda_alert_check'");
    });
});
