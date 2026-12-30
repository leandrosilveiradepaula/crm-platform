/**
 * A small in-memory stand-in for the Supabase client, enough for the services
 * that filter with eq/is/gt/lt/ilike/in and write with insert/update/delete.
 * It is not a database: unique keys and checks are the tests' business.
 */
import { randomUUID } from 'node:crypto';

type Row = Record<string, unknown>;
/** Column defaults the real tables apply on insert. */
const TABLE_DEFAULTS: Record<string, Row> = { invitations: { status: 'pending' }, organizations: { status: 'active' } };
type Filter = (row: Row) => boolean;

export interface FakeDb {
    tables: Record<string, Row[]>;
    rpcs: Record<string, (args: Record<string, unknown>) => unknown>;
    errors: { tables: Set<string>; rpcs: Set<string> };
    client: { from(table: string): unknown; rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>; auth: { admin: Record<string, unknown> } };
}

const like = (pattern: string) => new RegExp('^' + pattern.replace(/\\(.)/g, '\u0000$1').replace(/[.*+?^${}()|[\]]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.').replace(/\u0000(.)/g, (_m, c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) + '$', 'i');

export function createFakeDb(): FakeDb {
    const db: FakeDb = {
        tables: {},
        rpcs: {},
        errors: { tables: new Set(), rpcs: new Set() },
        client: undefined as never,
    };

    class Query {
        private filters: Filter[] = [];
        private action: 'select' | 'insert' | 'update' | 'delete' = 'select';
        private payload: Row[] = [];
        private patch: Row = {};
        private returning = false;
        private max = Infinity;
        private head = false;
        private conflict: string | null = null;
        private sort: { column: string; ascending: boolean } | null = null;
        constructor(private table: string) {}
        select(_columns?: string, options?: { count?: string; head?: boolean }) { this.returning = true; if (options?.head) this.head = true; return this; }
        insert(rows: Row | Row[]) { this.action = 'insert'; this.payload = Array.isArray(rows) ? rows : [rows]; return this; }
        update(patch: Row) { this.action = 'update'; this.patch = patch; return this; }
        delete() { this.action = 'delete'; return this; }
        upsert(rows: Row | Row[], options?: { onConflict?: string }) { this.conflict = options?.onConflict ?? null; return this.insert(rows); }
        eq(column: string, value: unknown) { this.filters.push((r) => r[column] === value); return this; }
        neq(column: string, value: unknown) { this.filters.push((r) => r[column] !== value); return this; }
        is(column: string, value: unknown) { this.filters.push((r) => (r[column] ?? null) === value); return this; }
        gt(column: string, value: unknown) { this.filters.push((r) => r[column] != null && String(r[column]) > String(value)); return this; }
        lt(column: string, value: unknown) { this.filters.push((r) => r[column] != null && String(r[column]) < String(value)); return this; }
        in(column: string, values: unknown[]) { this.filters.push((r) => values.includes(r[column])); return this; }
        ilike(column: string, pattern: string) { const re = like(pattern); this.filters.push((r) => re.test(String(r[column] ?? ''))); return this; }
        or() { return this; }
        order(column?: string, options?: { ascending?: boolean }) { if (column) this.sort = { column, ascending: options?.ascending !== false }; return this; }
        limit(n: number) { this.max = n; return this; }
        maybeSingle() { return this.run(true); }
        single() { return this.run(true, true); }
        then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) { return this.run(false).then(resolve, reject); }

        private async run(single: boolean, strict = false): Promise<{ data: unknown; error: unknown }> {
            if (db.errors.tables.has(this.table)) return { data: null, error: { message: 'forced failure' } };
            const rows = (db.tables[this.table] ??= []);
            let out: Row[] = [];
            if (this.action === 'insert') {
                out = this.payload.map((row) => {
                    const existing = this.conflict ? rows.find((r) => r[this.conflict!] === row[this.conflict!]) : undefined;
                    if (existing) { Object.assign(existing, row); return existing; }
                    const stored = { id: randomUUID(), ...(TABLE_DEFAULTS[this.table] ?? {}), ...row };
                    rows.push(stored);
                    return stored;
                });
            } else {
                const sorted = this.sort ? [...rows].sort((a, b) => (String(a[this.sort!.column]) < String(b[this.sort!.column]) ? -1 : String(a[this.sort!.column]) > String(b[this.sort!.column]) ? 1 : 0) * (this.sort!.ascending ? 1 : -1)) : rows;
                const matched = sorted.filter((row) => this.filters.every((f) => f(row))).slice(0, this.max);
                if (this.action === 'update') matched.forEach((row) => Object.assign(row, this.patch));
                if (this.action === 'delete') db.tables[this.table] = rows.filter((row) => !matched.includes(row));
                out = matched;
            }
            if (this.head) return { data: null, count: out.length, error: null } as { data: unknown; error: unknown };
            if (single) {
                if (out.length === 0) return { data: null, error: strict ? { message: 'no row' } : null };
                return { data: this.returning || this.action === 'select' ? out[0] : null, error: null };
            }
            return { data: this.returning || this.action === 'select' ? out : null, error: null };
        }
    }

    db.client = {
        from: (table: string) => new Query(table),
        rpc: async (name, args) => {
            if (db.errors.rpcs.has(name)) return { data: null, error: { message: 'forced failure' } };
            const handler = db.rpcs[name];
            return handler ? { data: handler(args), error: null } : { data: null, error: { message: 'unknown rpc' } };
        },
        auth: { admin: {} },
    };
    return db;
}

/** The two SQL functions of `auth_attempts`, with the same rules as the migration. */
export function installAuthAttemptRpcs(db: FakeDb, clock: () => number = Date.now) {
    const rows = () => (db.tables.auth_attempts ??= []);
    const find = (bucket: unknown, hash: unknown) => rows().find((r) => r.bucket === bucket && r.key_hash === hash);
    db.rpcs.register_auth_failure = (args) => {
        const now = clock();
        const windowMs = Number(args.p_window_seconds) * 1000;
        let row = find(args.p_bucket, args.p_key_hash);
        if (!row) {
            row = { bucket: args.p_bucket, key_hash: args.p_key_hash, failures: 1, window_started_at: now, locked_until: null };
            rows().push(row);
        } else if (Number(row.window_started_at) < now - windowMs) {
            row.failures = 1;
            row.window_started_at = now;
        } else {
            row.failures = Number(row.failures) + 1;
        }
        if (Number(row.failures) >= Number(args.p_max)) {
            row.locked_until = now + Number(args.p_lock_seconds) * 1000;
            row.failures = 0;
            row.window_started_at = now;
        }
        return row.locked_until ? new Date(Number(row.locked_until)).toISOString() : null;
    };
    db.rpcs.auth_locked_until = (args) => {
        const row = find(args.p_bucket, args.p_key_hash);
        return row && row.locked_until && Number(row.locked_until) > clock() ? new Date(Number(row.locked_until)).toISOString() : null;
    };
}

/**
 * `consume_usage` with the same rules as the migration (the month is the caller's `period`,
 * since the fake has no time zone): counts unless the limit would be passed, negative gives back.
 */
export function installUsageRpc(db: FakeDb, period: () => string = () => '2027-01-01') {
    db.rpcs.consume_usage = (args) => {
        const rows = (db.tables.organization_usage ??= []);
        const amount = Number(args.p_amount);
        const limit = args.p_limit === null || args.p_limit === undefined ? null : Number(args.p_limit);
        let row = rows.find((r) => r.organization_id === args.p_organization_id && r.period === period() && r.metric === args.p_metric);
        if (amount === 0) return true;
        if (amount < 0) { if (row) row.used = Math.max(0, Number(row.used) + amount); return true; }
        if (limit !== null && amount > limit) return false;
        if (!row) { row = { organization_id: args.p_organization_id, period: period(), metric: args.p_metric, used: 0 }; rows.push(row); }
        if (limit !== null && Number(row.used) + amount > limit) return false;
        row.used = Number(row.used) + amount;
        return true;
    };
}
