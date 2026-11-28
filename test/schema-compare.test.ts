import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-expect-error plain ESM script without type declarations
import { compareSnapshots, countDifferences, parseSnapshot, renderReport, RECONSTRUCTED_TABLES } from '../scripts/schema-compare/compare.mjs';

const sql = readFileSync('scripts/schema-compare/catalog_snapshot.sql', 'utf8');

const base = () => ({
    format: 'crm-platform-schema-snapshot/1',
    server_version: '17.0',
    tables: { 'public.leads': { kind: 'table', rls: true, rls_forced: false } },
    columns: {
        'public.leads.id': { type: 'uuid', not_null: true, default: 'gen_random_uuid()', identity: null, generated: null },
        'public.leads.status': { type: 'text', not_null: false, default: "'new'::text", identity: null, generated: null },
    },
    constraints: { 'public.leads.leads_pkey': { type: 'p', definition: 'PRIMARY KEY (id)' } },
    indexes: { 'public.leads.idx_leads_org': { definition: 'CREATE INDEX ON public.leads USING btree (organization_id)', constraint_backed: false } },
    policies: { 'public.leads.tenant': { command: 'ALL', permissive: 'PERMISSIVE', roles: ['authenticated'], using: 'x', with_check: 'x' } },
    table_grants: {},
    functions: {},
    triggers: {},
    views: {},
    enums: {},
    extensions: {},
});

describe('schema comparison tooling', () => {
    it('catalog snapshot query is read-only and never reads application rows', () => {
        // Ignore comments and string literals (regexes mention CREATE INDEX/TRIGGER).
        const code = sql.replace(/--.*$/gm, '').replace(/'(?:[^']|'')*'/g, "''");
        expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|GRANT|REVOKE|TRUNCATE|COPY|DO)\b/i);
        expect(code).not.toMatch(/\bFROM\s+(public|crm_internal|service_desk)\./i);
        expect(code).toMatch(/md5\(f\.prosrc\)/);
        expect(code.trim().endsWith('AS snapshot;')).toBe(true);
    });

    it('tracks exactly the tables the reconstruction migrations create', () => {
        const created = new Set<string>();
        for (const f of [
            '20260303235900_platform_untracked_baseline_tables.sql',
            '20261026204000_platform_untracked_email_templates.sql',
            '20261026204200_platform_untracked_module_tables.sql',
        ]) {
            const text = readFileSync(`supabase/migrations/${f}`, 'utf8');
            for (const m of text.matchAll(/CREATE TABLE IF NOT EXISTS (public\.[a-z_]+)/gi)) created.add(m[1]);
        }
        expect([...created].sort()).toEqual([...RECONSTRUCTED_TABLES].sort());
    });

    it('accepts raw JSON, Supabase "copy as JSON" and Supabase CSV exports', () => {
        const snap = base();
        const json = JSON.stringify(snap);
        expect(parseSnapshot(json).format).toBe(snap.format);
        expect(parseSnapshot(JSON.stringify([{ snapshot: snap }])).tables).toEqual(snap.tables);
        expect(parseSnapshot(JSON.stringify([{ snapshot: json }])).tables).toEqual(snap.tables);
        const csv = `snapshot\r\n"${json.replace(/"/g, '""')}"\r\n`;
        expect(parseSnapshot(`﻿${csv}`).columns).toEqual(snap.columns);
        expect(() => parseSnapshot('{"a":1}')).toThrow();
    });

    it('reports missing, extra, changed and renamed objects', () => {
        const origin = base();
        const dest = base();
        origin.columns['public.leads.source'] = { type: 'text', not_null: false, default: null, identity: null, generated: null };
        dest.columns['public.leads.status'] = { ...dest.columns['public.leads.status'], type: 'character varying(20)' };
        dest.columns['public.leads.extra'] = { type: 'jsonb', not_null: false, default: null, identity: null, generated: null };
        dest.indexes = { 'public.leads.leads_organization_id_idx': origin.indexes['public.leads.idx_leads_org'] };
        dest.policies['public.leads.tenant'] = { ...origin.policies['public.leads.tenant'], using: '  x  ' };

        const result = compareSnapshots(origin, dest);
        expect(result.columns.onlyOrigin).toEqual(['public.leads.source']);
        expect(result.columns.onlyDest).toEqual(['public.leads.extra']);
        expect(result.columns.changed).toEqual([{
            key: 'public.leads.status',
            fields: [{ field: 'type', origin: 'text', dest: 'character varying(20)' }],
        }]);
        expect(result.indexes.renamed).toHaveLength(1);
        expect(result.indexes.onlyOrigin).toEqual([]);
        expect(result.policies.changed).toEqual([]);
        expect(countDifferences(result)).toBe(3);

        const report = renderReport(result, origin, dest, { originLabel: 'o', destLabel: 'd' });
        expect(report).toContain('Diferenças: **3**');
        expect(report).toContain('| `public.leads` | sim | 3 |');
    });

    it('identical snapshots have no differences', () => {
        expect(countDifferences(compareSnapshots(base(), base()))).toBe(0);
    });
});
