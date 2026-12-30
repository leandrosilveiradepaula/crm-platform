#!/usr/bin/env python3
"""Real PostgreSQL checks: the record of scheduled-job runs and the two-step sign-in tables.

Runs against a throwaway local database that already replayed every migration.
Synthetic data only; refuses anything but a specifically named local database.
"""
from __future__ import annotations

import os
import re
import uuid
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

DSN = os.environ.get("CRM_PARTIAL_PIX_TEST_DSN", "")
INFO = conninfo_to_dict(DSN)
if (os.environ.get("CRM_PARTIAL_PIX_ISOLATED") != "true" or INFO.get("host") not in ("127.0.0.1", "localhost")
        or INFO.get("dbname") not in ("crm_partial_pix_test", "crm_pix_ofx_test")):
    raise SystemExit("REFUSING_NON_ISOLATED_CRM_DATABASE")

SERVER_PRIVILEGES = {
    "cron_runs": {"SELECT", "INSERT", "DELETE"},
    "user_mfa": {"SELECT", "INSERT", "UPDATE", "DELETE"},
    "mfa_recovery_codes": {"SELECT", "INSERT", "UPDATE", "DELETE"},
}
ALL_PRIVILEGES = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER")
SECRET = re.compile(r"(ciphertext|secret|token|password|api_key|private|credential|hash|salt)", re.I)
MIGRATION = Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "20270214000000_platform_operations_and_mfa.sql"


def scalar(db, sql, *args):
    return db.execute(sql, args or None).fetchone()[0]


def refused(db, sql, *args, error=psycopg.errors.Error):
    db.execute("SAVEPOINT probe")
    try:
        db.execute(sql, args or None)
    except error:
        db.execute("ROLLBACK TO SAVEPOINT probe")
        return True
    db.execute("ROLLBACK TO SAVEPOINT probe")
    return False


admin = psycopg.connect(DSN, autocommit=True)

# A-1: new tables are server-only, with exactly the grants the application needs.
for table, allowed in SERVER_PRIVILEGES.items():
    assert scalar(admin, "SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", f"public.{table}"), table
    assert scalar(admin, "SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = %s", table) == 0, table
    for role in ("anon", "authenticated", "public"):
        for privilege in ALL_PRIVILEGES:
            assert not scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, f"public.{table}", privilege), (role, table, privilege)
    for privilege in ALL_PRIVILEGES:
        assert scalar(admin, "SELECT has_table_privilege('service_role', %s, %s)", f"public.{table}", privilege) == (privilege in allowed), (table, privilege)

# P-1: the migration is safe to run twice.
admin.execute(MIGRATION.read_text(encoding="utf-8"))

# P-2: the clinic requirement defaults to off and is a plain boolean.
org = uuid.uuid4()
user = uuid.uuid4()
admin.execute("BEGIN")
admin.execute("INSERT INTO public.organizations (id, name) VALUES (%s, 'Clínica Duas Etapas')", (org,))
assert scalar(admin, "SELECT require_mfa FROM public.organizations WHERE id = %s", org) is False
assert refused(admin, "UPDATE public.organizations SET require_mfa = NULL WHERE id = %s", org, error=psycopg.errors.NotNullViolation)

# P-3: job runs keep to their rules.
now_args = ("2027-01-01 10:00+00", "2027-01-01 10:01+00")
ok_sql = "INSERT INTO public.cron_runs (job, status, started_at, finished_at, summary, error) VALUES (%s, %s, %s, %s, %s::jsonb, %s)"
admin.execute(ok_sql, ("appointment-reminders", "ok", *now_args, '{"sent": 3}', None))
admin.execute(ok_sql, ("appointment-reminders", "partial", *now_args, "{}", "surveys: Error: x"))
for bad_job in ("Bad Job", "x", "1abc", "a" * 61):
    assert refused(admin, ok_sql, bad_job, "ok", *now_args, "{}", None, error=psycopg.errors.CheckViolation), bad_job
assert refused(admin, ok_sql, "lead-inactivity", "done", *now_args, "{}", None, error=psycopg.errors.CheckViolation)
assert refused(admin, ok_sql, "lead-inactivity", "ok", "2027-01-01 10:01+00", "2027-01-01 10:00+00", "{}", None, error=psycopg.errors.CheckViolation)
assert refused(admin, ok_sql, "lead-inactivity", "failed", *now_args, "{}", "x" * 301, error=psycopg.errors.CheckViolation)
assert scalar(admin, "SELECT count(*) FROM public.cron_runs WHERE job = 'appointment-reminders'") == 2

# P-4: sign-in security tables.
secret_sql = "INSERT INTO public.user_mfa (user_id, organization_id, secret_sealed) VALUES (%s, %s, %s)"
assert refused(admin, secret_sql, user, org, "short", error=psycopg.errors.CheckViolation)
admin.execute(secret_sql, (user, org, "v1:" + "a" * 40))
assert scalar(admin, "SELECT last_step FROM public.user_mfa WHERE user_id = %s", user) == 0
assert refused(admin, secret_sql, user, org, "v1:" + "b" * 40, error=psycopg.errors.UniqueViolation), "one enrollment per person"
assert refused(admin, "UPDATE public.user_mfa SET last_step = -1 WHERE user_id = %s", user, error=psycopg.errors.CheckViolation)
code_sql = "INSERT INTO public.mfa_recovery_codes (user_id, organization_id, code_hash) VALUES (%s, %s, %s)"
assert refused(admin, code_sql, user, org, "not-a-hash", error=psycopg.errors.CheckViolation)
admin.execute(code_sql, (user, org, "a" * 64))
assert refused(admin, code_sql, user, org, "a" * 64, error=psycopg.errors.UniqueViolation), "a hash is unique"

# P-5: a code is spent once, atomically (the same statement the service runs).
spend = "UPDATE public.mfa_recovery_codes SET used_at = now() WHERE user_id = %s AND code_hash = %s AND used_at IS NULL RETURNING id"
assert len(admin.execute(spend, (user, "a" * 64)).fetchall()) == 1
assert len(admin.execute(spend, (user, "a" * 64)).fetchall()) == 0
# A TOTP step is accepted only when newer than the last one.
advance = "UPDATE public.user_mfa SET last_step = %s WHERE user_id = %s AND last_step < %s RETURNING user_id"
assert len(admin.execute(advance, (58000000, user, 58000000)).fetchall()) == 1
assert len(admin.execute(advance, (58000000, user, 58000000)).fetchall()) == 0
assert len(admin.execute(advance, (57999999, user, 57999999)).fetchall()) == 0
admin.execute("ROLLBACK")

# E-1: the company export leaves the new platform tables out and still exports no secret-looking column.
catalog = {row[0]: (row[1], row[2]) for row in admin.execute("SELECT table_name, columns, omitted FROM public.export_catalog()").fetchall()}
for table in ("user_mfa", "mfa_recovery_codes", "cron_runs", "organization_events", "organization_subscriptions", "organization_usage", "password_reset_tokens"):
    assert table not in catalog, table
for table, (columns, _omitted) in catalog.items():
    assert not any(SECRET.search(column) for column in (columns or [])), (table, columns)
assert len(catalog) > 50, len(catalog)
admin.execute("BEGIN")
org2 = uuid.uuid4()
admin.execute("INSERT INTO public.organizations (id, name) VALUES (%s, 'Clínica Exportação')", (org2,))
assert refused(admin, "SELECT public.export_table_page(%s, 'user_mfa', 0, 10)", org2, error=psycopg.errors.RaiseException)
admin.execute("ROLLBACK")

# A-2: the grants on the export functions survived the new definition.
for fn in ("public.export_catalog()",):
    for role in ("anon", "authenticated", "public"):
        assert not scalar(admin, "SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, fn), (role, fn)
    assert scalar(admin, "SELECT has_function_privilege('service_role', %s, 'EXECUTE')", fn)

# A-3: no table of the public schema is open to the API roles.
leaks = admin.execute(
    """SELECT count(*) FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'PUBLIC')"""
).fetchone()[0]
assert leaks == 0, leaks

print("verify_operations_mfa_pg: ok")
