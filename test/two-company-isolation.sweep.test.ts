/**
 * Two-company isolation sweep over the services (real PostgreSQL, synthetic data).
 *
 * Only runs when `test/database/verify_two_company_isolation_pg.py` has seeded two
 * companies and started the sweep (`CRM_TWO_COMPANY_CONTEXT`). Otherwise it is skipped.
 *
 * Idea: every service method that takes an `organizationId` is called as one company
 * but handed the other company's ids (and the other company's id inside the input objects).
 * The orchestrator runs it once as each company (`CRM_TWO_COMPANY_ME`). The service runs against the real schema through PostgREST with the
 * same service-role key the app uses, so Row Level Security does not help: only the query
 * filters do. Pass criteria:
 *   1. nothing a method returns holds a marker that belongs to the other company;
 *   2. the other company's rows are byte-identical afterwards (checked by the orchestrator);
 *   3. every request on a company table carries the caller's company filter or body (or the
 *      signed-in user's id, for the lookups keyed by the user, such as the role in `profiles`).
 * A second pass with the caller's own ids proves the sweep reaches the data, and a canary
 * (a deliberately unscoped query) proves the detectors would notice a real leak.
 */
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';
import { CONTEXT_PATH, ME, REPORT_PATH, createHarness, markerOf, other, paramName, run, splitParams, stringify, type Tag } from './helpers/two-company';

// Methods that remove or anonymise data are not run in the "own data" pass: they would eat the data the later calls need.
const DESTRUCTIVE = /^(delete|remove|cancel|anonymi[sz]e|erase|purge|clear|reset|revoke|disconnect)/i;

describe.skipIf(!CONTEXT_PATH)('two companies: services cannot cross over', () => {
    const h = createHarness();
    const { context, log, state } = h;

    beforeAll(() => {
        for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
        h.install();
    });
    afterAll(() => {
        vi.restoreAllMocks();
        h.uninstall();
    });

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
                    if (!splitParams(source).map(paramName).some((p) => /^(organizationId|orgId|organization_id)$/.test(p))) continue;
                    methods.push({ label: `${exportName}.${name}`, fn: (member as (...a: unknown[]) => unknown).bind(exported), source, name });
                }
            }
        }
        expect(methods.length).toBeGreaterThan(300);

        const leaks: string[] = [];
        const reached = new Set<string>();
        const attackReached = new Set<string>();
        const unscoped = new Map<string, string>();

        for (const me of [ME] as Tag[]) {
            const them = other(me);
            for (const method of methods) {
                // 1) as `me`, with the other company's ids and the other company's id inside the inputs
                state.caller = `${method.label} (${me} attacks ${them})`;
                const before = log.length;
                const storageBefore = h.storageLog.length;
                const args = h.argumentsFor(method.source, them, me);
                const attack = await run(method.fn, args);
                const text = `${stringify(attack.result)} ${attack.error}`;
                if (markerOf(them).test(text)) leaks.push(`${method.label} as ${me}: returned a company ${them} marker`);
                // an id of the other company in the result that did not come from our own input
                if (attack.result !== undefined && attack.result !== null && text.includes(context.orgs[them]) && !text.includes('QB9')
                    && !stringify(args).includes(context.orgs[them])) leaks.push(`${method.label} as ${me}: returned company ${them}'s id`);
                if (log.length > before) attackReached.add(method.label);
                for (const write of new Set(h.foreignWrites(before, me))) leaks.push(`${method.label} as ${me}: wrote company ${them}'s id into a row (${write})`);
                for (const entry of h.storageOutside(storageBefore, me)) leaks.push(`${method.label} as ${me}: storage ${entry.op} on ${entry.bucket}/${entry.path}, outside the company's folder`);
                for (const entry of log.slice(before)) {
                    if (!context.tables.includes(entry.table)) continue;
                    if (!h.isScoped(entry, me)) unscoped.set(`${entry.method} ${entry.table}`, method.label);
                }
                // 2) as `me`, with `me`'s own ids: proves the call reaches the data
                if (!DESTRUCTIVE.test(method.name)) {
                    state.caller = `${method.label} (${me} own)`;
                    const own = await run(method.fn, h.argumentsFor(method.source, me, me));
                    if (markerOf(me).test(stringify(own.result))) reached.add(method.label);
                }
            }
        }

        for (const bucket of h.storageDamaged(other(ME))) leaks.push(`the other company's file in ${bucket} was removed or changed`);
        if (REPORT_PATH) {
            writeFileSync(REPORT_PATH, JSON.stringify({
                storageOperations: h.storageLog.length,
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
    }, 3_600_000);

    it('canary: a query that forgets the company filter is caught by the same detectors', async () => {
        state.caller = 'canary';
        // Any row of company B that still holds its text will do (the sweeps above changed some of them).
        let found: { table: string; id: string } | null = null;
        let entries: typeof log = [];
        for (const table of context.tables) {
            const id = h.idOf(table, 'B');
            if (!id) continue;
            const before = log.length;
            const { data } = await createAdminClient().from(table).select('*').eq('id', id);
            if (markerOf('B').test(stringify(data))) { found = { table, id }; entries = log.slice(before); break; }
        }
        expect(found).not.toBeNull();
        expect(entries.some((entry) => entry.table === found!.table && !h.isScoped(entry, 'A'))).toBe(true);
        const scoped = await createAdminClient().from(found!.table).select('*').eq('id', found!.id).eq('organization_id', context.orgs.A);
        expect(scoped.data).toEqual([]);
    });
});
