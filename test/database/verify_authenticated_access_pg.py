#!/usr/bin/env python3
"""Real PostgreSQL checks: the signed-in database role reaches no table.

Runs against a throwaway local database that already replayed every migration.
Synthetic data only; refuses anything but a specifically named local database.
"""
from __future__ import annotations

import os
import uuid

import psycopg
from psycopg.conninfo import conninfo_to_dict

DSN = os.environ.get("CRM_PARTIAL_PIX_TEST_DSN", "")
INFO = conninfo_to_dict(DSN)
if (os.environ.get("CRM_PARTIAL_PIX_ISOLATED") != "true" or INFO.get("host") not in ("127.0.0.1", "localhost")
        or INFO.get("dbname") not in ("crm_partial_pix_test", "crm_pix_ofx_test")):
    raise SystemExit("REFUSING_NON_ISOLATED_CRM_DATABASE")

TABLE_PRIVILEGES = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER")


def scalar(db, sql, *args):
    return db.execute(sql, args or None).fetchone()[0]


admin = psycopg.connect(DSN, autocommit=True)

# G-2: no table, column or sequence privilege on any public table, for either API role.
tables = [row[0] for row in admin.execute(
    "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
    "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm') ORDER BY 1")]
assert len(tables) > 100, f"expected the full replay, found {len(tables)} relations"
for table in tables:
    for role in ("anon", "authenticated"):
        for privilege in TABLE_PRIVILEGES:
            assert not scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, f"public.{table}", privilege), \
                (role, table, privilege)
        for privilege in ("SELECT", "INSERT", "UPDATE", "REFERENCES"):
            assert not scalar(admin, "SELECT has_any_column_privilege(%s, %s, %s)", role, f"public.{table}", privilege), \
                (role, table, "column " + privilege)
for sequence in [row[0] for row in admin.execute(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE n.nspname = 'public' AND c.relkind = 'S'")]:
    for role in ("anon", "authenticated"):
        for privilege in ("USAGE", "SELECT", "UPDATE"):
            assert not scalar(admin, "SELECT has_sequence_privilege(%s, %s, %s)", role, f"public.{sequence}", privilege), \
                (role, sequence, privilege)

# The second wall stays up: every table keeps row level security.
assert scalar(admin, "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                     "WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity") == 0

# G-1: the role gets a permission error, not an empty list, on the table that holds the patients.
user = uuid.uuid4()
with psycopg.connect(DSN, autocommit=True) as signed_in:
    signed_in.execute("SET ROLE authenticated")
    signed_in.execute("SELECT set_config('request.jwt.claim.sub', %s, false)", (str(user),))
    for statement in ("SELECT id FROM public.leads", "INSERT INTO public.leads (id) VALUES (gen_random_uuid())",
                      "DELETE FROM public.leads", "SELECT id FROM public.profiles"):
        try:
            signed_in.execute(statement)
        except psycopg.errors.InsufficientPrivilege:
            continue
        raise AssertionError(f"authenticated could run: {statement}")

# G-3: a table created afterwards starts closed to both API roles, and the server role still reaches it.
probe = f"zz_probe_{uuid.uuid4().hex[:8]}"
admin.execute("BEGIN")
try:
    admin.execute(f"CREATE TABLE public.{probe} (id uuid primary key)")
    for role in ("anon", "authenticated"):
        for privilege in TABLE_PRIVILEGES:
            assert not scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, f"public.{probe}", privilege), \
                (role, privilege)
    assert scalar(admin, "SELECT has_table_privilege('service_role', %s, 'SELECT')", f"public.{probe}"), \
        "the service role must keep its default access to new tables"
finally:
    admin.execute("ROLLBACK")

# G-4: the server role still reads and writes the old CRM tables.
service = psycopg.connect(DSN, autocommit=True)
service.execute("SET ROLE service_role")
org = uuid.uuid4()
lead = scalar(service, "INSERT INTO public.leads (organization_id, contact_name, company) VALUES (%s, 'Paciente QA', '') RETURNING id", org)
assert scalar(service, "SELECT count(*) FROM public.leads WHERE id = %s", lead) == 1
service.execute("DELETE FROM public.leads WHERE id = %s", (lead,))

print("AUTHENTICATED_ACCESS_DATABASE_CHECKS_OK")
