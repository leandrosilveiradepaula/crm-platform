#!/usr/bin/env python3
"""Two companies, one database: prove the service layer keeps them apart.

Runs only against a throwaway local database that already replayed every migration, with a
PostgREST container in front of it (the same HTTP surface supabase-js talks to in production).
Seeds synthetic rows for company A and company B in every table that carries `organization_id`,
runs `test/two-company-isolation.sweep.test.ts` (every service method called as company A with
company B's ids) and checks that company B's data is byte-identical afterwards.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

sys.path.insert(0, str(Path(__file__).resolve().parent))
from two_company_seed import ORG, Seeder  # noqa: E402

DSN = os.environ.get("CRM_PIX_OFX_TEST_DSN", "")
INFO = conninfo_to_dict(DSN)
if (os.environ.get("CRM_PIX_OFX_ISOLATED") != "true" or INFO.get("host") not in ("127.0.0.1", "localhost")
        or INFO.get("dbname") != "crm_pix_ofx_test"):
    raise SystemExit("REFUSING_NON_ISOLATED_CRM_DATABASE")

REST = os.environ.get("CRM_TWO_COMPANY_REST_URL", "http://127.0.0.1:3100")
JWT_SECRET = os.environ.get("CRM_TWO_COMPANY_JWT_SECRET", "isolation-test-jwt-secret-0123456789abcdef0123")
ROOT = Path(__file__).resolve().parents[2]
MIN_TABLES = 80  # a floor, so a seeder that silently stops filling tables cannot pass


# Columns that a stranger may legitimately change on a company's row. A WhatsApp delivery to a company's number whose
# signature does not match is shown to that company as a failed connection test ("assinatura não confere"), so a wrong
# app secret is not silent (see api/webhooks/whatsapp). Nothing else on the row may change.
IGNORED_COLUMNS = {"channel_connections": ["last_test_at", "last_test_ok", "last_test_message"]}


def snapshot(db, tables, org):
    out = {}
    for table in tables:
        row = f"(to_jsonb(t) - %s::text[])::text" if table in IGNORED_COLUMNS else "t::text"
        args = ([IGNORED_COLUMNS[table]] if table in IGNORED_COLUMNS else []) + [org]
        out[table] = db.execute(
            f'SELECT count(*), coalesce(md5(string_agg({row}, \'|\' ORDER BY {row})), \'\') FROM public."{table}" t WHERE organization_id = %s',
            args if table not in IGNORED_COLUMNS else [IGNORED_COLUMNS[table], IGNORED_COLUMNS[table], org]).fetchone()
    return out


def cross_references(db):
    """Rows that point at a row of another company: every foreign key between two company tables, checked in SQL."""
    edges = db.execute("""
        SELECT c.conrelid::regclass::text, a.attname, c.confrelid::regclass::text, pa.attname
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
        WHERE c.contype = 'f' AND cardinality(c.conkey) = 1 AND c.connamespace = 'public'::regnamespace
          AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id' AND NOT x.attisdropped)
          AND EXISTS (SELECT 1 FROM pg_attribute y WHERE y.attrelid = c.confrelid AND y.attname = 'organization_id' AND NOT y.attisdropped)
    """).fetchall()
    found = {}
    for child, column, parent, parent_column in edges:
        count = db.execute(f'SELECT count(*) FROM {child} c JOIN {parent} p ON p."{parent_column}" = c."{column}" '
                           f'WHERE c.organization_id IS DISTINCT FROM p.organization_id AND c.organization_id IN (%s, %s) AND p.organization_id IS NOT NULL',
                           (ORG["A"], ORG["B"])).fetchone()[0]
        if count:
            found[f"{child}.{column} -> {parent}.{parent_column}"] = count
    return len(edges), found


def new_crossings(found, known):
    """References across companies that were not there before this stage (a reused database may hold older ones)."""
    return [f"{edge}: {count - known.get(edge, 0)} new row(s) point at another company" for edge, count in found.items() if count > known.get(edge, 0)]


db = psycopg.connect(DSN, autocommit=True)
try:
    urllib.request.urlopen(urllib.request.Request(f"{REST}/organizations?limit=1"), timeout=5)
except urllib.error.HTTPError:
    pass  # 401 without a token still proves PostgREST answers
except OSError as error:
    raise SystemExit(f"POSTGREST_UNREACHABLE: {error}")

seed = Seeder(db).run()
covered, missing, read_only = seed["covered"], seed["missing"], seed["read_only"]
print(f"seeded both companies in {len(covered)} of {len(seed['tables'])} tables "
      f"({len(read_only)} are not writable by the server role, {len(missing)} not seeded)")
for table, why in sorted(missing.items()):
    print(f"  not seeded: {table} ({why[:90]})")
assert len(covered) >= MIN_TABLES, f"only {len(covered)} tables seeded"

# The two companies really are in the same tables: a table with data for only one side would prove nothing.
for table in covered:
    for tag, org in ORG.items():
        assert db.execute(f'SELECT count(*) FROM public."{table}" WHERE organization_id = %s', (org,)).fetchone()[0] >= 1, (table, tag)

edges, crossing = cross_references(db)
print(f"foreign keys between company tables checked: {edges}")
# Every such reference carries the trigger that refuses a row pointing at another company (migration 20270215000000).
unguarded = db.execute("""
    SELECT c.conrelid::regclass::text || '.' || a.attname
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND cardinality(c.conkey) = 1 AND c.connamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute y WHERE y.attrelid = c.confrelid AND y.attname = 'organization_id' AND NOT y.attisdropped)
      AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.conrelid AND t.tgname = left('zz_same_org_' || a.attname, 63) AND NOT t.tgisinternal)
""").fetchall()
for (name,) in unguarded:
    print("  REFERENCE WITHOUT THE SAME-COMPANY TRIGGER:", name)
assert not unguarded, "call public.guard_same_organization_references() in the migration that adds the table"
assert edges >= 80, f"only {edges} foreign keys checked"
if crossing:
    print("  references across companies already in this database (an earlier run):", json.dumps(crossing))

TESTS = [("services", "test/two-company-isolation.sweep.test.ts"), ("actions, routes, links, webhook", "test/two-company-isolation.surface.test.ts")]
failures = []


def vitest(file, report, **extra):
    env = {**os.environ, "CRM_TWO_COMPANY_CONTEXT": str(context), "CRM_TWO_COMPANY_REPORT": str(report),
           "CRM_TWO_COMPANY_REST_URL": REST, "CRM_TWO_COMPANY_JWT_SECRET": JWT_SECRET, **extra}
    return subprocess.run(f"npx vitest run {file}", cwd=ROOT, env=env, shell=True).returncode


with tempfile.TemporaryDirectory() as folder:
    context = Path(folder, "context.json")
    context.write_text(json.dumps({"orgs": seed["orgs"], "users": seed["users"], "tables": seed["tables"], "rows": seed["rows"]}), encoding="utf-8")
    for me, victim in (("A", "B"), ("B", "A")) if os.environ.get("CRM_TWO_COMPANY_ONLY") != "cron" else ():
        for label, file in TESTS:
            report = Path(folder, f"{me}-{Path(file).stem}.json")
            # Both companies get a WhatsApp number and the same patient phone before anything is measured
            # (an earlier run may have removed them, which is legitimate for the company that did it).
            if vitest(TESTS[1][1], Path(folder, "prepare.json"), CRM_TWO_COMPANY_PHASE="prepare", CRM_TWO_COMPANY_ME=me) != 0:
                raise SystemExit("CRM_TWO_COMPANY_ISOLATION=FAIL (prepare)")
            before = snapshot(db, covered, ORG[victim])
            code = vitest(file, report, CRM_TWO_COMPANY_ME=me)
            after = snapshot(db, covered, ORG[victim])
            changed = sorted(t for t in covered if before[t] != after[t])
            data = json.loads(report.read_text(encoding="utf-8")) if report.exists() else {}
            print(f"[as {me}] {label}: " + json.dumps({k: v for k, v in data.items() if k not in ("leaks", "unscopedRequests", "notLoaded", "me")}))
            for item in data.get("notLoaded", []):
                print("  not loaded:", item)
            for item in data.get("unscopedRequests", []):
                print("  request without the caller's company:", item["request"], "first seen in", item["firstSeenIn"])
            for leak in data.get("leaks", []):
                print("  LEAK:", leak)
            for table in changed:
                print(f"  COMPANY {victim} DATA CHANGED:", table, before[table], "->", after[table])
            _, now_crossing = cross_references(db)
            added = new_crossings(now_crossing, crossing)
            crossing = now_crossing
            for item in added:
                print("  CROSS-COMPANY REFERENCE:", item)
            if code != 0 or changed or data.get("leaks") or added:
                failures.append(f"as {me}: {label}")

    # The scheduled jobs walk every company in one run, so they run once with both seeded.
    report = Path(folder, "cron.json")
    before = {tag: snapshot(db, covered, ORG[tag]) for tag in ("A", "B")}
    code = vitest("test/two-company-isolation.cron.test.ts", report, CRM_TWO_COMPANY_PHASE="cron", CRM_TWO_COMPANY_ME="A")
    data = json.loads(report.read_text(encoding="utf-8")) if report.exists() else {}
    print("[cron] " + json.dumps({k: v for k, v in data.items() if k not in ("leaks", "unscopedRequests")}))
    for leak in data.get("leaks", []):
        print("  LEAK:", leak)
    _, now_crossing = cross_references(db)
    added = new_crossings(now_crossing, crossing)
    for item in added:
        print("  CROSS-COMPANY REFERENCE:", item)
    if code != 0 or data.get("leaks") or added:
        failures.append("scheduled jobs")

if failures:
    raise SystemExit("CRM_TWO_COMPANY_ISOLATION=FAIL " + "; ".join(failures))
print("CRM_TWO_COMPANY_ISOLATION=PASS")
