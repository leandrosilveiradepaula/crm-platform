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


def snapshot(db, tables, org):
    out = {}
    for table in tables:
        out[table] = db.execute(
            f'SELECT count(*), coalesce(md5(string_agg(t::text, \'|\' ORDER BY t::text)), \'\') FROM public."{table}" t WHERE organization_id = %s', (org,)).fetchone()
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

before = snapshot(db, covered, ORG["B"])
with tempfile.TemporaryDirectory() as folder:
    context, report = Path(folder, "context.json"), Path(folder, "report.json")
    context.write_text(json.dumps({"orgs": seed["orgs"], "users": seed["users"], "tables": seed["tables"], "rows": seed["rows"]}), encoding="utf-8")
    env = {**os.environ, "CRM_TWO_COMPANY_CONTEXT": str(context), "CRM_TWO_COMPANY_REPORT": str(report),
           "CRM_TWO_COMPANY_REST_URL": REST, "CRM_TWO_COMPANY_JWT_SECRET": JWT_SECRET}
    result = subprocess.run("npx vitest run test/two-company-isolation.sweep.test.ts", cwd=ROOT, env=env, shell=True)
    sweep = json.loads(report.read_text(encoding="utf-8")) if report.exists() else {}

after = snapshot(db, covered, ORG["B"])
changed = sorted(t for t in covered if before[t] != after[t])
print(json.dumps({k: sweep.get(k) for k in ("methods", "reachedDatabase", "returnedOwnData", "requests")}))
for item in sweep.get("notLoaded", []):
    print("  service not loaded:", item)
for item in sweep.get("unscopedRequests", []):
    print("  request without company A's filter:", item["request"], "first seen in", item["firstSeenIn"])
for leak in sweep.get("leaks", []):
    print("  LEAK:", leak)
for table in changed:
    print("  COMPANY B DATA CHANGED:", table, before[table], "->", after[table])
if result.returncode != 0 or changed or sweep.get("leaks"):
    raise SystemExit("CRM_TWO_COMPANY_ISOLATION=FAIL")
print("CRM_TWO_COMPANY_ISOLATION=PASS")
