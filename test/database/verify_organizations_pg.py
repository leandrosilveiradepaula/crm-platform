#!/usr/bin/env python3
"""Real PostgreSQL checks: companies, sign-in attempt counters and new password links.

Runs against a throwaway local database that already replayed every migration.
Synthetic data only; refuses anything but a specifically named local database.
"""
from __future__ import annotations

import hashlib
import os
import uuid
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

DSN = os.environ.get("CRM_PARTIAL_PIX_TEST_DSN", "")
INFO = conninfo_to_dict(DSN)
if (os.environ.get("CRM_PARTIAL_PIX_ISOLATED") != "true" or INFO.get("host") not in ("127.0.0.1", "localhost")
        or INFO.get("dbname") not in ("crm_partial_pix_test", "crm_pix_ofx_test")):
    raise SystemExit("REFUSING_NON_ISOLATED_CRM_DATABASE")

MIGRATION = Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "20270212000000_platform_organizations_and_login_guard.sql"
NEW_TABLES = ("organizations", "auth_attempts", "password_reset_tokens")
FUNCTIONS = ("public.register_auth_failure(text, text, integer, integer, integer)", "public.auth_locked_until(text, text)")


def scalar(db, sql, *args):
    return db.execute(sql, args or None).fetchone()[0]


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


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

# A-1: new tables are server-only. RLS on, no policy, API roles closed, server role limited to what it needs.
for table in NEW_TABLES:
    assert scalar(admin, "SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", f"public.{table}"), table
    assert scalar(admin, "SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = %s", table) == 0, table
    for role in ("anon", "authenticated", "public"):
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
            assert not scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, f"public.{table}", privilege), (role, table, privilege)
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert scalar(admin, "SELECT has_table_privilege('service_role', %s, %s)", f"public.{table}", privilege), (table, privilege)
    for privilege in ("DELETE", "TRUNCATE"):
        expected = table == "auth_attempts" and privilege == "DELETE"
        assert scalar(admin, "SELECT has_table_privilege('service_role', %s, %s)", f"public.{table}", privilege) == expected, (table, privilege)
for fn in FUNCTIONS:
    for role in ("anon", "authenticated", "public"):
        assert not scalar(admin, "SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, fn), (role, fn)
    assert scalar(admin, "SELECT has_function_privilege('service_role', %s, 'EXECUTE')", fn), fn

# A-2: the migration can run twice, and it names companies that exist only as an id on a profile.
org_new = uuid.uuid4()
user = uuid.uuid4()
admin.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s)", (user, f"{user}@example.test"))
admin.execute("INSERT INTO public.profiles (id, organization_id, role, status, full_name) VALUES (%s, %s, 'admin', 'active', 'QA') "
              "ON CONFLICT (id) DO UPDATE SET organization_id = excluded.organization_id, role = 'admin', status = 'active'", (user, org_new))
assert scalar(admin, "SELECT count(*) FROM public.organizations WHERE id = %s", org_new) == 0
admin.execute(MIGRATION.read_text(encoding="utf-8"))
name, status = admin.execute("SELECT name, status FROM public.organizations WHERE id = %s", (org_new,)).fetchone()
assert status == "active" and name.startswith("Organização "), (name, status)
before = scalar(admin, "SELECT count(*) FROM public.organizations")
admin.execute(MIGRATION.read_text(encoding="utf-8"))
assert scalar(admin, "SELECT count(*) FROM public.organizations") == before

# O-1: organization constraints.
org = uuid.uuid4()
admin.execute("BEGIN")
assert refused(admin, "INSERT INTO public.organizations (id, name) VALUES (gen_random_uuid(), 'x')"), "name too short"
assert refused(admin, "INSERT INTO public.organizations (id, name, status) VALUES (gen_random_uuid(), 'Clínica Teste', 'gone')"), "unknown status"
assert refused(admin, "INSERT INTO public.organizations (id, name, status) VALUES (gen_random_uuid(), 'Clínica Teste', 'suspended')"), "suspended without date"
assert refused(admin, "INSERT INTO public.organizations (id, name, suspended_at) VALUES (gen_random_uuid(), 'Clínica Teste', now())"), "date without suspension"
admin.execute("INSERT INTO public.organizations (id, name) VALUES (%s, 'Clínica Teste')", (org,))
admin.execute("UPDATE public.organizations SET status = 'suspended', suspended_at = now(), suspended_reason = 'teste' WHERE id = %s", (org,))
admin.execute("UPDATE public.organizations SET status = 'active', suspended_at = NULL, suspended_reason = NULL WHERE id = %s", (org,))
admin.execute("COMMIT")

# A-3: the first administrator is invited by the operator, so invited_by may be empty.
assert scalar(admin, "SELECT is_nullable = 'YES' FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'invitations' AND column_name = 'invited_by'")
assert scalar(admin, "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'session_not_before'") == 1

# L-1: five failures lock the key, a different key is untouched, and a success path (delete) clears it.
key, other = digest("login:" + str(uuid.uuid4())), digest("login:" + str(uuid.uuid4()))
args = lambda k: ("login:email", k, 5, 900, 900)  # noqa: E731
call = "SELECT public.register_auth_failure(%s, %s, %s, %s, %s)"
for attempt in range(4):
    assert scalar(admin, call, *args(key)) is None, attempt
assert scalar(admin, "SELECT public.auth_locked_until('login:email', %s)", key) is None
locked = scalar(admin, call, *args(key))
assert locked is not None
assert scalar(admin, "SELECT %s > now() + interval '14 minutes' AND %s < now() + interval '16 minutes'", locked, locked)
assert scalar(admin, "SELECT public.auth_locked_until('login:email', %s)", key) == locked
assert scalar(admin, "SELECT public.auth_locked_until('login:email', %s)", other) is None
assert scalar(admin, "SELECT failures FROM public.auth_attempts WHERE bucket = 'login:email' AND key_hash = %s", key) == 0
admin.execute("DELETE FROM public.auth_attempts WHERE bucket = 'login:email' AND key_hash = %s", (key,))
assert scalar(admin, "SELECT public.auth_locked_until('login:email', %s)", key) is None

# L-2: a window that has expired starts counting again, and an expired lock stops counting as a lock.
stale = digest("window:" + str(uuid.uuid4()))
for _ in range(3):
    scalar(admin, call, "login:ip", stale, 5, 900, 900)
admin.execute("UPDATE public.auth_attempts SET window_started_at = now() - interval '20 minutes' WHERE bucket = 'login:ip' AND key_hash = %s", (stale,))
assert scalar(admin, call, "login:ip", stale, 5, 900, 900) is None
assert scalar(admin, "SELECT failures FROM public.auth_attempts WHERE bucket = 'login:ip' AND key_hash = %s", stale) == 1
admin.execute("UPDATE public.auth_attempts SET locked_until = now() - interval '1 minute' WHERE bucket = 'login:ip' AND key_hash = %s", (stale,))
assert scalar(admin, "SELECT public.auth_locked_until('login:ip', %s)", stale) is None

# L-3: shape checks and invalid limits.
admin.execute("BEGIN")
assert refused(admin, "SELECT public.register_auth_failure('login:email', 'not-a-hash', 5, 900, 900)", error=psycopg.errors.CheckViolation)
assert refused(admin, "SELECT public.register_auth_failure('Login Email', %s, 5, 900, 900)", digest("x"), error=psycopg.errors.CheckViolation)
assert refused(admin, "SELECT public.register_auth_failure('login:email', %s, 0, 900, 900)", digest("x"))
admin.execute("COMMIT")

# P-1: reset tokens are stored hashed, unique, expiring and tied to a company row.
token = digest("token:" + str(uuid.uuid4()))
admin.execute("BEGIN")
admin.execute("INSERT INTO public.password_reset_tokens (organization_id, user_id, token_hash, expires_at) VALUES (%s, %s, %s, now() + interval '24 hours')", (org, user, token))
assert refused(admin, "INSERT INTO public.password_reset_tokens (organization_id, user_id, token_hash, expires_at) VALUES (%s, %s, %s, now() + interval '24 hours')", org, user, token, error=psycopg.errors.UniqueViolation)
assert refused(admin, "INSERT INTO public.password_reset_tokens (organization_id, user_id, token_hash, expires_at) VALUES (%s, %s, 'plain-token', now() + interval '24 hours')", org, user, error=psycopg.errors.CheckViolation)
assert refused(admin, "INSERT INTO public.password_reset_tokens (organization_id, user_id, token_hash, expires_at) VALUES (%s, %s, %s, now() - interval '1 hour')", org, user, digest("past"), error=psycopg.errors.CheckViolation)
assert refused(admin, "INSERT INTO public.password_reset_tokens (organization_id, user_id, token_hash, expires_at) VALUES (gen_random_uuid(), %s, %s, now() + interval '1 hour')", user, digest("orphan"), error=psycopg.errors.ForeignKeyViolation)
admin.execute("COMMIT")

# A-4: the signed-in role gets a permission error on every new table and function.
with psycopg.connect(DSN, autocommit=True) as signed_in:
    signed_in.execute("SET ROLE authenticated")
    for statement in ("SELECT * FROM public.organizations", "SELECT * FROM public.auth_attempts", "SELECT * FROM public.password_reset_tokens",
                      "SELECT public.auth_locked_until('login:email', repeat('a', 64))"):
        try:
            signed_in.execute(statement)
        except psycopg.errors.InsufficientPrivilege:
            continue
        raise AssertionError(f"authenticated could run: {statement}")

# Clean up the synthetic rows.
admin.execute("DELETE FROM public.password_reset_tokens WHERE user_id = %s", (user,))
admin.execute("DELETE FROM public.auth_attempts WHERE key_hash IN (%s, %s, %s)", (key, other, stale))
print("organizations, attempt counters and reset tokens verified")
