#!/usr/bin/env python3
"""Real PostgreSQL checks for the receipt conference and the health plan batches.

Runs against a throwaway local database that already replayed every migration.
Synthetic data only; refuses anything but a specifically named local database.
"""
from __future__ import annotations

import hashlib
import json
import os
import uuid
from datetime import date, datetime, timedelta, timezone

import psycopg
from psycopg.conninfo import conninfo_to_dict

DSN = os.environ.get("CRM_PARTIAL_PIX_TEST_DSN", "")
INFO = conninfo_to_dict(DSN)
if (os.environ.get("CRM_PARTIAL_PIX_ISOLATED") != "true" or INFO.get("host") not in ("127.0.0.1", "localhost")
        or INFO.get("dbname") not in ("crm_partial_pix_test", "crm_pix_ofx_test")):
    raise SystemExit("REFUSING_NON_ISOLATED_CRM_DATABASE")


def scalar(db, sql, *args):
    return db.execute(sql, args or None).fetchone()[0]


def raises(code, fn):
    try:
        fn()
    except psycopg.Error as error:
        assert code in str(error), f"expected {code}, got {error}"
        return
    raise AssertionError(f"expected {code}")


admin = psycopg.connect(DSN, autocommit=True)
service = psycopg.connect(DSN, autocommit=True)
service.execute("SET ROLE service_role")
org = uuid.uuid4()
finance, manager = uuid.uuid4(), uuid.uuid4()
for person, role in ((finance, "finance"), (manager, "manager")):
    admin.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s)", (person, f"{person}@example.test"))
    admin.execute("""INSERT INTO public.profiles (id, organization_id, role, status, full_name) VALUES (%s, %s, %s, 'active', 'QA')
        ON CONFLICT (id) DO UPDATE SET organization_id = excluded.organization_id, role = excluded.role, status = 'active'""",
                  (person, org, role))
service.execute("""INSERT INTO public.app_settings (organization_id, key, value) VALUES (%s, 'payment_policy', %s::jsonb)""",
              (org, json.dumps({"monthlyBilling": {"startsOn": "2026-01-01"}})))
account = scalar(service, """INSERT INTO public.pix_bank_accounts (organization_id, institution, account_label, created_by, updated_by)
    VALUES (%s, 'Banco QA', 'Conta', %s, %s) RETURNING id""", org, finance, finance)
TODAY = scalar(admin, "SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date")
sequence = 0


def patient():
    lead = uuid.uuid4()
    service.execute("INSERT INTO public.leads (id, organization_id, contact_name, company) VALUES (%s, %s, 'Paciente QA', '')", (lead, org))
    return lead


def appointment(lead, attendance="attended", starts=None, payment=None, coverage="particular", cents=15000, plan_cents=None):
    global sequence
    sequence += 1
    starts = starts or datetime.now(timezone.utc) - timedelta(days=10) + timedelta(hours=sequence)
    appt = uuid.uuid4()
    admin.execute("""INSERT INTO public.appointments (id, organization_id, lead_id, provider, external_id, service_id, service_name,
        professional_id, professional_name, starts_at, ends_at, booked_by_type, status, attendance, payment_status, payment_due_at)
        VALUES (%s, %s, %s, 'crm', %s, 'svc', 'Consulta', %s, 'Prof', %s, %s, 'user', 'confirmed', %s, %s, %s)""",
                  (appt, org, lead, str(appt), f"p{sequence}", starts, starts + timedelta(minutes=50), attendance, payment,
                   starts - timedelta(hours=2) if payment == "pending" else None))
    plan = coverage == "plan"
    admin.execute("""INSERT INTO public.appointment_price_snapshots (organization_id, appointment_id, lead_id, service_id, service_name,
        coverage_kind, plan_id, plan_name, amount_cents, clinic_session_price_cents, recorded_by)
        VALUES (%s, %s, %s, 'svc', 'Consulta', %s, %s, %s, %s, %s, %s)""",
                  (org, appt, lead, coverage, "pl1" if plan else None, "Plano A" if plan else None,
                   0 if plan else cents, plan_cents, finance))
    return appt, starts


def charge(cents=20000, created=None, lead=None):
    """A charge written directly, so its creation day is chosen."""
    lead = lead or patient()
    appt, starts = appointment(lead, cents=cents)
    created = created or datetime.now(timezone.utc)
    cid = scalar(service, """INSERT INTO public.monthly_billing_charges (organization_id, patient_id, starts_on, from_at, before_at, due_on,
        amount_cents, appointment_ids, pix_txid, pix_payload, created_by, created_at)
        VALUES (%s, %s, '2026-01-01', '2026-01-01T03:00:00Z', '2030-01-01T03:00:00Z', %s, %s, %s, %s, %s, %s, %s)
        RETURNING id""", org, lead, TODAY, cents, [appt], uuid.uuid4().hex[:25], "x" * 60, finance, created)
    service.execute("""INSERT INTO public.monthly_billing_charge_items (organization_id, charge_id, appointment_id, starts_at, service_id,
        service_name, professional_name, coverage_kind, amount_cents) VALUES (%s, %s, %s, %s, 'svc', 'Consulta', 'Prof', 'particular', %s)""",
                    (org, cid, appt, starts, cents))
    return cid, appt


def credit(cents, posted=None):
    posted = posted or TODAY
    name = uuid.uuid4().hex
    fitid = uuid.uuid4().hex[:20]
    rows = [{"amountCents": cents, "postedOn": posted.isoformat(), "transactionType": "CREDIT", "reference": "PIX", "fitId": fitid}]
    scalar(service, "SELECT public.import_pix_bank_statement(%s, %s, %s, 'extrato.ofx', %s, 100, %s, %s, 0, 0, 0, %s::jsonb)",
           org, account, finance, hashlib.sha256(name.encode()).hexdigest(), posted, posted, json.dumps(rows))
    return scalar(admin, "SELECT id FROM public.pix_bank_statement_credits WHERE organization_id=%s AND fitid=%s", org, fitid)


def confirm(cid, cred, acknowledged=()):
    return scalar(service, "SELECT public.confirm_monthly_billing_pix_charge_from_ofx(%s,%s,%s,%s,%s::text[])",
                  org, cid, cred, finance, list(acknowledged))


def unlink(cred, reason="Credito de outro paciente", who=finance):
    return scalar(service, "SELECT public.unlink_pix_ofx_credit(%s,%s,%s,%s)", org, cred, who, reason)


def state(cid, appt):
    return (scalar(admin, "SELECT status FROM public.monthly_billing_charges WHERE id=%s", cid),
            scalar(admin, "SELECT payment_status FROM public.appointments WHERE id=%s", appt))


# 1. Nothing settles by hand any more.
lead = patient()
by_hand, _ = appointment(lead, payment="pending")
raises("permission denied", lambda: service.execute("SELECT public.mark_appointment_paid(%s,%s,%s,%s)", (org, by_hand, finance, 15000)))
raises("permission denied", lambda: service.execute("SELECT public.confirm_monthly_billing_paid(%s,%s,%s,%s,%s,%s)",
                                                    (org, lead, [by_hand], [by_hand], 15000, finance)))

# 2. A first visit paid in advance can be charged without a payment plan, and only it.
newcomer = patient()
admin.execute("INSERT INTO public.payment_policy_activation (organization_id, activated_by) VALUES (%s, %s)", (org, finance))
first, _ = appointment(newcomer, attendance=None, starts=datetime.now(timezone.utc) + timedelta(days=3), payment="pending")
items = service.execute("SELECT appointment_id, advance, selectable, automatic_key, plan_name FROM public.plan_charge_items(%s,%s,clock_timestamp())",
                        (org, newcomer)).fetchall()
assert items == [(first, True, True, None, "Primeira consulta")], items
row = service.execute("SELECT charge_id FROM public.create_monthly_billing_pix_charge(%s,%s,%s,%s,%s,'{}',%s,%s,%s)",
                      (org, newcomer, [first], [first], 15000, uuid.uuid4().hex[:25], "y" * 60, finance)).fetchone()
held_charge = row[0]
assert scalar(admin, "SELECT count(*) FROM public.plan_charge_items(%s,%s,clock_timestamp())", org, newcomer) == 0
assert confirm(held_charge, credit(15000)) is True
assert state(held_charge, first) == ("paid", "paid")
raises("PAYMENT_POLICY_REQUIRED", lambda: charge(20000))
admin.execute("DELETE FROM public.payment_policy_activation WHERE organization_id=%s", (org,))

# 3. A Pix made before the charge needs a person's word, up to 30 days.
# 15:00 UTC on the clinic's current day, so the charge day never drifts from TODAY.
noon = datetime(TODAY.year, TODAY.month, TODAY.day, 15, tzinfo=timezone.utc)
early, early_appt = charge(21000, noon)
before = credit(21000, TODAY - timedelta(days=5))
raises("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: confirm(early, before))
assert confirm(early, before, ["before_charge"]) is True
assert scalar(admin, "SELECT 'before_charge' = ANY(acknowledged_reasons) FROM public.pix_bank_statement_credits WHERE id=%s", before) is True
edge, _ = charge(21500, noon)
assert confirm(edge, credit(21500, TODAY - timedelta(days=30)), ["before_charge"]) is True
old, _ = charge(22000, noon)
too_old = credit(22000, TODAY - timedelta(days=31))
raises("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: confirm(old, too_old, ["before_charge"]))

# 4. A match made by mistake is undone, with a record, and the credit can be used again.
wrong, wrong_appt = charge(23000, noon)
mistaken = credit(23000)
assert confirm(wrong, mistaken) is True
raises("PIX_OFX_MATCH_IMMUTABLE", lambda: service.execute(
    "UPDATE public.pix_bank_statement_credits SET matched_charge_id=NULL, match_kind=NULL, confirmed_by=NULL, confirmed_at=NULL WHERE id=%s", (mistaken,)))
raises("BILLING_ACTOR_NOT_ALLOWED", lambda: unlink(mistaken, who=manager))
raises("PIX_OFX_UNLINK_INVALID", lambda: unlink(mistaken, "  "))
assert unlink(mistaken) is True
assert state(wrong, wrong_appt) == ("open", None)
assert scalar(admin, "SELECT count(*) FROM public.monthly_billing_active_appointments WHERE charge_id=%s", wrong) == 1
assert scalar(admin, "SELECT count(*) FROM public.pix_ofx_unlinks WHERE credit_id=%s AND kind='settlement'", mistaken) == 1
raises("PIX_OFX_UNLINK_NOT_LINKED", lambda: unlink(mistaken))
assert confirm(wrong, mistaken) is True
assert state(wrong, wrong_appt) == ("paid", "paid")
# A consultation whose attendance was undone after payment is under review: nothing is reversed.
admin.execute("UPDATE public.appointments SET attendance=NULL WHERE id=%s", (wrong_appt,))
raises("PIX_OFX_UNLINK_NOT_ALLOWED", lambda: unlink(mistaken))
# An advance payment waits again, with a new day so it is not released at once.
late = patient()
held, _ = appointment(late, attendance=None, starts=datetime.now(timezone.utc) + timedelta(hours=1), payment="pending", cents=15100)
held_row = service.execute("SELECT charge_id FROM public.create_monthly_billing_pix_charge(%s,%s,%s,%s,%s,'{}',%s,%s,%s)",
                           (org, late, [held], [held], 15100, uuid.uuid4().hex[:25], "z" * 60, finance)).fetchone()
advance_credit = credit(15100)
assert confirm(held_row[0], advance_credit) is True
assert unlink(advance_credit) is True
assert state(held_row[0], held) == ("open", "pending")
assert scalar(admin, "SELECT payment_due_at > clock_timestamp() + interval '23 hours' FROM public.appointments WHERE id=%s", held) is True
# Partials: removed while the charge is open; after settlement the last credit goes first.
split, split_appt = charge(30000, noon)
part, rest = credit(10000), credit(20000)
assert scalar(service, "SELECT public.record_partial_pix_from_ofx(%s,%s,%s,%s)", org, split, part, finance) is True
assert unlink(part) is True
assert scalar(admin, "SELECT count(*) FROM public.monthly_billing_charge_partials WHERE charge_id=%s", split) == 0
assert scalar(service, "SELECT public.record_partial_pix_from_ofx(%s,%s,%s,%s)", org, split, part, finance) is True
assert confirm(split, rest) is True
raises("PIX_OFX_UNLINK_FINAL_FIRST", lambda: unlink(part))
assert unlink(rest) is True
assert state(split, split_appt) == ("open", None)
assert unlink(part) is True

# 5. A proof is kept for a patient with no charge; it always belongs to someone.
prover = patient()


def proof(charge_id, lead_id):
    service.execute("""INSERT INTO public.monthly_pix_receipts (organization_id, charge_id, patient_id, conversation_id,
        message_external_id, media_id, channel, mime_type) VALUES (%s,%s,%s,%s,%s,'m','whatsapp','image/png')""",
                    (org, charge_id, lead_id, uuid.uuid4(), uuid.uuid4().hex))


proof(None, prover)
raises("monthly_pix_receipts_target_check", lambda: proof(None, None))

# 6. Health plan batches.
insured = patient()
one, one_start = appointment(insured, coverage="plan", plan_cents=9000)
two, _ = appointment(insured, coverage="plan", plan_cents=9000)
private, _ = appointment(insured)
SENT = TODAY - timedelta(days=2)


def send(ids, plan="pl1", who=finance):
    return scalar(service, "SELECT public.create_health_plan_batch(%s,%s,%s,'Plano A',%s,'PROT-1',%s)", org, who, plan, SENT, ids)


def settle(appt, status="paid", cents=9000, reason=None, on=TODAY):
    service.execute("SELECT public.record_plan_settlement(%s,%s,%s,%s,%s,%s,%s)", (org, appt, finance, status, cents, reason, on))


raises("PLAN_SETTLEMENT_NOT_IN_BATCH", lambda: settle(one))
raises("PLAN_BATCH_SESSION_NOT_ELIGIBLE", lambda: send([private]))
raises("PLAN_BATCH_SESSION_NOT_ELIGIBLE", lambda: send([one], plan="pl2"))
raises("PAYMENT_POLICY_FORBIDDEN", lambda: send([one], who=manager))
assert scalar(admin, "SELECT count(*) FROM public.health_plan_batches WHERE organization_id=%s", org) == 0
batch = send([one, two])
raises("PLAN_BATCH_SESSION_ALREADY_SENT", lambda: send([two]))
assert scalar(admin, "SELECT sum(expected_cents) FROM public.health_plan_batch_items WHERE batch_id=%s", batch) == 18000
raises("PLAN_SETTLEMENT_BEFORE_SENT", lambda: settle(one, on=SENT - timedelta(days=1)))
settle(one)
settle(two, "denied", None, "Guia vencida")
raises("PLAN_BATCH_HAS_SETTLEMENTS", lambda: scalar(service, "SELECT public.delete_health_plan_batch(%s,%s,%s)", org, finance, batch))
ledger = service.execute("""SELECT kind, method, amount_cents, reference FROM public.list_payment_ledger(
    %s, clock_timestamp() - interval '30 days', clock_timestamp() + interval '2 days', %s, 100) WHERE method='health_plan'""",
                         (org, insured)).fetchall()
assert ledger == [("payment", "health_plan", 9000, "Plano A · malote 1 · PROT-1")], ledger
service.execute("SELECT public.clear_plan_settlement(%s,%s,%s)", (org, one, finance))
service.execute("SELECT public.clear_plan_settlement(%s,%s,%s)", (org, two, finance))
assert scalar(service, "SELECT public.delete_health_plan_batch(%s,%s,%s)", org, finance, batch) is True
assert scalar(admin, "SELECT count(*) FROM public.health_plan_batch_items WHERE organization_id=%s", org) == 0

# 7. A due-date reminder is claimed once per charge and step.
reminded, _ = charge(cents=12000)
owner = scalar(admin, "SELECT patient_id FROM public.monthly_billing_charges WHERE id=%s", reminded)


def remind(charge_id=reminded, organization=org, status="sending"):
    service.execute("""INSERT INTO public.billing_charge_reminders (organization_id, charge_id, kind, sequence, patient_id, status)
        VALUES (%s, %s, 'after', 1, %s, %s)""", (organization, charge_id, owner, status))


remind()
raises("billing_charge_reminders_pkey", remind)
raises("violates foreign key constraint", lambda: remind(organization=uuid.uuid4()))
raises("billing_charge_reminders_status_check", lambda: remind(charge_id=uuid.uuid4(), status="queued"))
service.execute("UPDATE public.billing_charge_reminders SET status='sent' WHERE charge_id=%s", (reminded,))
raises("permission denied", lambda: service.execute("UPDATE public.billing_charge_reminders SET patient_id=%s", (uuid.uuid4(),)))
raises("permission denied", lambda: service.execute("DELETE FROM public.billing_charge_reminders"))

# 8. New objects stay server-only.
for table in ("pix_ofx_unlinks", "health_plan_batches", "health_plan_batch_items", "billing_charge_reminders"):
    assert scalar(admin, "SELECT relrowsecurity FROM pg_class WHERE oid=%s::regclass", f"public.{table}") is True, table
    for role in ("anon", "authenticated"):
        assert scalar(admin, "SELECT has_table_privilege(%s, %s, 'SELECT')", role, f"public.{table}") is False, (table, role)
for function in ("public.unlink_pix_ofx_credit(uuid,uuid,uuid,text)",
                 "public.create_health_plan_batch(uuid,uuid,text,text,date,text,uuid[])",
                 "public.delete_health_plan_batch(uuid,uuid,uuid)"):
    for role in ("anon", "authenticated"):
        assert scalar(admin, "SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, function) is False, (function, role)

print("RECEIPT_CONFERENCE_DB_OK")
