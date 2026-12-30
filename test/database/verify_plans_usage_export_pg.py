#!/usr/bin/env python3
"""Real PostgreSQL checks: plans, subscriptions, usage counters and the export of one company.

Runs against a throwaway local database that already replayed every migration.
Synthetic data only; refuses anything but a specifically named local database.
"""
from __future__ import annotations

import os
import re
import threading
import uuid

import psycopg
from psycopg.conninfo import conninfo_to_dict

DSN = os.environ.get("CRM_PARTIAL_PIX_TEST_DSN", "")
INFO = conninfo_to_dict(DSN)
if (os.environ.get("CRM_PARTIAL_PIX_ISOLATED") != "true" or INFO.get("host") not in ("127.0.0.1", "localhost")
        or INFO.get("dbname") not in ("crm_partial_pix_test", "crm_pix_ofx_test")):
    raise SystemExit("REFUSING_NON_ISOLATED_CRM_DATABASE")

NEW_TABLES = ("plans", "organization_subscriptions", "organization_usage", "organization_events")
SERVER_PRIVILEGES = {"plans": {"SELECT", "INSERT", "UPDATE"}, "organization_subscriptions": {"SELECT", "INSERT", "UPDATE"},
                     "organization_usage": {"SELECT", "INSERT", "UPDATE"}, "organization_events": {"SELECT", "INSERT"}}
ALL_PRIVILEGES = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER")
FUNCTIONS = ("public.consume_usage(uuid, text, integer, integer)", "public.export_catalog()", "public.export_table_page(uuid, text, integer, integer)")
PLATFORM_TABLES = {"password_reset_tokens", "organization_subscriptions", "organization_usage", "organization_events"}
SECRET = re.compile(r"(ciphertext|secret|token|password|api_key|private|credential|hash|salt)", re.I)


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

# A-1: new tables are server-only.
for table in NEW_TABLES:
    assert scalar(admin, "SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", f"public.{table}"), table
    assert scalar(admin, "SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = %s", table) == 0, table
    for role in ("anon", "authenticated", "public"):
        for privilege in ALL_PRIVILEGES:
            assert not scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, f"public.{table}", privilege), (role, table, privilege)
    for privilege in ALL_PRIVILEGES:
        assert scalar(admin, "SELECT has_table_privilege('service_role', %s, %s)", f"public.{table}", privilege) == (privilege in SERVER_PRIVILEGES[table]), (table, privilege)
for fn in FUNCTIONS:
    for role in ("anon", "authenticated", "public"):
        assert not scalar(admin, "SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, fn), (role, fn)
    assert scalar(admin, "SELECT has_function_privilege('service_role', %s, 'EXECUTE')", fn), fn

# P-1: the migration is safe to run twice.
from pathlib import Path  # noqa: E402
MIGRATION = Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "20270213000000_platform_plans_usage_and_export.sql"
admin.execute(MIGRATION.read_text(encoding="utf-8"))

# P-2: plan and subscription constraints.
org = uuid.uuid4()
suffix = uuid.uuid4().hex[:8]
code = f"qa-{suffix}"
admin.execute("BEGIN")
admin.execute("INSERT INTO public.organizations (id, name) VALUES (%s, 'Clínica Plano')", (org,))
for bad in ("Basico", "x", "a b", "-ab"):
    assert refused(admin, "INSERT INTO public.plans (code, name) VALUES (%s, 'Plano Teste')", bad, error=psycopg.errors.CheckViolation), bad
assert refused(admin, "INSERT INTO public.plans (code, name, max_users) VALUES (%s, 'Plano Teste', 0)", f"qb-{suffix}", error=psycopg.errors.CheckViolation)
assert refused(admin, "INSERT INTO public.plans (code, name, max_ai_calls) VALUES (%s, 'Plano Teste', -1)", f"qb-{suffix}", error=psycopg.errors.CheckViolation)
admin.execute("INSERT INTO public.plans (code, name, max_users, max_whatsapp_messages, max_ai_calls) VALUES (%s, 'Plano Teste', 5, 10, 0)", (code,))
assert refused(admin, "INSERT INTO public.organization_subscriptions (organization_id, plan_code, status) VALUES (%s, %s, 'trial')", org, code, error=psycopg.errors.CheckViolation), "trial needs an end"
assert refused(admin, "INSERT INTO public.organization_subscriptions (organization_id, plan_code, status) VALUES (%s, %s, 'canceled')", org, code, error=psycopg.errors.CheckViolation), "cancel needs a date"
assert refused(admin, "INSERT INTO public.organization_subscriptions (organization_id, plan_code, status, canceled_at) VALUES (%s, %s, 'active', now())", org, code, error=psycopg.errors.CheckViolation), "date without cancel"
assert refused(admin, "INSERT INTO public.organization_subscriptions (organization_id, plan_code, status) VALUES (%s, 'inexistente', 'active')", org, error=psycopg.errors.ForeignKeyViolation)
assert refused(admin, "INSERT INTO public.organization_subscriptions (organization_id, plan_code, status) VALUES (gen_random_uuid(), %s, 'active')", code, error=psycopg.errors.ForeignKeyViolation)
admin.execute("INSERT INTO public.organization_subscriptions (organization_id, plan_code, status, trial_ends_at) VALUES (%s, %s, 'trial', now() + interval '14 days')", (org, code))
admin.execute("UPDATE public.organization_subscriptions SET status = 'canceled', canceled_at = now(), cancel_reason = 'teste' WHERE organization_id = %s", (org,))
assert refused(admin, "INSERT INTO public.organization_events (organization_id, kind) VALUES (%s, 'Bad Kind')", org, error=psycopg.errors.CheckViolation)
admin.execute("INSERT INTO public.organization_events (organization_id, kind, detail) VALUES (%s, 'canceled', '{}')", (org,))
admin.execute("COMMIT")

# U-1: counting stops exactly at the limit, refusals change nothing, units can be given back, null is unlimited.
usage_org = uuid.uuid4()
consume = "SELECT public.consume_usage(%s, %s, %s, %s)"
for _ in range(3):
    assert scalar(admin, consume, usage_org, "whatsapp_messages", 1, 3) is True
assert scalar(admin, consume, usage_org, "whatsapp_messages", 1, 3) is False
period = scalar(admin, "SELECT (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'))::date")
used = lambda metric: scalar(admin, "SELECT coalesce(sum(used), 0) FROM public.organization_usage WHERE organization_id = %s AND metric = %s AND period = %s", usage_org, metric, period)  # noqa: E731
assert used("whatsapp_messages") == 3
assert scalar(admin, consume, usage_org, "whatsapp_messages", -1, None) is True
assert used("whatsapp_messages") == 2
assert scalar(admin, consume, usage_org, "whatsapp_messages", -50, None) is True
assert used("whatsapp_messages") == 0, "never below zero"
assert scalar(admin, consume, usage_org, "ai_calls", 1, 0) is False, "limit zero refuses and creates no row"
assert admin.execute("SELECT 1 FROM public.organization_usage WHERE organization_id = %s AND metric = 'ai_calls'", (usage_org,)).fetchone() is None
for _ in range(25):
    assert scalar(admin, consume, usage_org, "ai_calls", 1, None) is True
assert used("ai_calls") == 25 and used("whatsapp_messages") == 0, "metrics are counted apart"
admin.execute("BEGIN")
assert refused(admin, consume, usage_org, "emails", 1, None, error=psycopg.errors.CheckViolation), "unknown metric"
admin.execute("COMMIT")

# U-2: concurrent callers never pass the limit.
race_org = uuid.uuid4()
results: list[bool] = []
guard = threading.Lock()


def worker():
    with psycopg.connect(DSN, autocommit=True) as db:
        outcome = scalar(db, consume, race_org, "whatsapp_messages", 1, 10)
    with guard:
        results.append(outcome)


threads = [threading.Thread(target=worker) for _ in range(30)]
[t.start() for t in threads]
[t.join() for t in threads]
assert results.count(True) == 10 and results.count(False) == 20, results
assert scalar(admin, "SELECT used FROM public.organization_usage WHERE organization_id = %s", race_org) == 10

# E-1: the export lists every table with an organization_id, minus the platform tables, and hides every secret-looking column.
catalog = {row[0]: (row[1] or [], row[2]) for row in admin.execute("SELECT table_name, columns, omitted FROM public.export_catalog()")}
expected_tables = {row[0] for row in admin.execute(
    "SELECT DISTINCT c.table_name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
    "WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.column_name = 'organization_id'")} - PLATFORM_TABLES
assert set(catalog) == expected_tables, (set(catalog) ^ expected_tables)
assert len(catalog) > 80, f"expected the full replay, found {len(catalog)} exportable tables"
secret_columns = 0
for table, (columns, omitted) in catalog.items():
    assert "organization_id" in columns, table
    assert not [c for c in columns if SECRET.search(c)], (table, columns)
    assert all(SECRET.search(c) for c in omitted), (table, omitted)
    secret_columns += len(omitted)
actual_secret = {(r[0], r[1]) for r in admin.execute(
    "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name ~* '(ciphertext|secret|token|password|api_key|private|credential|hash|salt)'")}
exported_secret = {(t, c) for t, (_cols, omitted) in catalog.items() for c in omitted}
assert {pair for pair in actual_secret if pair[0] in catalog} == exported_secret
assert secret_columns > 0 and ("service_agent_llm", "api_key_ciphertext") in exported_secret
assert not PLATFORM_TABLES & set(catalog) and "organizations" not in catalog and "auth_attempts" not in catalog

# E-2: one page of one company's rows, without secrets, in key order, never another company's.
org_a, org_b = uuid.uuid4(), uuid.uuid4()
admin.execute("INSERT INTO public.organizations (id, name) VALUES (%s, 'Clínica A'), (%s, 'Clínica B')", (org_a, org_b))
admin.execute("INSERT INTO public.service_agent_llm (organization_id, provider, model, effort, api_key_ciphertext, api_key_hint) VALUES (%s, 'openai', 'm', 'low', 'SEGREDO-A', '1111'), (%s, 'openai', 'm', 'low', 'SEGREDO-B', '2222')", (org_a, org_b))
page = scalar(admin, "SELECT public.export_table_page(%s, 'service_agent_llm', 0, 10)", org_a)
assert len(page) == 1 and page[0]["organization_id"] == str(org_a) and page[0]["provider"] == "openai", page
assert "api_key_ciphertext" not in page[0] and "api_key_hint" not in page[0] and "SEGREDO" not in str(page)
assert scalar(admin, "SELECT public.export_table_page(%s, 'service_agent_llm', 1, 10)", org_a) == []
assert scalar(admin, "SELECT jsonb_array_length(public.export_table_page(%s, 'service_agent_llm', 0, 100000))", org_a) == 1, "limit is clamped"
assert scalar(admin, "SELECT public.export_table_page(gen_random_uuid(), 'service_agent_llm', 0, 10)") == []
admin.execute("BEGIN")
for bad in ("organizations", "password_reset_tokens", "organization_subscriptions", "auth_attempts", "profiles; DROP TABLE public.plans", "pg_catalog.pg_class", "nao_existe"):
    assert refused(admin, "SELECT public.export_table_page(%s, %s, 0, 10)", org_a, bad, error=psycopg.errors.RaiseException), bad
admin.execute("COMMIT")

# E-3: the server role runs the export; the signed-in role cannot.
with psycopg.connect(DSN, autocommit=True) as server:
    server.execute("SET ROLE service_role")
    assert scalar(server, "SELECT jsonb_array_length(public.export_table_page(%s, 'service_agent_llm', 0, 10))", org_a) == 1
    assert scalar(server, "SELECT count(*) FROM public.export_catalog()") == len(catalog)
    assert scalar(server, consume, usage_org, "ai_calls", 1, None) is True
with psycopg.connect(DSN, autocommit=True) as signed_in:
    signed_in.execute("SET ROLE authenticated")
    for statement in ("SELECT * FROM public.plans", "SELECT * FROM public.organization_usage", "SELECT * FROM public.export_catalog()",
                      "SELECT public.export_table_page(gen_random_uuid(), 'profiles', 0, 1)", "SELECT public.consume_usage(gen_random_uuid(), 'ai_calls', 1, NULL)"):
        try:
            signed_in.execute(statement)
        except psycopg.errors.InsufficientPrivilege:
            continue
        raise AssertionError(f"authenticated could run: {statement}")

# Clean up the synthetic rows.
admin.execute("DELETE FROM public.service_agent_llm WHERE organization_id IN (%s, %s)", (org_a, org_b))
admin.execute("DELETE FROM public.organization_usage WHERE organization_id IN (%s, %s)", (usage_org, race_org))
admin.execute("DELETE FROM public.organization_events WHERE organization_id = %s", (org,))
admin.execute("DELETE FROM public.organization_subscriptions WHERE organization_id = %s", (org,))
admin.execute("DELETE FROM public.plans WHERE code = %s", (code,))
print("plans, usage counters and export verified")
