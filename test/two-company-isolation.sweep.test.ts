/**
 * Two-company isolation sweep (real PostgreSQL, synthetic data).
 *
 * Only runs when `test/database/verify_two_company_isolation_pg.py` has seeded two
 * companies and started the sweep (`CRM_TWO_COMPANY_CONTEXT`). Otherwise it is skipped.
 *
 * Idea: every service method that takes an `organizationId` is called as company A
 * but handed company B's ids (and B's id inside the input objects). The service runs
 * against the real schema through PostgREST with the same service-role key the app uses,
 * so Row Level Security does not help: only the query filters do. Pass criteria:
 *   1. nothing a method returns holds a marker that belongs to company B;
 *   2. company B's rows are byte-identical afterwards (checked by the orchestrator);
 *   3. every request on a company table carries company A's filter or body (or the
 *      signed-in user's id, for the lookups keyed by the user, such as the role in `profiles`).
 * A second pass with company A's own ids proves the sweep reaches the data, and a canary
 * (a deliberately unscoped query) proves the detectors would notice a real leak.
 */
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';

const CONTEXT_PATH = process.env.CRM_TWO_COMPANY_CONTEXT;
const REPORT_PATH = process.env.CRM_TWO_COMPANY_REPORT;
const REST_URL = process.env.CRM_TWO_COMPANY_REST_URL ?? 'http://127.0.0.1:3100';
const JWT_SECRET = process.env.CRM_TWO_COMPANY_JWT_SECRET ?? '';
const FAKE_ORIGIN = 'http://supabase.test';
const CALL_TIMEOUT_MS = 8000;
// Methods that remove or anonymise data are not run in the "own data" pass: they would eat the data the later calls need.
const DESTRUCTIVE = /^(delete|remove|cancel|anonymi[sz]e|erase|purge|clear|reset|revoke|disconnect)/i;

type Context = {
    orgs: { A: string; B: string };
    users: { A: string; B: string };
    tables: string[];
    rows: Record<string, Record<string, string>>;
};

type Logged = { method: string; table: string; query: string; body: string; caller: string };

const sign = (payload: object) => {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const head = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}`;
    return `${head}.${createHmac('sha256', JWT_SECRET).update(head).digest('base64url')}`;
};

const splitParams = (source: string): string[] => {
    const open = source.indexOf('(');
    let depth = 0;
    let current = '';
    const out: string[] = [];
    for (let i = open + 1; i < source.length; i += 1) {
        const char = source[i];
        if ('([{'.includes(char)) depth += 1;
        if (')]}'.includes(char)) {
            if (depth === 0) break;
            depth -= 1;
        }
        if (char === ',' && depth === 0) {
            out.push(current.trim());
            current = '';
        } else current += char;
    }
    if (current.trim()) out.push(current.trim());
    return out;
};

const snake = (name: string) => name.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '');

describe.skipIf(!CONTEXT_PATH)('two companies: services cannot cross over', () => {
    const context: Context = CONTEXT_PATH ? JSON.parse(readFileSync(CONTEXT_PATH, 'utf8')) : ({} as Context);
    const log: Logged[] = [];
    let caller = '';
    const realFetch = globalThis.fetch;

    beforeAll(() => {
        for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
        process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_ORIGIN;
        process.env.SUPABASE_SERVICE_ROLE_KEY = sign({ role: 'service_role', iss: 'isolation-sweep' });
        process.env.SESSION_SECRET ??= 'isolation-sweep-session-secret-0123456789abcdef';
        process.env.CRM_SECRETS_KEY ??= Buffer.alloc(32, 7).toString('base64');
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : null;
            const url = String(request?.url ?? input);
            if (!url.startsWith(`${FAKE_ORIGIN}/rest/v1/`)) throw new Error(`blocked outgoing request: ${new URL(url).origin}`);
            const target = new URL(url.replace(`${FAKE_ORIGIN}/rest/v1/`, `${REST_URL}/`));
            const body = typeof init?.body === 'string' ? init.body : '';
            log.push({ method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), table: target.pathname.slice(1), query: target.search, body, caller });
            return realFetch(target, init);
        }) as typeof fetch;
    });
    afterAll(() => {
        vi.restoreAllMocks();
        globalThis.fetch = realFetch;
    });

    const BMARK = /ZB7[0-9a-f]{5}/;
    // `id=eq.system`: the internal "system" actor of the distributor order looks up its own role; it matches no row.
    const isScoped = (entry: Logged) => [context.orgs.A, context.users.A, 'id=eq.system'].some((own) => entry.query.includes(own) || entry.body.includes(own));

    const idOf = (table: string, tag: 'A' | 'B') => context.rows[`${table}|${tag}`]?.id;

    const idFor = (param: string, tag: 'A' | 'B'): string | undefined => {
        const base = snake(param.replace(/Id$/, '').replace(/_id$/, ''));
        for (const candidate of [`${base}s`, base, `${base}es`, `${base.replace(/y$/, 'ie')}s`]) {
            const found = idOf(candidate, tag);
            if (found) return found;
        }
        // `entryId` -> `waitlist_entries`: a table whose name holds the stem of the parameter name.
        const stem = base.replace(/(ies|es|s|y)$/, '');
        if (stem.length >= 3) {
            const table = context.tables.find((name) => name.includes(stem) && idOf(name, tag));
            if (table) return idOf(table, tag);
        }
        return idOf('leads', tag);
    };

    const inputObject = (tag: 'A' | 'B') => ({
        organization_id: context.orgs.B,
        organizationId: context.orgs.B,
        id: idOf('leads', tag),
        lead_id: idOf('leads', tag),
        leadId: idOf('leads', tag),
        name: 'QB9 input',
        title: 'QB9 input',
        status: 'active',
    });

    const argumentsFor = (source: string, tag: 'A' | 'B'): unknown[] => {
        const own = tag === 'A';
        return splitParams(source).map((raw) => {
            const text = raw.replace(/^\.\.\./, '');
            const name = /^([A-Za-z_$][\w$]*)/.exec(text)?.[1] ?? '';
            if (raw.startsWith('{') || raw.startsWith('[')) return raw.startsWith('[') ? [idOf('leads', tag)] : inputObject(tag);
            if (/^(organizationId|orgId|organization_id)$/.test(name)) return context.orgs.A;
            if (/(^|[a-z])(userId|actorId|createdBy|updatedBy|performedBy|authorId|senderId|agentId|ownerId|assignedTo|sellerId)$/i.test(name) || name === 'user') return context.users.A;
            if (/(Id|_id)$/.test(name) || name === 'id') return idFor(name, tag);
            if (/token|code|slug|secret|key|hash/i.test(name)) return own ? 'ZA7token' : 'QB9token';
            if (/(date|day|month|from|to|since|until|start|end)/i.test(name)) return own ? '2027-01-15' : '2027-01-15';
            if (/(limit|count|page|size|days|amount|value|total|minutes|offset)/i.test(name)) return 1;
            if (/^(is|has|should|force|include)/.test(name)) return false;
            if (/(data|input|params|payload|options|filters|body|patch|updates|fields|values|settings|config|query)$/i.test(name)) return inputObject(tag);
            if (/(ids|list|items|rows)$/i.test(name)) return [idOf('leads', tag)];
            return 'QB9 text';
        });
    };

    const run = async (fn: (...args: unknown[]) => unknown, args: unknown[]) => {
        let timer: NodeJS.Timeout | undefined;
        try {
            const result = await Promise.race([
                Promise.resolve().then(() => fn(...args)),
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('call timed out')), CALL_TIMEOUT_MS);
                }),
            ]);
            return { result, error: '' };
        } catch (error) {
            return { result: undefined, error: error instanceof Error ? error.message : String(error) };
        } finally {
            clearTimeout(timer);
        }
    };

    const stringify = (value: unknown) => {
        try {
            return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? String(v) : v)) ?? '';
        } catch {
            return String(value);
        }
    };

    it('does not return or change the other company\'s data', async () => {
        const modules = import.meta.glob('../src/services/*.ts');
        const methods: { label: string; fn: (...args: unknown[]) => unknown; source: string; name: string }[] = [];
        const notLoaded: string[] = [];
        for (const [path, load] of Object.entries(modules)) {
            let loaded: Record<string, unknown>;
            try {
                loaded = (await load()) as Record<string, unknown>;
            } catch (error) {
                notLoaded.push(`${path}: ${(error as Error).message.slice(0, 80)}`);
                continue;
            }
            for (const [exportName, exported] of Object.entries(loaded)) {
                if (typeof exported !== 'function' || !/^class\b/.test(Function.prototype.toString.call(exported))) continue;
                for (const name of Object.getOwnPropertyNames(exported)) {
                    const member = (exported as unknown as Record<string, unknown>)[name];
                    if (typeof member !== 'function' || ['length', 'name', 'prototype'].includes(name)) continue;
                    const source = Function.prototype.toString.call(member);
                    const first = splitParams(source).map((p) => /^([A-Za-z_$][\w$]*)/.exec(p)?.[1] ?? '');
                    if (!first.some((p) => /^(organizationId|orgId|organization_id)$/.test(p))) continue;
                    methods.push({ label: `${exportName}.${name}`, fn: (member as (...a: unknown[]) => unknown).bind(exported), source, name });
                }
            }
        }
        expect(methods.length).toBeGreaterThan(300);

        const leaks: string[] = [];
        const reached = new Set<string>();
        const attackReached = new Set<string>();
        const unscoped = new Map<string, string>();

        for (const method of methods) {
            // 1) as company A, with company B's ids and company B's id inside the inputs
            caller = `${method.label} (attack)`;
            const before = log.length;
            const attack = await run(method.fn, argumentsFor(method.source, 'B'));
            const text = `${stringify(attack.result)} ${attack.error}`;
            if (BMARK.test(text)) leaks.push(`${method.label}: returned a company B marker`);
            if (attack.result !== undefined && attack.result !== null && text.includes(context.orgs.B) && !text.includes('QB9')) {
                // an id of company B in the result that did not come from our own input
                if (!stringify(argumentsFor(method.source, 'B')).includes(context.orgs.B)) leaks.push(`${method.label}: returned company B's id`);
            }
            if (log.length > before) attackReached.add(method.label);
            for (const entry of log.slice(before)) {
                if (!context.tables.includes(entry.table)) continue;
                if (!isScoped(entry)) unscoped.set(`${entry.method} ${entry.table}`, method.label);
            }
            // 2) as company A, with company A's own ids: proves the call reaches the data
            if (!DESTRUCTIVE.test(method.name)) {
                caller = `${method.label} (own)`;
                const own = await run(method.fn, argumentsFor(method.source, 'A'));
                if (/ZA7[0-9a-f]{5}/.test(`${stringify(own.result)}`)) reached.add(method.label);
            }
        }

        if (REPORT_PATH) {
            writeFileSync(REPORT_PATH, JSON.stringify({
                methods: methods.length,
                reachedDatabase: attackReached.size,
                returnedOwnData: reached.size,
                notLoaded,
                unscopedRequests: [...unscoped.entries()].map(([request, by]) => ({ request, firstSeenIn: by })),
                leaks,
                requests: log.length,
            }, null, 2));
        }
        expect(leaks).toEqual([]);
        expect([...unscoped.entries()]).toEqual([]);
        expect(reached.size).toBeGreaterThan(20);
    }, 1_800_000);

    it('canary: a query that forgets the company filter is caught by the same detectors', async () => {
        caller = 'canary';
        const before = log.length;
        const { data } = await createAdminClient().from('leads').select('*').eq('id', idOf('leads', 'B')!);
        const entries = log.slice(before);
        expect(BMARK.test(stringify(data))).toBe(true);
        expect(entries.some((entry) => entry.table === 'leads' && !isScoped(entry))).toBe(true);
        const scoped = await createAdminClient().from('leads').select('*').eq('id', idOf('leads', 'B')!).eq('organization_id', context.orgs.A);
        expect(scoped.data).toEqual([]);
    });
});
