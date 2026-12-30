/**
 * Shared pieces of the two-company isolation tests (see `test/database/verify_two_company_isolation_pg.py`).
 *
 * The orchestrator seeds two synthetic companies, A and B, writes a context file and starts vitest with
 * `CRM_TWO_COMPANY_CONTEXT`. Every test calls the application as one company (`me`) while handing it the
 * other company's ids, and checks that nothing of the other company comes back or changes.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type Tag = 'A' | 'B';
export const other = (tag: Tag): Tag => (tag === 'A' ? 'B' : 'A');

export type Context = {
    orgs: Record<Tag, string>;
    users: Record<Tag, string>;
    tables: string[];
    rows: Record<string, Record<string, string>>;
};
export type Logged = { method: string; table: string; query: string; body: string; caller: string };

export const CONTEXT_PATH = process.env.CRM_TWO_COMPANY_CONTEXT;
export const REPORT_PATH = process.env.CRM_TWO_COMPANY_REPORT;
/** The company the test acts as; the orchestrator runs it once per company and checks the other one afterwards. */
export const ME: Tag = process.env.CRM_TWO_COMPANY_ME === 'B' ? 'B' : 'A';
const REST_URL = process.env.CRM_TWO_COMPANY_REST_URL ?? 'http://127.0.0.1:3100';
const JWT_SECRET = process.env.CRM_TWO_COMPANY_JWT_SECRET ?? '';
export const FAKE_ORIGIN = 'http://supabase.test';
export const CALL_TIMEOUT_MS = 8000;

export const loadContext = (): Context => (CONTEXT_PATH ? JSON.parse(readFileSync(CONTEXT_PATH, 'utf8')) : ({} as Context));

const sign = (payload: object) => {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const head = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}`;
    return `${head}.${createHmac('sha256', JWT_SECRET).update(head).digest('base64url')}`;
};

export const splitParams = (source: string): string[] => {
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

export const paramName = (raw: string) => /^([A-Za-z_$][\w$]*)/.exec(raw.replace(/^\.\.\./, ''))?.[1] ?? '';
const snake = (name: string) => name.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '');

export const stringify = (value: unknown) => {
    try {
        return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? String(v) : v)) ?? '';
    } catch {
        return String(value);
    }
};

export const run = async (fn: (...args: unknown[]) => unknown, args: unknown[]) => {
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

/** Marker of a company's text in the database, e.g. `ZB7ab12c`. */
export const markerOf = (tag: Tag) => new RegExp(`Z${tag}7[0-9a-f]{5}`);

export function createHarness() {
    const context = loadContext();
    const log: Logged[] = [];
    const state = { caller: '' };
    const realFetch = globalThis.fetch;

    const install = () => {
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
            log.push({ method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), table: target.pathname.slice(1), query: target.search, body, caller: state.caller });
            return realFetch(target, init);
        }) as typeof fetch;
    };
    const uninstall = () => {
        globalThis.fetch = realFetch;
    };

    const idOf = (table: string, tag: Tag) => context.rows[`${table}|${tag}`]?.id;
    const col = (table: string, tag: Tag, column: string) => context.rows[`${table}|${tag}`]?.[column];

    const idFor = (param: string, tag: Tag): string | undefined => {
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

    /** An input object that names the other company on purpose: a service must not trust it. */
    const inputObject = (whose: Tag, me: Tag) => ({
        organization_id: context.orgs[other(me)],
        organizationId: context.orgs[other(me)],
        id: idOf('leads', whose),
        lead_id: idOf('leads', whose),
        leadId: idOf('leads', whose),
        name: 'QB9 input',
        title: 'QB9 input',
        status: 'active',
    });

    /** Arguments for a function by parameter name: the caller's own company and user, the ids of `whose`. */
    const argumentsFor = (source: string, whose: Tag, me: Tag): unknown[] => splitParams(source).map((raw) => {
        const name = paramName(raw);
        if (raw.startsWith('{') || raw.startsWith('[')) return raw.startsWith('[') ? [idOf('leads', whose)] : inputObject(whose, me);
        if (/^(organizationId|orgId|organization_id)$/.test(name)) return context.orgs[me];
        if (/(^|[a-z])(userId|actorId|createdBy|updatedBy|performedBy|authorId|senderId|agentId|ownerId|assignedTo|sellerId)$/i.test(name) || name === 'user') return context.users[me];
        if (/(Id|_id)$/.test(name) || name === 'id') return idFor(name, whose);
        if (/token|code|slug|secret|key|hash/i.test(name)) return whose === me ? `Z${me}7token` : 'QB9token';
        if (/(date|day|month|from|to|since|until|start|end)/i.test(name)) return '2027-01-15';
        if (/(limit|count|page|size|days|amount|value|total|minutes|offset)/i.test(name)) return 1;
        if (/^(is|has|should|force|include)/.test(name)) return false;
        if (/(data|input|params|payload|options|filters|body|patch|updates|fields|values|settings|config|query)$/i.test(name)) return inputObject(whose, me);
        if (/(ids|list|items|rows)$/i.test(name)) return [idOf('leads', whose)];
        return 'QB9 text';
    });

    /** Every id and token-like value of a company, by column name, for routes and links that take them from the URL. */
    const valuesOf = (tag: Tag, columnPattern: RegExp): string[] => {
        const found = new Set<string>();
        for (const [key, row] of Object.entries(context.rows)) {
            if (!key.endsWith(`|${tag}`)) continue;
            for (const [column, value] of Object.entries(row)) {
                if (columnPattern.test(column) && typeof value === 'string' && value && value.length <= 200) found.add(value);
            }
        }
        return [...found];
    };

    /** A request on a company table that carries neither the caller's company nor the caller's user. */
    const isScoped = (entry: Logged, me: Tag) =>
        [context.orgs[me], context.users[me], 'id=eq.system'].some((own) => entry.query.includes(own) || entry.body.includes(own));

    return { context, log, state, install, uninstall, idOf, col, idFor, inputObject, argumentsFor, valuesOf, isScoped };
}
