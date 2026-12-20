#!/usr/bin/env python3
"""Real PostgreSQL integration tests for the persisted OFX reconciliation.

Replays every repository migration on an empty throwaway database (with the
Supabase platform shim next to this file) and exercises the RPCs as
service_role. Refuses anything but a specifically named local database.
Synthetic data only; no hosted project, network API or credentials.
"""
from __future__ import annotations

import hashlib
import json
import os
import threading
import time
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

DSN = os.environ.get("CRM_PIX_OFX_TEST_DSN", "")
INFO = conninfo_to_dict(DSN)
if (os.environ.get("CRM_PIX_OFX_ISOLATED") != "true"
        or INFO.get("host") not in ("127.0.0.1", "localhost")
        or INFO.get("dbname") != "crm_pix_ofx_test"
        or INFO.get("user") != "crm_ci"):
    raise SystemExit("REFUSING_NON_ISOLATED_CRM_DATABASE")

ROOT = Path(__file__).resolve().parents[2]
TABLES = ["pix_bank_accounts", "pix_bank_statement_imports", "pix_bank_statement_credits",
          "pix_bank_statement_sightings"]
RPCS = [
    "public.pix_ofx_credit_block_reason(uuid,uuid)",
    "public.pix_ofx_time_zone(uuid)",
    "public.pix_ofx_credit_review_reasons(uuid,uuid)",
    "public.import_pix_bank_statement(uuid,uuid,uuid,text,text,integer,date,date,integer,integer,integer,jsonb)",
    "public.list_pix_ofx_credits(uuid,date,date,integer)",
    "public.linked_pix_ofx_charges(uuid,uuid[])",
    "public.confirm_monthly_billing_pix_charge_from_ofx(uuid,uuid,uuid,uuid,text[])",
    "public.link_pix_ofx_credit_to_paid_charge(uuid,uuid,uuid,uuid,text[])",
    "public.confirm_monthly_billing_pix_charge(uuid,uuid,uuid)",
]
TRIGGER_FUNCTION = "public.guard_pix_bank_statement_credit_match()"
DAY = date(2027, 1, 5)


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def bootstrap() -> None:
    with psycopg.connect(DSN, autocommit=True) as db:
        db.execute(read("test/database/supabase_platform_shim.sql"))
        for migration in sorted((ROOT / "supabase/migrations").glob("*.sql")):
            db.execute(migration.read_text(encoding="utf-8"))
        db.execute(read("scripts/verify_platform_bootstrap.sql"))


def scalar(db, sql: str, *args):
    return db.execute(sql, args or None).fetchone()[0]


class Org:
    """One synthetic tenant: a finance user, a bank account and open charges."""

    def __init__(self, admin, label: str):
        self.admin = admin
        self.id = uuid.uuid4()
        self.user = self.profile(label, "finance", "active")
        self.account = self.add_account(f"Conta {label}")
        self.sequence = 0

    def profile(self, label: str, role: str, status: str) -> uuid.UUID:
        user = uuid.uuid4()
        self.admin.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s)", (user, f"{user}@example.test"))
        self.admin.execute(
            """INSERT INTO public.profiles (id, organization_id, role, status, full_name)
               VALUES (%s, %s, %s, %s, %s) ON CONFLICT (id) DO UPDATE
               SET organization_id = excluded.organization_id, role = excluded.role, status = excluded.status""",
            (user, self.id, role, status, f"QA {label}"))
        return user

    def add_account(self, label: str) -> uuid.UUID:
        return scalar(self.admin, """INSERT INTO public.pix_bank_accounts
            (organization_id, institution, account_label, created_by, updated_by)
            VALUES (%s, 'Banco QA', %s, %s, %s) RETURNING id""", self.id, label, self.user, self.user)

    def charge(self, cents: int = 20000, created: str = "2026-12-01T12:00:00Z") -> uuid.UUID:
        self.sequence += 1
        starts = datetime(2026, 12, 1, 12, tzinfo=timezone.utc) + timedelta(hours=self.sequence)
        patient, appointment = uuid.uuid4(), uuid.uuid4()
        # The tenant write trigger only accepts application roles or "postgres".
        self.admin.execute("SET ROLE service_role")
        self.admin.execute("""INSERT INTO public.leads (id, organization_id, contact_name, company, payment_method)
            VALUES (%s, %s, 'Paciente QA', '', 'mensal')""", (patient, self.id))
        self.admin.execute("""INSERT INTO public.appointments
            (id, organization_id, lead_id, provider, external_id, service_id, service_name, professional_id,
             professional_name, starts_at, ends_at, booked_by_type, status, attendance)
            VALUES (%s, %s, %s, 'crm', %s, 'svc', 'Consulta', %s, 'Profissional QA', %s, %s, 'user',
                    'confirmed', 'attended')""",
            (appointment, self.id, patient, str(appointment), f"pro{self.sequence}", starts, starts + timedelta(minutes=50)))
        charge = scalar(self.admin, """INSERT INTO public.monthly_billing_charges
            (organization_id, patient_id, starts_on, from_at, before_at, due_on, amount_cents,
             appointment_ids, pix_txid, pix_payload, created_by, created_at)
            VALUES (%s, %s, '2026-12-01', '2026-12-01T03:00:00Z', '2027-01-01T03:00:00Z', %s, %s, %s, %s, %s, %s, %s)
            RETURNING id""", self.id, patient, DAY, cents, [appointment],
            uuid.uuid4().hex[:25], "x" * 60, self.user, created)
        self.admin.execute("""INSERT INTO public.monthly_billing_charge_items
            (organization_id, charge_id, appointment_id, starts_at, service_id, service_name,
             professional_name, coverage_kind, amount_cents)
            VALUES (%s, %s, %s, %s, 'svc', 'Consulta', 'Profissional QA', 'particular', %s)""",
            (self.id, charge, appointment, starts, cents))
        self.admin.execute("RESET ROLE")
        return charge


def credit(fitid, cents: int = 20000, day: date = DAY, reference: str = "PIX RECEBIDO"):
    return {"amountCents": cents, "postedOn": day.isoformat(), "transactionType": "CREDIT",
            "reference": reference, "fitId": fitid}


def service():
    db = psycopg.connect(DSN, autocommit=True)
    db.execute("SET ROLE service_role")
    return db


def import_file(db, org: Org, credits, account=None, name=None, user=None, organization=None) -> dict:
    name = name or uuid.uuid4().hex
    digest = hashlib.sha256(name.encode()).hexdigest()
    return scalar(db, """SELECT public.import_pix_bank_statement(
        %s, %s, %s, 'extrato.ofx', %s, 100, %s, %s, 0, 0, 0, %s::jsonb)""",
        organization or org.id, account or org.account, user or org.user, digest, DAY, DAY, json.dumps(credits))


def credits_of(db, org: Org, day: date = DAY):
    """Rows of one day as (id, fitid, account, block_reason), oldest first."""
    return db.execute("""SELECT c.id, c.fitid, c.bank_account_id,
            public.pix_ofx_credit_block_reason(c.organization_id, c.id)
        FROM public.pix_bank_statement_credits c
        WHERE c.organization_id = %s AND c.posted_on = %s ORDER BY c.created_at, c.occurrence""",
        (org.id, day)).fetchall()


def confirm(db, org: Org, charge, credit_id, user=None, acknowledged=()):
    return scalar(db, "SELECT public.confirm_monthly_billing_pix_charge_from_ofx(%s, %s, %s, %s, %s::text[])",
                  org.id, charge, credit_id, user or org.user, list(acknowledged))


def link(db, org: Org, charge, credit_id, user=None, acknowledged=()):
    return scalar(db, "SELECT public.link_pix_ofx_credit_to_paid_charge(%s, %s, %s, %s, %s::text[])",
                  org.id, charge, credit_id, user or org.user, list(acknowledged))


def review(db, org: Org, credit_id):
    return scalar(db, "SELECT public.pix_ofx_credit_review_reasons(%s, %s)", org.id, credit_id)


def manual_confirm(admin, db, org: Org, charge, paid_on: date = DAY) -> None:
    """The confirmation a person makes without OFX, dated for the test."""
    assert scalar(db, "SELECT public.confirm_monthly_billing_pix_charge(%s, %s, %s)", org.id, charge, org.user)
    admin.execute("UPDATE public.monthly_billing_charges SET paid_at = %s WHERE id = %s",
                  (datetime(paid_on.year, paid_on.month, paid_on.day, 15, tzinfo=timezone.utc), charge))


def credit_id_of(db, org: Org, fitid, day: date = DAY):
    return next(row[0] for row in credits_of(db, org, day) if row[1] == fitid)


def remove_credit(admin, credit_id) -> None:
    """Only the test owner can do this; the application has no DELETE."""
    admin.execute("DELETE FROM public.pix_bank_statement_sightings WHERE credit_id = %s", (credit_id,))
    admin.execute("DELETE FROM public.pix_bank_statement_credits WHERE id = %s", (credit_id,))


def rejects(expected: str, action) -> None:
    try:
        action()
    except psycopg.Error as error:
        assert expected in str(error), f"expected {expected}, got {error}"
        return
    raise AssertionError(f"expected rejection {expected}")


def status(admin, charge) -> str:
    return scalar(admin, "SELECT status FROM public.monthly_billing_charges WHERE id = %s", charge)


def unpaid_appointments(admin, charge) -> int:
    return scalar(admin, """SELECT count(*) FROM public.appointments a JOIN public.monthly_billing_charge_items i
        ON i.appointment_id = a.id WHERE i.charge_id = %s AND a.payment_status IS DISTINCT FROM 'paid'""", charge)


def race(first_action, second_action):
    """Runs second while first holds its transaction open; returns second's error."""
    first, second = service(), service()
    outcome: list = []

    def run():
        try:
            outcome.append(second_action(second))
        except psycopg.Error as error:
            outcome.append(error)

    try:
        first.execute("BEGIN")
        first_action(first)
        thread = threading.Thread(target=run)
        thread.start()
        time.sleep(1.0)
        assert thread.is_alive(), "the concurrent request did not wait for the first one"
        first.execute("COMMIT")
        thread.join(timeout=20)
        assert not thread.is_alive(), "the concurrent request never finished"
        return outcome[0]
    finally:
        first.close()
        second.close()


def check_grants(admin) -> None:
    for table in TABLES:
        qualified = f"public.{table}"
        assert scalar(admin, "SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", qualified), table
        assert scalar(admin, "SELECT count(*) FROM pg_policies WHERE tablename = %s", table) == 0, table
        for role in ("anon", "authenticated"):
            for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
                assert not scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, qualified, privilege), \
                    (role, table, privilege)
            for privilege in ("SELECT", "INSERT", "UPDATE"):
                assert not scalar(admin, "SELECT has_any_column_privilege(%s, %s, %s)", role, qualified, privilege)
        for privilege in ("DELETE", "TRUNCATE", "REFERENCES", "TRIGGER", "UPDATE"):
            assert not scalar(admin, "SELECT has_table_privilege('service_role', %s, %s)", qualified, privilege), \
                (table, privilege)
    updatable = {
        "pix_bank_accounts": {"is_active", "updated_by", "updated_at"},
        "pix_bank_statement_imports": set(),
        "pix_bank_statement_credits": {"same_day_amount_count", "matched_charge_id", "match_kind", "confirmed_by",
                                       "confirmed_at", "acknowledged_reasons"},
        "pix_bank_statement_sightings": set(),
    }
    for table, expected in updatable.items():
        columns = {row[0] for row in admin.execute("""SELECT attname FROM pg_attribute
            WHERE attrelid = %s::regclass AND attnum > 0 AND NOT attisdropped
                AND has_column_privilege('service_role', attrelid, attnum, 'UPDATE')""", (f"public.{table}",))}
        assert columns == expected, (table, columns)
    for function in RPCS + [TRIGGER_FUNCTION]:
        for role in ("anon", "authenticated"):
            assert not scalar(admin, "SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, function), (role, function)
        assert not scalar(admin, """SELECT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            WHERE p.oid = %s::regprocedure AND a.grantee = 0)""", function), ("PUBLIC", function)
        assert scalar(admin, """SELECT NOT prosecdef AND coalesce(proconfig, '{}') @> ARRAY['search_path=""']
            FROM pg_proc WHERE oid = %s::regprocedure""", function), function
    for function in RPCS:
        assert scalar(admin, "SELECT has_function_privilege('service_role', %s, 'EXECUTE')", function), function
    assert scalar(admin, "SELECT count(*) FROM information_schema.columns WHERE table_name LIKE 'pix_bank%%' "
                         "AND column_name ~ 'storage|path|url|content|payload'") == 0


def check_import(admin, db) -> None:
    org = Org(admin, "import")
    credits = [credit("f1"), credit("f2", 30000)]
    first = import_file(db, org, credits, name="same-file")
    assert (first["duplicate"], first["creditCount"], first["newCreditCount"]) == (False, 2, 2), first
    again = import_file(db, org, credits, name="same-file")
    assert (again["duplicate"], again["importId"], again["newCreditCount"]) == (True, first["importId"], 0), again
    assert len(credits_of(db, org)) == 2

    # Atomic: one invalid credit leaves neither an import row nor credits.
    before = scalar(admin, "SELECT count(*) FROM public.pix_bank_statement_imports WHERE organization_id = %s", org.id)
    rejects("check constraint", lambda: import_file(db, org, [credit("ok", 1000), credit("bad", 0)]))
    assert scalar(admin, "SELECT count(*) FROM public.pix_bank_statement_imports WHERE organization_id = %s", org.id) == before
    assert len(credits_of(db, org)) == 2

    other = org.add_account("Segunda conta")
    rejects("PIX_OFX_FILE_IN_OTHER_ACCOUNT", lambda: import_file(db, org, credits, account=other, name="same-file"))


def check_overlap_and_identity(admin, db) -> None:
    org = Org(admin, "overlap")
    first_charge, second_charge = org.charge(), org.charge()
    import_file(db, org, [credit("f1", reference="PIX JOAO")])
    result = import_file(db, org, [credit("f1", reference="TRANSF PIX - NOME ALTERADO"), credit("f2", 30000)])
    assert result["newCreditCount"] == 1, result
    f1 = credits_of(db, org)[0][0]
    assert confirm(db, org, first_charge, f1) is True
    assert status(admin, first_charge) == "paid" and unpaid_appointments(admin, first_charge) == 0
    assert scalar(admin, """SELECT matched_charge_id = %s AND confirmed_by = %s AND confirmed_at IS NOT NULL
        FROM public.pix_bank_statement_credits WHERE id = %s""", first_charge, org.user, f1)
    rejects("PIX_OFX_CREDIT_BLOCKED:matched", lambda: confirm(db, org, second_charge, f1))
    assert status(admin, second_charge) == "open" and unpaid_appointments(admin, second_charge) == 1

    # A regenerated FITID cannot turn the same bank credit into a second payment.
    import_file(db, org, [credit("regenerated")])
    regenerated = next(row for row in credits_of(db, org) if row[1] == "regenerated")
    assert regenerated[3] == "day_amount_limit", regenerated
    rejects("PIX_OFX_CREDIT_BLOCKED:day_amount_limit", lambda: confirm(db, org, second_charge, regenerated[0]))
    assert status(admin, second_charge) == "open"

    # Once one file shows both, they are two real credits.
    import_file(db, org, [credit("f1"), credit("regenerated")])
    assert confirm(db, org, second_charge, regenerated[0]) is True


def check_missing_fitid(admin, db) -> None:
    org = Org(admin, "nofitid")
    pair = [credit(None, reference="PIX A"), credit(None, reference="PIX B")]
    assert import_file(db, org, pair)["newCreditCount"] == 2
    changed = [credit(None, reference="OUTRO TEXTO A"), credit(None, reference="OUTRO TEXTO B")]
    assert import_file(db, org, changed)["newCreditCount"] == 0
    assert import_file(db, org, changed + [credit(None, reference="PIX C")])["newCreditCount"] == 1
    rows = credits_of(db, org)
    assert len(rows) == 3
    charges = [org.charge() for _ in range(4)]
    for row, charge in zip(rows, charges):
        assert confirm(db, org, charge, row[0]) is True
    # The same day exported with a FITID this time: nothing left to pay with.
    import_file(db, org, [credit("late")])
    late = next(row for row in credits_of(db, org) if row[1] == "late")
    rejects("PIX_OFX_CREDIT_BLOCKED:day_amount_limit", lambda: confirm(db, org, charges[3], late[0]))


def check_fitid_reuse(admin, db) -> None:
    org = Org(admin, "reuse")
    import_file(db, org, [credit("9")])
    assert confirm(db, org, org.charge(), credits_of(db, org)[0][0]) is True
    for shifted, cents, expected in [(1, 20000, "same_fitid"), (7, 20000, "same_fitid"),
                                     (8, 20000, None), (1, 25000, None)]:
        day = DAY + timedelta(days=shifted)
        import_file(db, org, [credit("9", cents, day)])
        row = next(row for row in credits_of(db, org, day) if row[1] == "9")
        assert row[3] == expected, (shifted, cents, row[3])
        remove_credit(admin, row[0])


def check_second_account(admin, db) -> None:
    org = Org(admin, "accounts")
    wrong = org.add_account("Cadastrada por engano")
    import_file(db, org, [credit("f1"), credit(None, 30000, reference="PIX MARIA 123")])
    import_file(db, org, [credit("f1"), credit(None, 30000, reference="PIX MARIA 123"),
                          credit("other-bank", 40000)], account=wrong)
    original = {row[1]: row[0] for row in credits_of(db, org) if row[2] == org.account}
    copies = {row[1]: row[0] for row in credits_of(db, org) if row[2] == wrong}
    assert confirm(db, org, org.charge(), original["f1"]) is True
    assert confirm(db, org, org.charge(30000), original[None]) is True
    rejects("PIX_OFX_CREDIT_BLOCKED:other_account", lambda: confirm(db, org, org.charge(), copies["f1"]))
    rejects("PIX_OFX_CREDIT_BLOCKED:other_account", lambda: confirm(db, org, org.charge(30000), copies[None]))
    assert confirm(db, org, org.charge(40000), copies["other-bank"]) is True


def check_rejections_and_isolation(admin, db) -> None:
    org, other = Org(admin, "a"), Org(admin, "b")
    import_file(db, org, [credit("f1"), credit("f2", 30000)])
    ids = {row[1]: row[0] for row in credits_of(db, org)}
    charge, foreign = org.charge(), other.charge()

    rejects("PIX_OFX_AMOUNT_MISMATCH", lambda: confirm(db, org, charge, ids["f2"]))
    rejects("PIX_OFX_CREDIT_NOT_FOUND", lambda: confirm(db, other, foreign, ids["f1"]))
    rejects("MONTHLY_BILLING_PIX_NOT_OPEN", lambda: confirm(db, org, foreign, ids["f1"]))
    rejects("PIX_OFX_ACTOR_NOT_AVAILABLE", lambda: confirm(db, org, charge, ids["f1"], user=other.user))
    inactive = org.profile("inativo", "finance", "inactive")
    rejects("PIX_OFX_ACTOR_NOT_AVAILABLE", lambda: confirm(db, org, charge, ids["f1"], user=inactive))
    rejects("PIX_OFX_ACTOR_NOT_AVAILABLE", lambda: import_file(db, org, [credit("x")], user=other.user))
    rejects("PIX_OFX_ACCOUNT_NOT_AVAILABLE", lambda: import_file(db, org, [credit("x")], account=other.account))

    admin.execute("UPDATE public.pix_bank_accounts SET is_active = false WHERE id = %s", (org.account,))
    rejects("PIX_OFX_CREDIT_BLOCKED:account_inactive", lambda: confirm(db, org, charge, ids["f1"]))
    rejects("PIX_OFX_ACCOUNT_NOT_AVAILABLE", lambda: import_file(db, org, [credit("x")]))
    admin.execute("UPDATE public.pix_bank_accounts SET is_active = true WHERE id = %s", (org.account,))
    assert status(admin, charge) == "open" and status(admin, foreign) == "open"
    assert scalar(admin, """SELECT count(*) FROM public.pix_bank_statement_credits
        WHERE organization_id = %s AND matched_charge_id IS NOT NULL""", org.id) == 0

    listed = db.execute("SELECT credit_id, block_reason, has_fitid FROM public.list_pix_ofx_credits(%s, %s, %s, 100)",
                        (org.id, DAY, DAY)).fetchall()
    assert {row[0] for row in listed} == set(ids.values()) and all(row[1] is None and row[2] for row in listed)
    assert db.execute("SELECT count(*) FROM public.list_pix_ofx_credits(%s, %s, %s, 100)",
                      (other.id, DAY, DAY)).fetchone()[0] == 0

    # Composite keys refuse cross-organization rows even for the table owner.
    cross = """UPDATE public.pix_bank_statement_credits SET matched_charge_id = %s,
        match_kind = 'manual_link', confirmed_by = %s, confirmed_at = now() WHERE id = %s"""
    rejects("PIX_OFX_CHARGE_NOT_PAID", lambda: admin.execute(cross, (foreign, org.user, ids["f1"])))
    guard = "ALTER TABLE public.pix_bank_statement_credits %s TRIGGER pix_bank_statement_credit_match_guard"
    admin.execute(guard % "DISABLE")
    rejects("foreign key", lambda: admin.execute(cross, (foreign, org.user, ids["f1"])))
    admin.execute(guard % "ENABLE")
    rejects("foreign key", lambda: admin.execute("""INSERT INTO public.pix_bank_statement_imports
        (organization_id, bank_account_id, original_filename, sha256, file_size, transaction_count,
         credit_count, ignored_count, invalid_count, imported_by)
        VALUES (%s, %s, 'x.ofx', %s, 1, 1, 1, 0, 0, %s)""", (org.id, other.account, "a" * 64, org.user)))

    # A recorded link cannot be undone or removed by the application role.
    assert confirm(db, org, charge, ids["f1"]) is True
    rejects("PIX_OFX_MATCH_IMMUTABLE", lambda: db.execute("""UPDATE public.pix_bank_statement_credits
        SET matched_charge_id = NULL, confirmed_by = NULL, confirmed_at = NULL WHERE id = %s""", (ids["f1"],)))
    rejects("permission denied", lambda: db.execute(
        "DELETE FROM public.pix_bank_statement_credits WHERE id = %s", (ids["f1"],)))
    rejects("permission denied", lambda: db.execute(
        "UPDATE public.pix_bank_statement_credits SET amount_cents = 1 WHERE id = %s", (ids["f1"],)))
    anonymous = psycopg.connect(DSN, autocommit=True)
    for role in ("anon", "authenticated"):
        anonymous.execute(f"SET ROLE {role}")
        rejects("permission denied", lambda: anonymous.execute("SELECT * FROM public.pix_bank_statement_credits"))
        rejects("permission denied", lambda: confirm(anonymous, org, charge, ids["f2"]))
    anonymous.close()


def check_charge_dates(admin, db) -> None:
    """A credit dated before the charge existed did not pay it (Sao Paulo days)."""
    org = Org(admin, "dates")
    import_file(db, org, [credit("f1")])
    credit_id = credit_id_of(db, org, "f1")
    # 2027-01-06T02:00Z is still 2027-01-05 in Sao Paulo; 03:30Z is the 6th.
    later = org.charge(created="2027-01-06T03:30:00Z")
    rejects("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: confirm(db, org, later, credit_id))
    assert status(admin, later) == "open" and unpaid_appointments(admin, later) == 1
    same_day = org.charge(created="2027-01-06T02:00:00Z")
    assert confirm(db, org, same_day, credit_id) is True


def check_early_payment(admin, db) -> None:
    """Money up to 7 days before the charge: flagged and linkable, never settling."""
    org = Org(admin, "early")
    older = org.charge()
    import_file(db, org, [credit("k")])
    k = credit_id_of(db, org, "k")
    assert review(db, org, k) == []

    # 2027-01-12 in Sao Paulo is exactly 7 days after the credit.
    newer = org.charge(created="2027-01-13T02:00:00Z")
    rejects("PIX_OFX_CREDIT_BEFORE_CHARGE",
            lambda: confirm(db, org, newer, k, acknowledged=["possible_manual_payment"]))
    manual_confirm(admin, db, org, newer, DAY + timedelta(days=8))
    assert review(db, org, k) == ["possible_manual_payment"]
    rejects("PIX_OFX_REVIEW_REQUIRED", lambda: confirm(db, org, older, k))
    assert status(admin, older) == "open" and unpaid_appointments(admin, older) == 1
    assert link(db, org, newer, k) is True
    rejects("PIX_OFX_CREDIT_BLOCKED:matched", lambda: confirm(db, org, older, k))

    # One day more and it is neither flagged nor linkable.
    too_late = org.charge(30000, created="2027-01-13T03:30:00Z")
    manual_confirm(admin, db, org, too_late, DAY + timedelta(days=8))
    import_file(db, org, [credit("far", 30000)])
    far = credit_id_of(db, org, "far")
    assert review(db, org, far) == []
    rejects("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: link(db, org, too_late, far))

    # A person may still state that the money is for the older charge.
    open_one = org.charge(40000)
    by_hand = org.charge(40000, created="2027-01-07T12:00:00Z")
    manual_confirm(admin, db, org, by_hand, DAY + timedelta(days=2))
    import_file(db, org, [credit("other", 40000)])
    other = credit_id_of(db, org, "other")
    assert confirm(db, org, open_one, other, acknowledged=["possible_manual_payment"]) is True


def set_time_zone(admin, org: Org, zone: str) -> None:
    admin.execute("SET ROLE service_role")
    admin.execute("""INSERT INTO public.app_settings (organization_id, key, value)
        VALUES (%s, 'scheduling', %s::jsonb)
        ON CONFLICT (organization_id, key) DO UPDATE SET value = excluded.value""",
        (org.id, json.dumps({"timeZone": zone})))
    admin.execute("RESET ROLE")


def check_time_zone(admin, db) -> None:
    """Calendar days follow the organization's zone; Sao Paulo when absent or invalid."""
    default, manaus, broken = Org(admin, "tz-default"), Org(admin, "tz-manaus"), Org(admin, "tz-broken")
    set_time_zone(admin, manaus, "America/Manaus")
    set_time_zone(admin, broken, "Mars/Olympus")
    zones = [scalar(db, "SELECT public.pix_ofx_time_zone(%s)", org.id) for org in (default, manaus, broken)]
    assert zones == ["America/Sao_Paulo", "America/Manaus", "America/Sao_Paulo"], zones

    # 03:30Z is 00:30 of the 6th in Sao Paulo but 23:30 of the 5th in Manaus (UTC-4).
    for org, accepted in ((default, False), (broken, False), (manaus, True)):
        import_file(db, org, [credit("t")])
        charge = org.charge(created="2027-01-06T03:30:00Z")
        k = credit_id_of(db, org, "t")
        if accepted:
            assert confirm(db, org, charge, k) is True
        else:
            rejects("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: confirm(db, org, charge, k))
    late = manaus.charge(30000, created="2027-01-06T04:30:00Z")
    import_file(db, manaus, [credit("t2", 30000)])
    rejects("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: confirm(db, manaus, late, credit_id_of(db, manaus, "t2")))

    # The 7-day window of the warning and of the link moves with the zone too.
    for org, flagged in ((default, False), (manaus, True)):
        import_file(db, org, [credit("w", 50000)])
        paid = org.charge(50000, created="2027-01-13T03:30:00Z")
        manual_confirm(admin, db, org, paid, DAY + timedelta(days=8))
        w = credit_id_of(db, org, "w")
        assert review(db, org, w) == (["possible_manual_payment"] if flagged else [])
        if flagged:
            assert link(db, org, paid, w) is True
        else:
            rejects("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: link(db, org, paid, w))


def check_link_window(admin, db) -> None:
    """Linking follows the warning: from 7 days before the charge to 3 days after its manual payment."""
    org = Org(admin, "window")
    paid = org.charge()
    manual_confirm(admin, db, org, paid, DAY)  # confirmed at noon of DAY in Sao Paulo
    import_file(db, org, [credit("in", day=DAY + timedelta(days=3)), credit("out", day=DAY + timedelta(days=4))])
    inside = credit_id_of(db, org, "in", DAY + timedelta(days=3))
    outside = credit_id_of(db, org, "out", DAY + timedelta(days=4))
    assert review(db, org, inside) == ["possible_manual_payment"]
    assert review(db, org, outside) == []
    rejects("PIX_OFX_CREDIT_AFTER_PAYMENT", lambda: link(db, org, paid, outside))
    assert link(db, org, paid, inside) is True
    # An older manual confirmation cannot swallow a much later credit meant for another charge.
    old = org.charge(70000)
    manual_confirm(admin, db, org, old, DAY - timedelta(days=60))
    import_file(db, org, [credit("later", 70000)])
    rejects("PIX_OFX_CREDIT_AFTER_PAYMENT", lambda: link(db, org, old, credit_id_of(db, org, "later")))


def check_reused_fitid_link(admin, db) -> None:
    """A reused FITID never settles a charge, but a person may link it to a manual payment."""
    org = Org(admin, "reused")
    import_file(db, org, [credit("x")])
    assert confirm(db, org, org.charge(), credit_id_of(db, org, "x")) is True
    later = DAY + timedelta(days=2)
    import_file(db, org, [credit("x", day=later)])
    k = credit_id_of(db, org, "x", later)
    assert scalar(db, "SELECT public.pix_ofx_credit_block_reason(%s, %s)", org.id, k) == "same_fitid"
    open_charge, by_hand = org.charge(), org.charge()
    manual_confirm(admin, db, org, by_hand, later)

    rejects("PIX_OFX_CREDIT_BLOCKED:same_fitid",
            lambda: confirm(db, org, open_charge, k, acknowledged=["same_fitid", "possible_manual_payment"]))
    assert status(admin, open_charge) == "open" and unpaid_appointments(admin, open_charge) == 1
    rejects("PIX_OFX_REVIEW_REQUIRED", lambda: link(db, org, by_hand, k))
    assert credits_of(db, org, later)[0][3] == "same_fitid"
    # Other blocks stay hard for linking as well.
    rejects("PIX_OFX_CREDIT_BLOCKED:matched", lambda: link(db, org, by_hand, credit_id_of(db, org, "x")))
    assert link(db, org, by_hand, k, acknowledged=["same_fitid"]) is True
    assert scalar(admin, "SELECT acknowledged_reasons FROM public.pix_bank_statement_credits WHERE id = %s", k) \
        == ["same_fitid"]


def check_manual_confirmation_lock(admin, db) -> None:
    """A hand confirmation waits for, and is seen by, a concurrent OFX confirmation."""
    org = Org(admin, "manual-lock")
    today = (datetime.now(timezone.utc) - timedelta(hours=3)).date()
    by_hand, still_open = org.charge(), org.charge()
    import_file(db, org, [credit("m", day=today)])
    k = credit_id_of(db, org, "m", today)
    assert review(db, org, k) == []
    error = race(lambda c: scalar(c, "SELECT public.confirm_monthly_billing_pix_charge(%s, %s, %s)",
                                  org.id, by_hand, org.user),
                 lambda c: confirm(c, org, still_open, k))
    assert "PIX_OFX_REVIEW_REQUIRED" in str(error), error
    assert status(admin, by_hand) == "paid" and status(admin, still_open) == "open"


def check_review_index(admin, db) -> None:
    """The warning looks paid charges up through the partial index (a tiny table prefers a scan)."""
    org = Org(admin, "index")
    org.charge()
    admin.execute("SET enable_seqscan = off")
    try:
        plan = "\n".join(row[0] for row in admin.execute("""EXPLAIN SELECT 1 FROM public.monthly_billing_charges m
            WHERE m.organization_id = %s AND m.status = 'paid' AND m.amount_cents = 20000""", (org.id,)))
    finally:
        admin.execute("RESET enable_seqscan")
    assert "monthly_billing_charges_paid_amount" in plan, plan


def check_replaced_charge(admin, db) -> None:
    """A statement credit paid on a replaced code settles that code's sessions."""
    org = Org(admin, "replaced")
    old = org.charge()
    admin.execute("SELECT public.replace_billing_charge(%s, %s, 'new_charge', %s)", (org.id, old, org.user))
    assert status(admin, old) == "replaced" and unpaid_appointments(admin, old) == 1
    import_file(db, org, [credit("replaced")])
    assert confirm(db, org, old, credit_id_of(db, org, "replaced")) is True
    assert status(admin, old) == "paid" and unpaid_appointments(admin, old) == 0


def check_manual_link(admin, db) -> None:
    org, other = Org(admin, "link"), Org(admin, "link-other")
    paid, open_charge, foreign = org.charge(), org.charge(), other.charge()
    manual_confirm(admin, db, org, paid)
    manual_confirm(admin, db, other, foreign)
    before = admin.execute("SELECT status, paid_by, paid_at FROM public.monthly_billing_charges WHERE id = %s",
                           (paid,)).fetchone()
    import_file(db, org, [credit("k"), credit("small", 100)])
    k, small = credit_id_of(db, org, "k"), credit_id_of(db, org, "small")

    # Flagged, so it cannot settle another charge by accident.
    assert review(db, org, k) == ["possible_manual_payment"]
    assert review(db, org, small) == []
    rejects("PIX_OFX_REVIEW_REQUIRED", lambda: confirm(db, org, open_charge, k))
    assert status(admin, open_charge) == "open" and unpaid_appointments(admin, open_charge) == 1

    rejects("PIX_OFX_CHARGE_NOT_PAID", lambda: link(db, org, open_charge, k))
    rejects("PIX_OFX_CHARGE_NOT_PAID", lambda: link(db, org, foreign, k))
    rejects("PIX_OFX_CREDIT_NOT_FOUND", lambda: link(db, other, foreign, k))
    rejects("PIX_OFX_AMOUNT_MISMATCH", lambda: link(db, org, paid, small))
    rejects("PIX_OFX_ACTOR_NOT_AVAILABLE", lambda: link(db, org, paid, k, user=other.user))

    assert link(db, org, paid, k) is True
    assert admin.execute("SELECT status, paid_by, paid_at FROM public.monthly_billing_charges WHERE id = %s",
                         (paid,)).fetchone() == before
    assert admin.execute("""SELECT match_kind, matched_charge_id, confirmed_by
        FROM public.pix_bank_statement_credits WHERE id = %s""", (k,)).fetchone() == ("manual_link", paid, org.user)
    assert scalar(db, "SELECT public.linked_pix_ofx_charges(%s, %s::uuid[])", org.id, [paid, open_charge]) == [paid]
    assert scalar(db, "SELECT public.linked_pix_ofx_charges(%s, %s::uuid[])", other.id, [paid]) == []

    # Consumed: it cannot pay or explain anything else, and the charge has its credit.
    rejects("PIX_OFX_CREDIT_BLOCKED:matched", lambda: confirm(db, org, open_charge, k))
    rejects("PIX_OFX_CREDIT_BLOCKED:matched", lambda: link(db, org, paid, k))
    import_file(db, org, [credit("k"), credit("second")])
    second = credit_id_of(db, org, "second")
    assert review(db, org, second) == []
    rejects("PIX_OFX_CHARGE_ALREADY_LINKED", lambda: link(db, org, paid, second))
    assert confirm(db, org, open_charge, second) is True
    assert admin.execute("SELECT match_kind FROM public.pix_bank_statement_credits WHERE id = %s",
                         (second,)).fetchone()[0] == "ofx_confirmation"

    # The warning is never a dead end: a person may state it is other money.
    day = DAY + timedelta(days=20)
    manual = org.charge(70000)
    manual_confirm(admin, db, org, manual, day)
    import_file(db, org, [credit("m", 70000, day)])
    m = credit_id_of(db, org, "m", day)
    target = org.charge(70000)
    assert review(db, org, m) == ["possible_manual_payment"]
    assert confirm(db, org, target, m, acknowledged=["possible_manual_payment"]) is True
    assert scalar(admin, "SELECT acknowledged_reasons FROM public.pix_bank_statement_credits WHERE id = %s", m) \
        == ["possible_manual_payment"]

    # A credit posted long after the manual confirmation is not that money.
    late = org.charge(80000)
    manual_confirm(admin, db, org, late)
    for offset, expected in [(3, ["possible_manual_payment"]), (4, [])]:
        posted = DAY + timedelta(days=offset)
        import_file(db, org, [credit(f"after{offset}", 80000, posted)])
        assert review(db, org, credit_id_of(db, org, f"after{offset}", posted)) == expected, offset


def check_shifted_date(admin, db) -> None:
    """The bank moves the date and renames the FITID of one credit."""
    org = Org(admin, "shifted")
    friday, monday = DAY + timedelta(days=3), DAY + timedelta(days=6)
    import_file(db, org, [credit("d-fri", day=friday)])
    assert confirm(db, org, org.charge(), credit_id_of(db, org, "d-fri", friday)) is True
    import_file(db, org, [credit("d-mon", day=monday)])
    moved = credit_id_of(db, org, "d-mon", monday)
    charge = org.charge()
    assert review(db, org, moved) == ["possible_shifted_duplicate"]
    rejects("PIX_OFX_REVIEW_REQUIRED", lambda: confirm(db, org, charge, moved))
    rejects("PIX_OFX_REVIEW_REQUIRED", lambda: confirm(db, org, charge, moved, acknowledged=["possible_manual_payment"]))
    assert status(admin, charge) == "open"
    # One file that shows both proves they are two credits.
    import_file(db, org, [credit("d-fri", day=friday), credit("d-mon", day=monday)])
    assert review(db, org, moved) == []
    assert confirm(db, org, charge, moved) is True

    for offset, cents, fitid, expected in [(4, 20000, "far", []), (1, 25000, "other-amount", []),
                                           (2, 20000, None, ["possible_shifted_duplicate"])]:
        day = monday + timedelta(days=offset)
        import_file(db, org, [credit(fitid, cents, day)])
        assert review(db, org, credit_id_of(db, org, fitid, day)) == expected, (offset, cents, fitid)
    # Dismissing the warning is the way out for a genuine second payment.
    day = monday + timedelta(days=2)
    assert confirm(db, org, org.charge(), credit_id_of(db, org, None, day),
                   acknowledged=["possible_shifted_duplicate"]) is True


def check_mixed_fitid(admin, db) -> None:
    """Same day and amount, one entry with FITID and one without, in one file."""
    org = Org(admin, "mixed")
    assert import_file(db, org, [credit("m1"), credit(None)])["newCreditCount"] == 2
    assert import_file(db, org, [credit("m1"), credit(None)], name="again")["newCreditCount"] == 0
    first, second = [row[0] for row in credits_of(db, org)]
    assert confirm(db, org, org.charge(), first) is True
    assert confirm(db, org, org.charge(), second) is True


def check_guard(admin, db) -> None:
    """Direct writes by the application role cannot bypass the procedures."""
    org = Org(admin, "guard")
    import_file(db, org, [credit("g"), credit("h")])
    g = credit_id_of(db, org, "g")
    charge = org.charge()
    write = """UPDATE public.pix_bank_statement_credits SET matched_charge_id = %s,
        match_kind = 'ofx_confirmation', confirmed_by = %s, confirmed_at = now() WHERE id = %s"""
    rejects("PIX_OFX_CHARGE_NOT_PAID", lambda: db.execute(write, (charge, org.user, g)))
    rejects("PIX_OFX_LIMIT_CANNOT_DECREASE", lambda: db.execute(
        "UPDATE public.pix_bank_statement_credits SET same_day_amount_count = 1 WHERE id = %s", (g,)))
    rejects("PIX_OFX_CHARGE_NOT_PAID", lambda: db.execute("""INSERT INTO public.pix_bank_statement_credits
        (organization_id, bank_account_id, statement_import_id, amount_cents, posted_on, transaction_type,
         matched_charge_id, match_kind, confirmed_by, confirmed_at)
        SELECT organization_id, bank_account_id, statement_import_id, 1, posted_on, 'CREDIT',
            %s, 'manual_link', %s, now() FROM public.pix_bank_statement_credits WHERE id = %s""",
        (charge, org.user, g)))
    assert status(admin, charge) == "open"


def check_manual_confirmation(admin, db) -> None:
    org = Org(admin, "manual")
    charge = org.charge()
    assert scalar(db, "SELECT public.confirm_monthly_billing_pix_charge(%s, %s, %s)", org.id, charge, org.user)
    import_file(db, org, [credit("f1")])
    row = credits_of(db, org)[0]
    admin.execute("UPDATE public.monthly_billing_charges SET paid_at = %s WHERE id = %s",
                  (datetime(2027, 1, 5, 15, tzinfo=timezone.utc), charge))
    assert review(db, org, row[0]) == ["possible_manual_payment"]
    rejects("MONTHLY_BILLING_PIX_NOT_OPEN",
            lambda: confirm(db, org, charge, row[0], acknowledged=["possible_manual_payment"]))
    # Not locked for good, and consumed once linked to the charge it paid.
    assert credits_of(db, org)[0][3] is None
    assert link(db, org, charge, row[0]) is True
    assert credits_of(db, org)[0][3] == "matched"


def check_concurrency(admin, db) -> None:
    org = Org(admin, "race")

    # One credit, two charges.
    import_file(db, org, [credit("f1")])
    credit_id = credits_of(db, org)[0][0]
    one, two = org.charge(), org.charge()
    error = race(lambda c: confirm(c, org, one, credit_id), lambda c: confirm(c, org, two, credit_id))
    assert "PIX_OFX_CREDIT_BLOCKED:matched" in str(error), error
    assert status(admin, one) == "paid" and status(admin, two) == "open"

    # Two rows of what may be one bank credit (regenerated FITID), two charges.
    day = DAY + timedelta(days=30)
    import_file(db, org, [credit("a", day=day)])
    import_file(db, org, [credit("b", day=day)])
    a, b = [row[0] for row in credits_of(db, org, day)]
    three, four = org.charge(), org.charge()
    error = race(lambda c: confirm(c, org, three, a), lambda c: confirm(c, org, four, b))
    assert "PIX_OFX_CREDIT_BLOCKED:day_amount_limit" in str(error), error
    assert status(admin, four) == "open" and unpaid_appointments(admin, four) == 1

    # Two real credits, one charge.
    day = DAY + timedelta(days=60)
    import_file(db, org, [credit("c", day=day), credit("d", day=day)])
    c_id, d_id = [row[0] for row in credits_of(db, org, day)]
    five = org.charge()
    error = race(lambda c: confirm(c, org, five, c_id), lambda c: confirm(c, org, five, d_id))
    assert "MONTHLY_BILLING_PIX_NOT_OPEN" in str(error), error

    # Manual confirmation racing the OFX one.
    six = org.charge()
    error = race(
        lambda c: c.execute("SELECT public.confirm_monthly_billing_pix_charge(%s, %s, %s)", (org.id, six, org.user)),
        lambda c: confirm(c, org, six, d_id))
    assert "MONTHLY_BILLING_PIX_NOT_OPEN" in str(error), error
    assert next(row for row in credits_of(db, org, day) if row[0] == d_id)[3] is None

    # The same credit linked to a paid charge and used on an open one at once.
    day = DAY + timedelta(days=75)
    paid, still_open = org.charge(60000), org.charge(60000)
    manual_confirm(admin, db, org, paid, day)
    import_file(db, org, [credit("h", 60000, day)])
    h = credit_id_of(db, org, "h", day)
    error = race(lambda c: link(c, org, paid, h),
                 lambda c: confirm(c, org, still_open, h, acknowledged=["possible_manual_payment"]))
    assert "PIX_OFX_CREDIT_BLOCKED:matched" in str(error), error
    assert status(admin, still_open) == "open"

    # Overlapping files imported at the same time store the shared credit once.
    day = DAY + timedelta(days=90)
    result = race(lambda c: import_file(c, org, [credit("e", day=day)]),
                  lambda c: import_file(c, org, [credit("e", day=day), credit("f", 30000, day)]))
    assert isinstance(result, dict) and result["newCreditCount"] == 1, result
    assert sorted(row[1] for row in credits_of(db, org, day)) == ["e", "f"]

    # The same file imported twice at the same time.
    result = race(lambda c: import_file(c, org, [credit("g", 50000, day)], name="twice"),
                  lambda c: import_file(c, org, [credit("g", 50000, day)], name="twice"))
    assert isinstance(result, dict) and result["duplicate"] is True, result


def main() -> None:
    bootstrap()
    with psycopg.connect(DSN, autocommit=True) as admin, service() as db:
        check_grants(admin)
        print("PASS check_grants")
        for check in (check_charge_dates, check_early_payment, check_time_zone, check_link_window,
                      check_reused_fitid_link, check_manual_confirmation_lock, check_review_index, check_manual_link, check_replaced_charge, check_shifted_date, check_mixed_fitid, check_guard,
                      check_import, check_overlap_and_identity, check_missing_fitid, check_fitid_reuse,
                      check_second_account, check_rejections_and_isolation, check_manual_confirmation,
                      check_concurrency):
            check(admin, db)
            print(f"PASS {check.__name__}")
    print("CRM_PIX_OFX_POSTGRES=PASS")


if __name__ == "__main__":
    main()
