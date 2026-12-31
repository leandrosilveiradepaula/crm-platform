/**
 * Shared pieces of the two-company isolation tests (see `test/database/verify_two_company_isolation_pg.py`).
 *
 * The orchestrator seeds two synthetic companies, A and B, writes a context file and starts vitest with
 * `CRM_TWO_COMPANY_CONTEXT`. Every test calls the application as one company (`me`) while handing it the
 * other company's ids, and checks that nothing of the other company comes back or changes.
 */
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type Tag = 'A' | 'B';
export const other = (tag: Tag): Tag => (tag === 'A' ? 'B' : 'A');

export type Context = {
    orgs: Record<Tag, string>;
    users: Record<Tag, string>;
    tables: string[];
    rows: Record<string, Record<string, string>>;
};
/** The private buckets of the application (kept equal to the export list by `test/billing-script.test.ts`). */
export const STORAGE_BUCKETS = ['documents', 'session-audio', 'patient-consents', 'patient-referrals', 'professional-invoices', 'monthly-pix-receipts'];
export type StorageOp = { op: string; bucket: string; path: string; caller: string };
/** A request that left the application for an outside service (answered with a harmless 200 when the test asks for it). */
export type Outbound = { method: string; url: string; headers: Record<string, string>; body: string; caller: string };
export type Logged = { method: string; table: string; query: string; body: string; caller: string; status?: number };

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
    const storageLog: StorageOp[] = [];
    const outbound: Outbound[] = [];
    const options = { recordOutbound: false };
    // An in-memory Storage: one seed file per company in every bucket, text that names the company.
    const objects = new Map<string, string>();
    const seedObjects = () => {
        objects.clear();
        for (const tag of ['A', 'B'] as Tag[]) for (const bucket of STORAGE_BUCKETS) {
            objects.set(`${bucket}/${context.orgs[tag]}/seed.txt`, `Z${tag}7${createHash('sha1').update(bucket).digest('hex').slice(0, 5)}`);
        }
    };
    const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const storage = async (url: URL, method: string, body: string): Promise<Response> => {
        const parts = url.pathname.replace(/^\/storage\/v1\//, '').split('/').map(decodeURIComponent);
        const log = (op: string, bucket: string, path: string) => storageLog.push({ op, bucket, path, caller: state.caller });
        const json = (): Record<string, unknown> => { try { return JSON.parse(body || '{}'); } catch { return {}; } };
        const [kind, second, third] = parts;
        if (kind !== 'object') return respond({ error: 'not emulated' }, 404);
        if (second === 'list') {
            const bucket = third; const { prefix = '' } = json() as { prefix?: string };
            log('list', bucket, String(prefix));
            const base = prefix ? `${bucket}/${prefix}/` : `${bucket}/`;
            const seen = new Map<string, { name: string; id: string | null }>();
            for (const key of objects.keys()) if (key.startsWith(base)) { const [head, ...rest] = key.slice(base.length).split('/'); seen.set(head, { name: head, id: rest.length ? null : `id-${head}` }); }
            return respond([...seen.values()]);
        }
        if (second === 'move' || second === 'copy') {
            const { bucketId, sourceKey, destinationKey } = json() as { bucketId: string; sourceKey: string; destinationKey: string };
            log(second, bucketId, String(sourceKey)); log(second, bucketId, String(destinationKey));
            return respond({ message: 'Successfully moved' });
        }
        if (second === 'sign') {
            if (parts.length === 3) { const { paths = [] } = json() as { paths?: string[] }; for (const path of paths) log('sign', third, path); return respond(paths.map((path) => ({ path, signedURL: `/object/sign/${third}/${path}?token=t`, error: null }))); }
            const path = parts.slice(3).join('/'); log('sign', third, path); return respond({ signedURL: `/object/sign/${third}/${path}?token=t` });
        }
        if (second === 'upload' && third === 'sign') { const bucket = parts[3]; const path = parts.slice(4).join('/'); log('sign-upload', bucket, path); return respond({ url: `/object/upload/sign/${bucket}/${path}?token=t` }); }
        if (second === 'info') { const bucket = third; const path = parts.slice(3).join('/'); log('info', bucket, path); return objects.has(`${bucket}/${path}`) ? respond({ id: 'x', name: path }) : respond({ error: 'not found' }, 404); }
        if (method === 'DELETE') { const { prefixes = [] } = json() as { prefixes?: string[] }; for (const path of prefixes) { log('remove', second, path); objects.delete(`${second}/${path}`); } return respond([]); }
        const authenticated = second === 'authenticated';
        const bucket = authenticated ? third : second; const path = parts.slice(authenticated ? 3 : 2).join('/');
        if (method === 'POST' || method === 'PUT') { log('upload', bucket, path); objects.set(`${bucket}/${path}`, 'uploaded'); return respond({ Key: `${bucket}/${path}`, Id: 'id' }); }
        log(method === 'HEAD' ? 'exists' : 'download', bucket, path);
        const found = objects.get(`${bucket}/${path}`);
        return found === undefined ? respond({ error: 'not found', statusCode: '404' }, 404) : new Response(found, { status: 200 });
    };

    const install = () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_ORIGIN;
        process.env.SUPABASE_SERVICE_ROLE_KEY = sign({ role: 'service_role', iss: 'isolation-sweep' });
        process.env.SESSION_SECRET ??= 'isolation-sweep-session-secret-0123456789abcdef';
        process.env.CRM_SECRETS_KEY ??= Buffer.alloc(32, 7).toString('base64');
        seedObjects();
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : null;
            const url = String(request?.url ?? input);
            if (url.startsWith(`${FAKE_ORIGIN}/storage/v1/`)) {
                const body = typeof init?.body === 'string' ? init.body : '';
                return storage(new URL(url), (init?.method ?? request?.method ?? 'GET').toUpperCase(), body);
            }
            if (!url.startsWith(`${FAKE_ORIGIN}/rest/v1/`)) {
                if (!options.recordOutbound) throw new Error(`blocked outgoing request: ${new URL(url).origin}`);
                const headers: Record<string, string> = {};
                new Headers(init?.headers ?? request?.headers).forEach((value, key) => { headers[key] = value; });
                outbound.push({ method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), url, headers, body: typeof init?.body === 'string' ? init.body : '', caller: state.caller });
                const id = `wamid.isolation.${Date.now()}.${outbound.length}`;
                return respond({ messages: [{ id }], messaging_product: 'whatsapp', ok: true, key: { id } });
            }
            const target = new URL(url.replace(`${FAKE_ORIGIN}/rest/v1/`, `${REST_URL}/`));
            const body = typeof init?.body === 'string' ? init.body : '';
            const entry: Logged = { method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), table: target.pathname.slice(1), query: target.search, body, caller: state.caller };
            log.push(entry);
            const response = await realFetch(target, init);
            entry.status = response.status;
            return response;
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
        // A file path of `whose`: the object every bucket holds for that company.
        if (/(^|[a-z])(path|Path)$/.test(name)) return `${context.orgs[whose]}/seed.txt`;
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

    /** Writes since `from` that were accepted and put one of the other company's row ids into a row (a reference across companies). Database functions check their own arguments and the audit trail records the attempt, so both are left out, and so are the free-form settings, which hold whatever the company types. */
    const foreignWrites = (from: number, me: Tag) => {
        const ids = new Set<string>();
        for (const [key, row] of Object.entries(context.rows)) if (key.endsWith(`|${other(me)}`)) for (const value of Object.values(row)) if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(String(value))) ids.add(String(value));
        for (const value of [context.orgs[other(me)], context.users[other(me)]]) ids.delete(value);
        return log.slice(from).filter((entry) => entry.method !== 'GET' && entry.method !== 'HEAD' && entry.method !== 'DELETE' && (entry.status ?? 500) < 300 && !entry.table.startsWith('rpc/') && entry.table !== 'audit_logs' && entry.table !== 'app_settings' && [...ids].some((id) => entry.body.includes(id)))
            .map((entry) => `${entry.method} ${entry.table}`);
    };

    /** Storage operations since `from` that touch a path outside the company's own folder (or list a whole bucket). */
    const storageOutside = (from: number, me: Tag) => storageLog.slice(from).filter((entry) => {
        const own = [`${context.orgs[me]}/`, `refunds/${context.orgs[me]}/`];
        return !own.some((prefix) => entry.path.startsWith(prefix) || (entry.op === 'list' && `${entry.path}/` === prefix));
    });
    /** Objects of `tag` that are gone or changed since the start. */
    const storageDamaged = (tag: Tag) => STORAGE_BUCKETS.filter((bucket) => {
        const expected = `Z${tag}7${createHash('sha1').update(bucket).digest('hex').slice(0, 5)}`;
        return objects.get(`${bucket}/${context.orgs[tag]}/seed.txt`) !== expected;
    });

    return { context, log, state, storageLog, outbound, options, foreignWrites, storageOutside, storageDamaged, install, uninstall, idOf, col, idFor, inputObject, argumentsFor, valuesOf, isScoped };
}
