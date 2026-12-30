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

TESTS = [("services", "test/two-company-isolation.sweep.test.ts"), ("actions, routes, links, webhook", "test/two-company-isolation.surface.test.ts")]
failures = []


def vitest(file, report, **extra):
    env = {**os.environ, "CRM_TWO_COMPANY_CONTEXT": str(context), "CRM_TWO_COMPANY_REPORT": str(report),
           "CRM_TWO_COMPANY_REST_URL": REST, "CRM_TWO_COMPANY_JWT_SECRET": JWT_SECRET, **extra}
    return subprocess.run(f"npx vitest run {file}", cwd=ROOT, env=env, shell=True).returncode


with tempfile.TemporaryDirectory() as folder:
    context = Path(folder, "context.json")
    context.write_text(json.dumps({"orgs": seed["orgs"], "users": seed["users"], "tables": seed["tables"], "rows": seed["rows"]}), encoding="utf-8")
    for me, victim in (("A", "B"), ("B", "A")):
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
            if code != 0 or changed or data.get("leaks"):
                failures.append(f"as {me}: {label}")

if failures:
    raise SystemExit("CRM_TWO_COMPANY_ISOLATION=FAIL " + "; ".join(failures))
print("CRM_TWO_COMPANY_ISOLATION=PASS")
