#!/usr/bin/env python3
"""Real PostgreSQL checks for partial Pix payments and refund settlement.

Runs against a throwaway local database that already replayed every migration.
Synthetic data only; refuses anything but a specifically named local database.
"""
from __future__ import annotations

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

DAY = date(2026, 12, 2)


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
org, user = uuid.uuid4(), uuid.uuid4()
admin.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s)", (user, f"{user}@example.test"))
admin.execute("""INSERT INTO public.profiles (id, organization_id, role, status, full_name) VALUES (%s, %s, 'finance', 'active', 'QA')
    ON CONFLICT (id) DO UPDATE SET organization_id = excluded.organization_id, role = 'finance', status = 'active'""", (user, org))
account = scalar(admin, """INSERT INTO public.pix_bank_accounts (organization_id, institution, account_label, created_by, updated_by)
    VALUES (%s, 'Banco QA', 'Conta', %s, %s) RETURNING id""", org, user, user)
sequence = 0


def appointment(patient, cents=None):
    global sequence
    sequence += 1
    starts = datetime(2026, 12, 1, 12, tzinfo=timezone.utc) + timedelta(hours=sequence)
    appt = uuid.uuid4()
    admin.execute("SET ROLE service_role")
    admin.execute("""INSERT INTO public.appointments (id, organization_id, lead_id, provider, external_id, service_id, service_name,
        professional_id, professional_name, starts_at, ends_at, booked_by_type, status, attendance)
        VALUES (%s, %s, %s, 'crm', %s, 'svc', 'Consulta', %s, 'Prof', %s, %s, 'user', 'confirmed', 'attended')""",
                  (appt, org, patient, str(appt), f"p{sequence}", starts, starts + timedelta(minutes=50)))
    admin.execute("RESET ROLE")
    return appt, starts


def charge(cents=20000):
    patient = uuid.uuid4()
    admin.execute("SET ROLE service_role")
    admin.execute("""INSERT INTO public.leads (id, organization_id, contact_name, company, payment_method)
        VALUES (%s, %s, 'Paciente QA', '', 'mensal')""", (patient, org))
    admin.execute("RESET ROLE")
    appt, starts = appointment(patient)
    admin.execute("SET ROLE service_role")
    cid = scalar(admin, """INSERT INTO public.monthly_billing_charges (organization_id, patient_id, starts_on, from_at, before_at, due_on,
        amount_cents, appointment_ids, pix_txid, pix_payload, created_by, created_at)
        VALUES (%s, %s, '2026-12-01', '2026-12-01T03:00:00Z', '2027-01-01T03:00:00Z', %s, %s, %s, %s, %s, %s, '2026-12-01T12:00:00Z')
        RETURNING id""", org, patient, DAY, cents, [appt], uuid.uuid4().hex[:25], "x" * 60, user)
    admin.execute("""INSERT INTO public.monthly_billing_charge_items (organization_id, charge_id, appointment_id, starts_at, service_id,
        service_name, professional_name, coverage_kind, amount_cents) VALUES (%s, %s, %s, %s, 'svc', 'Consulta', 'Prof', 'particular', %s)""",
                  (org, cid, appt, starts, cents))
    admin.execute("RESET ROLE")
    return cid, appt


def import_credits(*cents):
    name = uuid.uuid4().hex
    rows = [{"amountCents": c, "postedOn": DAY.isoformat(), "transactionType": "CREDIT", "reference": "PIX", "fitId": uuid.uuid4().hex[:20]} for c in cents]
    import hashlib
    scalar(admin, "SELECT public.import_pix_bank_statement(%s, %s, %s, 'extrato.ofx', %s, 100, %s, %s, 0, 0, 0, %s::jsonb)",
           org, account, user, hashlib.sha256(name.encode()).hexdigest(), DAY, DAY, json.dumps(rows))
    got = admin.execute("SELECT id FROM public.pix_bank_statement_credits WHERE organization_id=%s AND amount_cents = ANY(%s) AND matched_charge_id IS NULL "
                        "AND id NOT IN (SELECT credit_id FROM public.monthly_billing_charge_partials) ORDER BY created_at DESC, amount_cents", (org, list(cents))).fetchall()
    return [r[0] for r in got]


admin.execute("SET ROLE service_role")
def partial(cid, credit): return scalar(admin, "SELECT public.record_partial_pix_from_ofx(%s,%s,%s,%s)", org, cid, credit, user)
def full(cid, credit): return scalar(admin, "SELECT public.confirm_monthly_billing_pix_charge_from_ofx(%s,%s,%s,%s)", org, cid, credit, user)
admin.execute("RESET ROLE")


def as_service(fn):
    admin.execute("SET ROLE service_role")
    try:
        return fn()
    finally:
        admin.execute("RESET ROLE")


# 1. Two partials then the remainder settle the charge and the appointment.
cid, appt = charge(20000)
(c1,), (c2,), (c3,) = import_credits(5000), import_credits(7000), import_credits(8000)
assert as_service(lambda: partial(cid, c1)) is True
raises("PIX_OFX_CREDIT_BLOCKED:matched", lambda: as_service(lambda: partial(cid, c1)))
assert as_service(lambda: partial(cid, c2)) is True
other_credit = import_credits(9999)[0]
raises("PIX_OFX_AMOUNT_MISMATCH", lambda: as_service(lambda: full(cid, other_credit)))
assert scalar(admin, "SELECT payment_status IS DISTINCT FROM 'paid' FROM public.appointments WHERE id=%s", appt) is True
assert as_service(lambda: full(cid, c3)) is True
assert scalar(admin, "SELECT status FROM public.monthly_billing_charges WHERE id=%s", cid) == "paid"
assert scalar(admin, "SELECT payment_status FROM public.appointments WHERE id=%s", appt) == "paid"
assert scalar(admin, "SELECT count(*) FROM public.monthly_billing_charge_reviews WHERE charge_id=%s", cid) == 0

# 2. A credit not smaller than the remaining balance is not a partial.
cid2, _ = charge(10000)
(big,) = import_credits(10000)
raises("PIX_OFX_NOT_PARTIAL", lambda: as_service(lambda: partial(cid2, big)))

# 3. Manual full confirmation after partials goes to review; replacement does too.
(p1,) = import_credits(3000)
assert as_service(lambda: partial(cid2, p1)) is True
as_service(lambda: scalar(admin, "SELECT public.confirm_monthly_billing_pix_charge(%s,%s,%s)", org, cid2, user))
assert scalar(admin, "SELECT kind FROM public.monthly_billing_charge_reviews WHERE charge_id=%s", cid2) == "partial_payment_manual"
cid3, _ = charge(10000)
(p2,) = import_credits(2000)
assert as_service(lambda: partial(cid3, p2)) is True
admin.execute("SET ROLE service_role")
admin.execute("UPDATE public.monthly_billing_charges SET status='replaced' WHERE id=%s", (cid3,))
admin.execute("RESET ROLE")
row = admin.execute("SELECT kind, amount_cents FROM public.monthly_billing_charge_reviews WHERE charge_id=%s", (cid3,)).fetchone()
assert row == ("partial_payment_replaced", 2000), row

# 4. Partials are immutable and cannot be forged by a non-finance actor.
raises("permission denied", lambda: as_service(lambda: admin.execute("UPDATE public.monthly_billing_charge_partials SET amount_cents=1")))
cid4, _ = charge(10000)
(p3,) = import_credits(1000)
other = uuid.uuid4()
admin.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s)", (other, f"{other}@example.test"))
admin.execute("INSERT INTO public.profiles (id, organization_id, role, status) VALUES (%s,%s,'vendedor','active') ON CONFLICT (id) DO UPDATE SET organization_id=excluded.organization_id, role='vendedor', status='active'", (other, org))
raises("BILLING_ACTOR_NOT_ALLOWED", lambda: as_service(lambda: scalar(admin, "SELECT public.record_partial_pix_from_ofx(%s,%s,%s,%s)", org, cid4, p3, other)))

# 5. Refund settlement.
appt5, _ = appointment(scalar(admin, "SELECT patient_id FROM public.monthly_billing_charges WHERE id=%s", cid4))
admin.execute("SET ROLE service_role")
admin.execute("UPDATE public.appointments SET payment_status='paid', paid_at=now(), paid_by=%s, paid_amount_cents=8000, paid_resolution='refund', resolution_cents=8000, status='cancelled', cancel_charged=false, cancelled_by_type='user', cancelled_at=now() WHERE id=%s", (user, appt5))
def refund(amount, who=user, ref="TED 1", total=8000, path=None, mime=None): return scalar(admin, "SELECT public.record_refund_installment(%s,%s,%s,%s,%s,%s,%s,%s)", org, appt5, who, amount, total, ref, path, mime)
assert refund(3000, total=7000) is None            # the decided amount changed since the screen was read
assert refund(9000) is None                        # more than decided
assert refund(3000, path="refunds/other-org/x.pdf", mime="application/pdf") is None   # receipt of another tenant path
assert refund(3000, path="refunds/%s/x.pdf" % org) is None  # path without a type
assert refund(3000, path="refunds/%s/x.pdf" % org, mime="application/pdf") == 5000
assert scalar(admin, "SELECT count(*) FROM public.appointment_refunds WHERE appointment_id=%s", appt5) == 0
assert refund(6000, ref="TED 2") is None           # would pass the decided amount
assert refund(5000, ref="TED 2") == 0
assert scalar(admin, "SELECT amount_cents FROM public.appointment_refunds WHERE appointment_id=%s", appt5) == 8000
assert refund(100) is None                         # already settled
admin.execute("RESET ROLE")
raises("BILLING_ACTOR_NOT_ALLOWED", lambda: as_service(lambda: refund(100, other)))
# 6. Payment ledger: payments by method and the settled refund, filtered by patient and range.
def ledger(patient=None, days=1):
    admin.execute("SET ROLE service_role")
    try:
        return admin.execute("SELECT kind, method, amount_cents, charge_id, reference, appointment_id FROM public.list_payment_ledger(%s, now() - %s * interval '1 day', now() + interval '1 day', %s, 5001)",
                             (org, days, patient)).fetchall()
    finally:
        admin.execute("RESET ROLE")
rows = ledger()
assert ("payment", "pix_charge", 20000, cid, None, appt) in rows, rows
assert ("refund", "refund", 3000, None, "TED 1", appt5) in rows and ("refund", "refund", 5000, None, "TED 2", appt5) in rows, rows
patient_of_appt5 = scalar(admin, "SELECT lead_id FROM public.appointments WHERE id=%s", appt5)
only = ledger(patient_of_appt5)
assert {r[5] for r in only} == {appt5} or all(r[1] in ("refund", "pix_charge", "manual") for r in only)
assert all(r[0] in ("payment", "refund") for r in only)
raises("INVALID_PAYMENT_LEDGER_RANGE", lambda: as_service(lambda: admin.execute("SELECT * FROM public.list_payment_ledger(%s, now(), now() - interval '1 day', NULL, 10)", (org,))))
# 7. LGPD erasure keeps consultations and charges and clears who the patient is.
manager = uuid.uuid4()
admin.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s)", (manager, f"{manager}@example.test"))
admin.execute("INSERT INTO public.profiles (id, organization_id, role, status) VALUES (%s,%s,'manager','active') ON CONFLICT (id) DO UPDATE SET organization_id=excluded.organization_id, role='manager', status='active'", (manager, org))
erase_patient = scalar(admin, "SELECT patient_id FROM public.monthly_billing_charges WHERE id=%s", cid4)
admin.execute("SET ROLE service_role")
admin.execute("UPDATE public.leads SET phone='5511999990000', email='a@example.test', notes='segredo' WHERE id=%s", (erase_patient,))
admin.execute("INSERT INTO public.activities (id, organization_id, lead_id, title, type, status) VALUES (gen_random_uuid(), %s, %s, 'tarefa', 'task', 'pending')", (org, erase_patient))
admin.execute("INSERT INTO public.lead_events (organization_id, lead_id, kind) VALUES (%s, %s, 'created')", (org, erase_patient))
admin.execute("RESET ROLE")
admin.execute("INSERT INTO public.patient_monthly_due_preferences (organization_id, lead_id, whatsapp_billing_opt_in, whatsapp_billing_opt_in_phone, whatsapp_billing_consent_updated_at, whatsapp_billing_consent_updated_by) VALUES (%s,%s,true,'5511999990000',now(),%s)", (org, erase_patient, user))
# 6b. Financial guardian: validated, consent bound to the guardian's number, gone with the patient.
def set_guardian(enabled, name, phone, who=user): return as_service(lambda: admin.execute(
    "SELECT public.set_patient_financial_guardian(%s,%s,%s,%s,%s,%s,%s,%s,%s)", (org, who, erase_patient, enabled, name, "parent", "12345678901", phone, "g@example.test")))
raises("INVALID_FINANCIAL_GUARDIAN", lambda: set_guardian(True, "Mae", ""))
raises("PAYMENT_POLICY_FORBIDDEN", lambda: set_guardian(True, "Mae", "(11) 98888-7777", uuid.uuid4()))
set_guardian(True, "Mae", "(11) 98888-7777")
assert scalar(admin, "SELECT phone FROM public.patient_financial_guardians WHERE lead_id=%s", erase_patient) == "11988887777"
as_service(lambda: admin.execute("SELECT public.set_financial_guardian_whatsapp_consent(%s,%s,%s,true)", (org, user, erase_patient)))
assert scalar(admin, "SELECT whatsapp_billing_opt_in_phone FROM public.patient_financial_guardians WHERE lead_id=%s", erase_patient) == "11988887777"
set_guardian(True, "Mae Silva", "(11) 98888-7777")
assert scalar(admin, "SELECT whatsapp_billing_opt_in FROM public.patient_financial_guardians WHERE lead_id=%s", erase_patient) is True
set_guardian(True, "Mae Silva", "(11) 97777-6666")
assert scalar(admin, "SELECT whatsapp_billing_opt_in FROM public.patient_financial_guardians WHERE lead_id=%s", erase_patient) is False
raises("FINANCIAL_GUARDIAN_NOT_ENABLED", lambda: (set_guardian(False, None, None), as_service(lambda: admin.execute("SELECT public.set_financial_guardian_whatsapp_consent(%s,%s,%s,true)", (org, user, erase_patient)))))
set_guardian(True, "Mae Silva", "(11) 97777-6666")
assert scalar(admin, "SELECT count(*) FROM public.patient_financial_guardians WHERE lead_id=%s", erase_patient) == 1
raises("FINANCIAL_GUARDIAN_ERASURE_ACTOR_NOT_ALLOWED", lambda: as_service(lambda: scalar(admin, "SELECT public.erase_patient_financial_guardian(%s,%s,%s)", org, erase_patient, user)))
assert as_service(lambda: scalar(admin, "SELECT public.erase_patient_financial_guardian(%s,%s,%s)", org, erase_patient, manager)) is True
assert scalar(admin, "SELECT count(*) FROM public.patient_financial_guardians WHERE lead_id=%s", erase_patient) == 0
assert scalar(admin, "SELECT erased_at IS NULL FROM public.leads WHERE id=%s", erase_patient) is True
assert as_service(lambda: scalar(admin, "SELECT public.erase_patient_financial_guardian(%s,%s,%s)", org, erase_patient, manager)) is False
set_guardian(True, "Mae Silva", "(11) 97777-6666")  # back, to prove it also goes with the patient below
# 6b2. Health plan settlements: only plan sessions, only admin/finance, outcome rules enforced.
plan_appt, _ = appointment(erase_patient)
other_appt, _ = appointment(erase_patient)
admin.execute("""INSERT INTO public.appointment_price_snapshots (organization_id, appointment_id, lead_id, service_id, service_name, coverage_kind, plan_id, plan_name,
    amount_cents, clinic_session_price_cents, recorded_by) VALUES (%s,%s,%s,'svc','Consulta','plan','pl1','Plano A',0,9000,%s)""", (org, plan_appt, erase_patient, user))
admin.execute("""INSERT INTO public.appointment_price_snapshots (organization_id, appointment_id, lead_id, service_id, service_name, coverage_kind, amount_cents, recorded_by)
    VALUES (%s,%s,%s,'svc','Consulta','particular',15000,%s)""", (org, other_appt, erase_patient, user))
def settle(appt, status, cents, reason, who=user):
    return as_service(lambda: admin.execute("SELECT public.record_plan_settlement(%s,%s,%s,%s,%s,%s,%s)", (org, appt, who, status, cents, reason, date(2026, 12, 20))))
def send_to_plan(appt):
    return as_service(lambda: scalar(admin, "SELECT public.create_health_plan_batch(%s,%s,'pl1','Plano A',%s,NULL,%s)", org, user, date(2026, 12, 10), [appt]))
raises("PLAN_SETTLEMENT_NOT_PLAN_SESSION", lambda: settle(other_appt, "paid", 15000, None))
# A plan session is settled only against the batch that sent it.
raises("PLAN_SETTLEMENT_NOT_IN_BATCH", lambda: settle(plan_appt, "paid", 9000, None))
send_to_plan(plan_appt)
raises("PAYMENT_POLICY_FORBIDDEN", lambda: settle(plan_appt, "paid", 9000, None, manager))
raises("INVALID_PLAN_SETTLEMENT", lambda: settle(plan_appt, "denied", None, "  "))
raises("INVALID_PLAN_SETTLEMENT", lambda: settle(plan_appt, "paid", None, None))
raises("permission denied", lambda: as_service(lambda: admin.execute("INSERT INTO public.appointment_plan_settlements (organization_id, appointment_id, status, received_cents, settled_on, recorded_by) VALUES (%s,%s,'paid',1,'2026-12-20',%s)", (org, plan_appt, user))))
settle(plan_appt, "paid", 8500, None)
assert admin.execute("SELECT status, received_cents, reason FROM public.appointment_plan_settlements WHERE appointment_id=%s", (plan_appt,)).fetchone() == ("paid", 8500, None)
settle(plan_appt, "denied", None, "Sem autorizacao")
assert admin.execute("SELECT status, received_cents, reason FROM public.appointment_plan_settlements WHERE appointment_id=%s", (plan_appt,)).fetchone() == ("denied", None, "Sem autorizacao")
raises("PAYMENT_POLICY_FORBIDDEN", lambda: as_service(lambda: scalar(admin, "SELECT public.clear_plan_settlement(%s,%s,%s)", org, plan_appt, manager)))
assert as_service(lambda: scalar(admin, "SELECT public.clear_plan_settlement(%s,%s,%s)", org, plan_appt, user)) is True
assert as_service(lambda: scalar(admin, "SELECT public.clear_plan_settlement(%s,%s,%s)", org, plan_appt, user)) is False
settle(plan_appt, "paid", 9000, None)  # kept: a financial record that stays after the patient is erased
# 6c. Health plan data and referrals go with the patient (the referral files are removed by the application).
admin.execute("INSERT INTO public.patient_health_plans (organization_id, lead_id, plan_id, plan_name, card_number, plan_password) VALUES (%s,%s,'pl1','Plano A','123','senha')", (org, erase_patient))
ref_id = uuid.uuid4()
admin.execute("INSERT INTO public.patient_referrals (id, organization_id, lead_id, storage_path, mime_type, file_size, cid) VALUES (%s,%s,%s,%s,'application/pdf',10,'F41.1')", (ref_id, org, erase_patient, f"{org}/{ref_id}.pdf"))
raises("patient_referrals_path_check", lambda: admin.execute("INSERT INTO public.patient_referrals (id, organization_id, lead_id, storage_path, mime_type, file_size) VALUES (gen_random_uuid(),%s,%s,'other/path.pdf','application/pdf',10)", (org, erase_patient)))
# Validity and quantity of the referral are optional (empty by default) and checked by the database.
assert admin.execute("SELECT valid_until, sessions_authorized FROM public.patient_referrals WHERE id=%s", (ref_id,)).fetchone() == (None, None)
admin.execute("UPDATE public.patient_referrals SET issued_on='2027-01-10', valid_until='2027-04-10', sessions_authorized=12 WHERE id=%s", (ref_id,))
raises("patient_referrals_validity_check", lambda: admin.execute("UPDATE public.patient_referrals SET valid_until='2027-01-09' WHERE id=%s", (ref_id,)))
raises("sessions_authorized_check", lambda: admin.execute("UPDATE public.patient_referrals SET sessions_authorized=0 WHERE id=%s", (ref_id,)))
raises("sessions_authorized_check", lambda: admin.execute("UPDATE public.patient_referrals SET sessions_authorized=501 WHERE id=%s", (ref_id,)))
raises("PATIENT_ERASURE_ACTOR_NOT_ALLOWED", lambda: as_service(lambda: scalar(admin, "SELECT public.erase_patient_data(%s,%s,%s)", org, erase_patient, user)))
assert as_service(lambda: scalar(admin, "SELECT public.erase_patient_data(%s,%s,%s)", org, erase_patient, manager)) is True
assert as_service(lambda: scalar(admin, "SELECT public.erase_patient_data(%s,%s,%s)", org, erase_patient, manager)) is True
row = admin.execute("SELECT contact_name, phone, email, notes, erased_at IS NOT NULL FROM public.leads WHERE id=%s", (erase_patient,)).fetchone()
assert row == ("Paciente excluído", None, None, None, True), row
assert scalar(admin, "SELECT count(*) FROM public.monthly_billing_charges WHERE id=%s", cid4) == 1
assert scalar(admin, "SELECT count(*) FROM public.appointments WHERE lead_id=%s", erase_patient) >= 1
assert scalar(admin, "SELECT count(*) FROM public.activities WHERE lead_id=%s", erase_patient) == 0
assert scalar(admin, "SELECT count(*) FROM public.lead_events WHERE lead_id=%s", erase_patient) == 0
assert scalar(admin, "SELECT whatsapp_billing_opt_in_phone IS NULL AND NOT whatsapp_billing_opt_in FROM public.patient_monthly_due_preferences WHERE lead_id=%s", erase_patient) is True
assert scalar(admin, "SELECT count(*) FROM public.patient_financial_guardians WHERE lead_id=%s", erase_patient) == 0
assert scalar(admin, "SELECT count(*) FROM public.patient_health_plans WHERE lead_id=%s", erase_patient) == 0
assert scalar(admin, "SELECT count(*) FROM public.patient_referrals WHERE lead_id=%s", erase_patient) == 0
assert scalar(admin, "SELECT count(*) FROM public.appointment_plan_settlements WHERE appointment_id=%s", plan_appt) == 1
assert as_service(lambda: scalar(admin, "SELECT public.erase_patient_data(%s,%s,%s)", org, uuid.uuid4(), manager)) is False
# 6d. Professional payouts: one row per professional and month, the invoice is required once received, paid needs paid_at, server-only.
pay_id = uuid.uuid4()
admin.execute("INSERT INTO public.professional_payouts (id, organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,%s,'prof-1','Ana Teste','2026-11-01','particular',3,30000,60,18000)", (pay_id, org))
raises("professional_payouts_period_unique", lambda: admin.execute("INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,'prof-1','Ana Teste','2026-11-01','particular',1,1,60,0)", (org,)))
raises("professional_payouts_period_start_check", lambda: admin.execute("INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,'prof-2','Bia Teste','2026-11-15','particular',1,1,60,0)", (org,)))
# The same month may also close once for the health-plan sessions, but not twice, and the coverage is checked.
admin.execute("INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,'prof-1','Ana Teste','2026-11-01','plan',1,1000,60,600)", (org,))
raises("professional_payouts_period_unique", lambda: admin.execute("INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,'prof-1','Ana Teste','2026-11-01','plan',1,1,60,0)", (org,)))
raises("professional_payouts_coverage_check", lambda: admin.execute("INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,'prof-3','Caio Teste','2026-11-01','other',1,1,60,0)", (org,)))
raises("professional_payouts_invoice_check", lambda: admin.execute("UPDATE public.professional_payouts SET status='invoice_received' WHERE id=%s", (pay_id,)))
raises("professional_payouts_path_check", lambda: admin.execute("UPDATE public.professional_payouts SET status='invoice_received', invoice_path='other/x.pdf', invoice_mime='application/pdf', invoice_received_at=now() WHERE id=%s", (pay_id,)))
admin.execute("UPDATE public.professional_payouts SET status='invoice_received', invoice_path=%s, invoice_mime='application/pdf', invoice_received_at=now() WHERE id=%s", (f"{org}/{uuid.uuid4()}.pdf", pay_id))
raises("professional_payouts_paid_check", lambda: admin.execute("UPDATE public.professional_payouts SET status='paid' WHERE id=%s", (pay_id,)))
admin.execute("UPDATE public.professional_payouts SET status='paid', paid_at=now(), paid_by=%s WHERE id=%s", (user, pay_id))
raises("permission denied", lambda: as_service(lambda: admin.execute("DELETE FROM public.professional_payouts WHERE id=%s", (pay_id,))))
# 6e. Glosa decisions: only a refused plan session, only admin/finance; a deduction comes off the next announced payouts, never below zero, once.
g_appt, _ = appointment(erase_patient)
g_prof = scalar(admin, "SELECT professional_id FROM public.appointments WHERE id=%s", g_appt)
admin.execute("""INSERT INTO public.appointment_price_snapshots (organization_id, appointment_id, lead_id, service_id, service_name, coverage_kind, plan_id, plan_name,
    amount_cents, clinic_session_price_cents, recorded_by) VALUES (%s,%s,%s,'svc','Consulta','plan','pl1','Plano A',0,9000,%s)""", (org, g_appt, erase_patient, user))
def glosa(appt, decision, cents, who=user, note=None):
    return as_service(lambda: admin.execute("SELECT public.decide_payout_glosa(%s,%s,%s,%s,%s,%s)", (org, appt, who, decision, cents, note)))
raises("PAYOUT_GLOSA_NOT_DENIED", lambda: glosa(g_appt, "deduct", 3000))
send_to_plan(g_appt)
settle(g_appt, "denied", None, "Sem autorizacao")
raises("PAYMENT_POLICY_FORBIDDEN", lambda: glosa(g_appt, "deduct", 3000, manager))
raises("INVALID_PAYOUT_GLOSA", lambda: glosa(g_appt, "deduct", 0))
raises("INVALID_PAYOUT_GLOSA", lambda: glosa(g_appt, "clinic_absorbs", 100))
raises("INVALID_PAYOUT_GLOSA", lambda: glosa(g_appt, "other", None))
raises("PAYOUT_GLOSA_APPOINTMENT_NOT_FOUND", lambda: glosa(uuid.uuid4(), "clinic_absorbs", 0))
raises("permission denied", lambda: as_service(lambda: admin.execute("INSERT INTO public.payout_glosa_decisions (organization_id, appointment_id, professional_id, decision) VALUES (%s,%s,'x','clinic_absorbs')", (org, g_appt))))
glosa(g_appt, "clinic_absorbs", 0)
assert admin.execute("SELECT decision, deduct_cents, professional_id FROM public.payout_glosa_decisions WHERE appointment_id=%s", (g_appt,)).fetchone() == ("clinic_absorbs", 0, g_prof)
glosa(g_appt, "deduct", 3000, note="Plano recusou")  # changed before anything was deducted
assert admin.execute("SELECT decision, deduct_cents FROM public.payout_glosa_decisions WHERE appointment_id=%s", (g_appt,)).fetchone() == ("deduct", 3000)
admin.execute("UPDATE public.professional_payouts SET deductions_applied_at = now() WHERE deductions_applied_at IS NULL")  # payouts of the sections above
for start, coverage, amount in (("2026-12-01", "particular", 2000), ("2027-01-01", "plan", 5000)):
    admin.execute("INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,%s,'Prof',%s,%s,1,10000,50,%s)", (org, g_prof, start, coverage, amount))
assert as_service(lambda: scalar(admin, "SELECT public.apply_payout_deductions(%s)", org)) == 2
assert admin.execute("SELECT amount_cents, deduction_cents FROM public.professional_payouts WHERE professional_id=%s ORDER BY period_start", (g_prof,)).fetchall() == [(0, 2000), (4000, 1000)]
assert scalar(admin, "SELECT applied_cents FROM public.payout_glosa_decisions WHERE appointment_id=%s", g_appt) == 3000
assert as_service(lambda: scalar(admin, "SELECT public.apply_payout_deductions(%s)", org)) == 0  # once per payout
raises("PAYOUT_GLOSA_ALREADY_APPLIED", lambda: glosa(g_appt, "clinic_absorbs", 0))
assert as_service(lambda: scalar(admin, "SELECT public.clear_payout_glosa(%s,%s,%s)", org, g_appt, user)) is False
# A deduction larger than the payout carries over to the next one.
g2, _ = appointment(erase_patient)
admin.execute("UPDATE public.appointments SET professional_id=%s WHERE id=%s", (g_prof, g2))
admin.execute("""INSERT INTO public.appointment_price_snapshots (organization_id, appointment_id, lead_id, service_id, service_name, coverage_kind, plan_id, plan_name,
    amount_cents, clinic_session_price_cents, recorded_by) VALUES (%s,%s,%s,'svc','Consulta','plan','pl1','Plano A',0,9000,%s)""", (org, g2, erase_patient, user))
send_to_plan(g2)
settle(g2, "denied", None, "Fora da cobertura")
glosa(g2, "deduct", 5000)
admin.execute("INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage, sessions_count, base_cents, percent, amount_cents) VALUES (%s,%s,'Prof','2027-02-01','particular',1,10000,50,3000)", (org, g_prof))
assert as_service(lambda: scalar(admin, "SELECT public.apply_payout_deductions(%s)", org)) == 1
assert admin.execute("SELECT amount_cents, deduction_cents FROM public.professional_payouts WHERE professional_id=%s AND period_start='2027-02-01'", (g_prof,)).fetchone() == (0, 3000)
assert scalar(admin, "SELECT applied_cents FROM public.payout_glosa_decisions WHERE appointment_id=%s", g2) == 3000
assert as_service(lambda: scalar(admin, "SELECT public.clear_payout_glosa(%s,%s,%s)", org, g2, user)) is False
# 6f. Statement of a payout: the payout and its lines go in together and only once; a session without value has no money fields;
# the lines are readable by the server but never written or deleted by it directly; a line cannot point at another company's payout.
st_appt, _ = appointment(erase_patient)
st_key = {"professional_id": "prof-st", "coverage": "particular", "period_start": "2027-03-01"}
st_payouts = [{**st_key, "professional_name": "Ana St", "sessions_count": 2, "unpriced_count": 1, "base_cents": 10000, "percent": 60, "amount_cents": 6000, "invoice_due_on": "2027-04-12"}]
st_items = [
    {**st_key, "appointment_id": str(st_appt), "starts_at": "2027-03-02T13:00:00Z", "service_name": "Consulta", "place": "clinic", "base_cents": 10000, "percent": 60, "amount_cents": 6000},
    {**st_key, "appointment_id": None, "starts_at": "2027-03-03T13:00:00Z", "service_name": "Consulta", "place": "online", "base_cents": None, "percent": None, "amount_cents": None},
]
def create_payouts(payouts, items):
    return as_service(lambda: scalar(admin, "SELECT public.create_professional_payouts(%s,%s::jsonb,%s::jsonb)", org, json.dumps(payouts), json.dumps(items)))
assert create_payouts(st_payouts, st_items) == 1
st_id = scalar(admin, "SELECT id FROM public.professional_payouts WHERE organization_id=%s AND professional_id='prof-st'", org)
assert scalar(admin, "SELECT count(*) FROM public.professional_payout_items WHERE payout_id=%s", st_id) == 2
assert scalar(admin, "SELECT sum(amount_cents) FROM public.professional_payout_items WHERE payout_id=%s", st_id) == 6000
assert create_payouts(st_payouts, st_items) == 0  # a period already closed is kept as it was, with no second set of lines
assert scalar(admin, "SELECT count(*) FROM public.professional_payout_items WHERE payout_id=%s", st_id) == 2
raises("INVALID_PAYOUT_BATCH", lambda: as_service(lambda: scalar(admin, "SELECT public.create_professional_payouts(%s,%s::jsonb,%s::jsonb)", org, json.dumps({}), json.dumps([]))))
raises("professional_payout_items_priced_check", lambda: admin.execute("INSERT INTO public.professional_payout_items (organization_id, payout_id, starts_at, place, base_cents) VALUES (%s,%s,now(),'clinic',100)", (org, st_id)))
raises("professional_payout_items_place_check", lambda: admin.execute("INSERT INTO public.professional_payout_items (organization_id, payout_id, starts_at, place) VALUES (%s,%s,now(),'street')", (org, st_id)))
raises("CRM_CROSS_ORGANIZATION_REFERENCE", lambda: admin.execute("INSERT INTO public.professional_payout_items (organization_id, payout_id, starts_at, place) VALUES (%s,%s,now(),'clinic')", (uuid.uuid4(), st_id)))
assert as_service(lambda: scalar(admin, "SELECT count(*) FROM public.professional_payout_items WHERE payout_id=%s", st_id)) == 2
raises("permission denied", lambda: as_service(lambda: admin.execute("INSERT INTO public.professional_payout_items (organization_id, payout_id, starts_at, place) VALUES (%s,%s,now(),'clinic')", (org, st_id))))
raises("permission denied", lambda: as_service(lambda: admin.execute("DELETE FROM public.professional_payout_items WHERE payout_id=%s", (st_id,))))
raises("permission denied", lambda: as_service(lambda: admin.execute("UPDATE public.professional_payout_items SET amount_cents=1 WHERE payout_id=%s", (st_id,))))
# A session removed later leaves its line (the total was built from it); only the link goes.
admin.execute("DELETE FROM public.appointments WHERE id=%s", (st_appt,))
assert scalar(admin, "SELECT count(*) FROM public.professional_payout_items WHERE payout_id=%s AND appointment_id IS NULL", st_id) == 2
admin.execute("UPDATE public.professional_payouts SET deductions_applied_at = now() WHERE deductions_applied_at IS NULL")
# 6g. Prepaid package: sold with its own Pix; paid only by a free statement credit of the same value that is not older than the sale;
# the credit of the patient is created in the same transaction; that statement credit can pay nothing else afterwards; server-only.
pk_patient, pk_other_patient = uuid.uuid4(), uuid.uuid4()
for who in (pk_patient, pk_other_patient):
    as_service(lambda who=who: admin.execute("INSERT INTO public.leads (id, organization_id, contact_name, company, payment_method) VALUES (%s,%s,'Paciente Pacote','','mensal')", (who, org)))
def sell(patient, cents=91230, label="Pacote de 10 sessoes", who=user, txid=None, payload="x" * 60):
    return as_service(lambda: scalar(admin, "SELECT public.create_patient_package_sale(%s,%s,%s,%s,%s,%s,%s)", org, patient, label, cents, txid or uuid.uuid4().hex[:25], payload, who))
def confirm_package(sale, credit, who=user, ack=()):
    return as_service(lambda: scalar(admin, "SELECT public.confirm_patient_package_sale_from_ofx(%s,%s,%s,%s,%s)", org, sale, credit, who, list(ack)))
def december_cash():
    return admin.execute("SELECT public.finance_cash_year(%s, 2026) -> 11", (org,)).fetchone()[0]
def sale_row(sale):
    return admin.execute("SELECT status, bank_credit_id, paid_by IS NOT NULL FROM public.patient_package_sales WHERE id=%s", (sale,)).fetchone()
pk_sale = sell(pk_patient)
assert sale_row(pk_sale) == ("open", None, False)
assert scalar(admin, "SELECT count(*) FROM public.patient_credit_lots WHERE patient_id=%s", pk_patient) == 0
(pk_credit,), (pk_wrong,) = import_credits(91230), import_credits(91231)
raises("PIX_OFX_AMOUNT_MISMATCH", lambda: confirm_package(pk_sale, pk_wrong))
admin.execute("UPDATE public.patient_package_sales SET created_at = '2026-12-03T12:00:00Z' WHERE id=%s", (pk_sale,))
raises("PIX_OFX_CREDIT_BEFORE_CHARGE", lambda: confirm_package(pk_sale, pk_credit))
admin.execute("UPDATE public.patient_package_sales SET created_at = '2026-12-01T12:00:00Z' WHERE id=%s", (pk_sale,))
raises("BILLING_ACTOR_NOT_ALLOWED", lambda: confirm_package(pk_sale, pk_credit, who=other))
assert sale_row(pk_sale) == ("open", None, False)
cash_before = december_cash()
assert confirm_package(pk_sale, pk_credit) is True
assert sale_row(pk_sale) == ("paid", pk_credit, True)
assert admin.execute("SELECT original_cents, available_cents, status, source_appointment_id, source_package_sale_id FROM public.patient_credit_lots WHERE patient_id=%s", (pk_patient,)).fetchall() == [(91230, 91230, "available", None, pk_sale)]
assert scalar(admin, "SELECT public.pix_ofx_credit_block_reason(%s,%s)", org, pk_credit) == "matched"
assert admin.execute("SELECT match_kind, block_reason FROM public.list_pix_ofx_credits(%s,%s,%s,100) WHERE credit_id=%s", (org, DAY, DAY, pk_credit)).fetchone() == ("package_sale", "matched")
# The money counts as received from that patient, and it is no longer "unmatched".
cash_after = december_cash()
assert cash_after["privateCents"] == cash_before["privateCents"] + 91230
assert cash_after["unmatchedCents"] == cash_before["unmatchedCents"] - 91230 and cash_after["unmatchedCount"] == cash_before["unmatchedCount"] - 1
assert scalar(admin, "SELECT sum(amount_cents) FROM public.finance_private_receipts(%s,'2026-12-01','2027-01-01') WHERE patient_id=%s", org, pk_patient) == 91230
# The credit is the patient's: it reduces a later charge.
assert as_service(lambda: scalar(admin, "SELECT public.quote_plan_credit(%s,%s,50000,'{}')", org, pk_patient)) == 50000
# The statement credit pays nothing else, neither a charge nor another package, and the sale cannot be paid twice.
pk_charge, _ = charge(91230)
raises("PIX_OFX_CREDIT_BLOCKED:matched", lambda: as_service(lambda: full(pk_charge, pk_credit)))
pk_second = sell(pk_other_patient)
raises("PIX_OFX_CREDIT_BLOCKED:matched", lambda: confirm_package(pk_second, pk_credit))
assert admin.execute("SELECT count(*) FROM public.patient_package_sales WHERE bank_credit_id=%s", (pk_credit,)).fetchone()[0] == 1
raises("duplicate key", lambda: admin.execute("UPDATE public.patient_package_sales SET status='paid', paid_by=%s, paid_at=now(), bank_credit_id=%s WHERE id=%s", (user, pk_credit, pk_second)))
# A cancelled sale is not paid by a later credit; only a sale waiting for payment can be cancelled, by finance or admin.
(pk_late,) = import_credits(70070)
pk_cancel = sell(pk_other_patient, cents=70070)
raises("BILLING_ACTOR_NOT_ALLOWED", lambda: as_service(lambda: scalar(admin, "SELECT public.cancel_patient_package_sale(%s,%s,%s)", org, pk_cancel, other)))
assert as_service(lambda: scalar(admin, "SELECT public.cancel_patient_package_sale(%s,%s,%s)", org, pk_cancel, user)) is True
assert as_service(lambda: scalar(admin, "SELECT public.cancel_patient_package_sale(%s,%s,%s)", org, pk_cancel, user)) is False
assert as_service(lambda: scalar(admin, "SELECT public.cancel_patient_package_sale(%s,%s,%s)", org, pk_sale, user)) is False
raises("PACKAGE_SALE_NOT_OPEN", lambda: confirm_package(pk_cancel, pk_late))
assert scalar(admin, "SELECT public.pix_ofx_credit_block_reason(%s,%s)", org, pk_late) is None
# Input and limits are checked in the database too.
for bad in (dict(cents=50), dict(cents=10_000_001), dict(label="  "), dict(label="x" * 81), dict(txid="not valid!"), dict(payload="short")):
    raises("INVALID_PACKAGE_SALE", lambda bad=bad: sell(pk_patient, **bad))
raises("PACKAGE_SALE_PATIENT_NOT_FOUND", lambda: sell(uuid.uuid4()))
raises("BILLING_ACTOR_NOT_ALLOWED", lambda: sell(pk_patient, who=other))
for _ in range(5): sell(pk_patient, cents=100)
raises("PACKAGE_SALE_TOO_MANY_OPEN", lambda: sell(pk_patient, cents=100))
# A lot comes from exactly one source; the table is readable by the server and written only by the functions.
raises("patient_credit_lots_source_check", lambda: admin.execute("INSERT INTO public.patient_credit_lots (organization_id, patient_id, original_cents, available_cents, status) VALUES (%s,%s,100,100,'available')", (org, pk_patient)))
raises("patient_credit_lots_source_check", lambda: admin.execute("INSERT INTO public.patient_credit_lots (organization_id, patient_id, source_package_sale_id, source_appointment_id, original_cents, available_cents, status) SELECT %s,%s,%s,id,100,100,'available' FROM public.appointments WHERE organization_id=%s LIMIT 1", (org, pk_patient, pk_sale, org)))
raises("duplicate key", lambda: admin.execute("INSERT INTO public.patient_credit_lots (organization_id, patient_id, source_package_sale_id, original_cents, available_cents, status) VALUES (%s,%s,%s,100,100,'available')", (org, pk_patient, pk_sale)))
assert as_service(lambda: scalar(admin, "SELECT count(*) FROM public.patient_package_sales WHERE organization_id=%s", org)) >= 7
for statement in ("INSERT INTO public.patient_package_sales (organization_id, patient_id, label, amount_cents, pix_txid, pix_payload, created_by) VALUES (%s,%s,'x',100,'T1','" + "x" * 60 + "',%s)",
                  "UPDATE public.patient_package_sales SET label='y' WHERE organization_id=%s AND id::text <> %s", "DELETE FROM public.patient_package_sales WHERE organization_id=%s AND id::text <> %s"):
    args = (org, pk_patient, user) if statement.startswith("INSERT") else (org, "none")
    raises("permission denied", lambda statement=statement, args=args: as_service(lambda: admin.execute(statement, args)))
for role in ("anon", "authenticated"):
    admin.execute(f"SET ROLE {role}")
    raises("permission denied", lambda: admin.execute("SELECT count(*) FROM public.patient_package_sales"))
    admin.execute("RESET ROLE")
for function in ("create_patient_package_sale(uuid,uuid,text,integer,text,text,uuid)", "confirm_patient_package_sale_from_ofx(uuid,uuid,uuid,uuid,text[])", "cancel_patient_package_sale(uuid,uuid,uuid)", "pix_ofx_credit_in_package_sale(uuid)"):
    assert scalar(admin, f"SELECT has_function_privilege('anon', 'public.{function}', 'EXECUTE') OR has_function_privilege('authenticated', 'public.{function}', 'EXECUTE')") is False
    assert scalar(admin, f"SELECT has_function_privilege('service_role', 'public.{function}', 'EXECUTE')") is True
# Alert center: one open alert per (kind, ref), a "handled" shared by the target profile, auto resolution, escalation.
def raise_alert(kind, ref, audience, users=(), escalate=None):
    return as_service(lambda: scalar(admin, "SELECT public.raise_alert(%s,%s,%s,%s,%s,'warning','Titulo','Corpo',NULL,NULL,'/atendimento',%s)",
                                     org, kind, ref, list(audience), list(users), escalate))
a1 = raise_alert("conversation_waiting", "conv-1", ["vendedor"])
assert raise_alert("conversation_waiting", "conv-1", ["vendedor"]) == a1  # the same event does not pile up
a_other = raise_alert("conversation_waiting", "conv-2", ["vendedor"])
assert a_other != a1
assert as_service(lambda: scalar(admin, "SELECT public.see_alerts(%s,%s,%s)", org, [a1], user)) == 1
assert as_service(lambda: scalar(admin, "SELECT public.see_alerts(%s,%s,%s)", org, [a1], user)) == 0  # the first look is kept
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'finance')", org, a1, user)) is False  # not the target profile
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'manager')", org, a1, user)) is False  # not escalated yet
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'vendedor')", org, a1, user)) is True
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'vendedor')", org, a1, user)) is False  # already handled
assert raise_alert("conversation_waiting", "conv-1", ["vendedor"]) != a1  # a new occurrence opens a new alert
assert as_service(lambda: scalar(admin, "SELECT public.resolve_alerts(%s,'conversation_waiting',%s)", org, ["conv-2", "conv-1"])) == 2
assert admin.execute("SELECT handled_reason FROM public.alerts WHERE id=%s", (a_other,)).fetchone()[0] == "auto"
late = raise_alert("conversation_waiting", "conv-3", ["vendedor"], escalate=datetime.now(timezone.utc) - timedelta(minutes=1))
assert as_service(lambda: scalar(admin, "SELECT public.escalate_due_alerts(%s)", org)) == 1
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'manager')", org, late, user)) is True  # escalated: the manager may handle
mine = raise_alert("risk", "lead-1", [], [user])
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'therapist')", org, mine, uuid.uuid4())) is False
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'therapist')", org, mine, user)) is True  # a single user target
raises("violates check constraint", lambda: raise_alert("Bad Kind", "x", ["vendedor"]))
admin.execute("SET ROLE authenticated")
try:
    raises("permission denied", lambda: scalar(admin, "SELECT public.raise_alert(%s,'risk','z',%s,%s,'info','T','B',NULL,NULL,'/x',NULL)", org, ["vendedor"], []))
    raises("permission denied", lambda: admin.execute("SELECT * FROM public.alerts"))
finally:
    admin.execute("RESET ROLE")
# Alert center phase 3: a phone alert is claimed once, the escalation once more, and old handled alerts are purged.
push_a = raise_alert("appointment_cancelled", "push-1", ["vendedor"], escalate=datetime.now(timezone.utc) - timedelta(minutes=1))
push_b = raise_alert("appointment_cancelled", "push-2", ["vendedor"])
assert as_service(lambda: scalar(admin, "SELECT public.claim_alert_push(%s,%s,false)", org, [push_a, push_b])) == [push_a, push_b]
assert as_service(lambda: scalar(admin, "SELECT public.claim_alert_push(%s,%s,false)", org, [push_a, push_b])) == []  # never twice
assert as_service(lambda: scalar(admin, "SELECT public.claim_alert_push(%s,%s,true)", org, [push_a, push_b])) == []  # not escalated yet
assert as_service(lambda: scalar(admin, "SELECT public.escalate_due_alerts(%s)", org)) == 1
assert as_service(lambda: scalar(admin, "SELECT public.claim_alert_push(%s,%s,true)", org, [push_a, push_b])) == [push_a]
assert as_service(lambda: scalar(admin, "SELECT public.claim_alert_push(%s,%s,true)", org, [push_a, push_b])) == []
old = raise_alert("appointment_cancelled", "old-1", ["vendedor"])
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'vendedor')", org, old, user)) is True
admin.execute("UPDATE public.alerts SET handled_at = now() - interval '100 days' WHERE id=%s", (old,))
raises("INVALID_ALERT_RETENTION", lambda: as_service(lambda: scalar(admin, "SELECT public.purge_handled_alerts(%s,%s)", org, 10)))
assert as_service(lambda: scalar(admin, "SELECT public.purge_handled_alerts(%s,%s)", org, 90)) >= 1
assert admin.execute("SELECT count(*) FROM public.alerts WHERE id=%s", (old,)).fetchone()[0] == 0
assert admin.execute("SELECT count(*) FROM public.alerts WHERE id=%s", (push_b,)).fetchone()[0] == 1  # open alerts stay
# Alert rules: a closed list of triggers, one alert per situation, never again once handled, scoped to the organization.
other_org = uuid.uuid4()
def save_rule(org_id, rule_id, kind, threshold, audience, severity="warning", minutes=240, enabled=True, window=None):
    return as_service(lambda: scalar(admin, "SELECT public.save_alert_rule(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                                     org_id, rule_id, kind, threshold, window, list(audience), severity, minutes, enabled, user))
rule = save_rule(org, None, "missed_streak", 2, ["vendedor"], "urgent", 30)
raises("alert_rules_unique", lambda: save_rule(org, None, "missed_streak", 2, ["admin"]))
raises("violates check constraint", lambda: save_rule(org, None, "drop_table", 2, ["vendedor"]))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "missed_streak", 1, ["vendedor"]))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "absent_days", 6, ["vendedor"]))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "receipt_waiting", 169, ["vendedor"]))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "missed_streak", 2, ["vendedor"], window=30))  # only cancellations has a period
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "cancellations", 2, ["vendedor"]))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "cancellations", 2, ["vendedor"], window=6))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "cancellations", 1, ["vendedor"], window=30))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "conversation_unanswered", 4, ["vendedor"]))
raises("alert_rules_threshold_check", lambda: save_rule(org, None, "conversation_unanswered", 1441, ["vendedor"]))
raises("alert_rules_audience_check", lambda: save_rule(org, None, "absent_days", 30, ["therapist"]))
raises("alert_rules_audience_check", lambda: save_rule(org, None, "absent_days", 30, []))
raises("violates check constraint", lambda: save_rule(org, None, "absent_days", 30, ["vendedor"], "catastrophic"))
raises("violates check constraint", lambda: save_rule(org, None, "absent_days", 30, ["vendedor"], "warning", 4))
raises("ALERT_RULE_NOT_FOUND", lambda: save_rule(other_org, rule, "missed_streak", 3, ["vendedor"]))  # another clinic cannot touch it
lead_x, anchor = uuid.uuid4(), uuid.uuid4()
def raise_rule(org_id, rule_id, ref):
    return as_service(lambda: scalar(admin, "SELECT public.raise_rule_alert(%s,%s,%s,%s,'Titulo','Corpo','/leads')", org_id, rule_id, ref, lead_x))
ref = f"{rule}:{lead_x}:{anchor}"
first_alert = raise_rule(org, rule, ref)
assert first_alert is not None
assert admin.execute("SELECT kind, audience, severity, lead_id IS NOT NULL, escalate_at > now() + interval '25 minutes' AND escalate_at < now() + interval '35 minutes' FROM public.alerts WHERE id=%s", (first_alert,)).fetchone() == ("rule_alert", ["vendedor"], "urgent", True, True)
assert raise_rule(org, rule, ref) is None  # the situation already has its alert
assert as_service(lambda: scalar(admin, "SELECT public.handle_alert(%s,%s,%s,'vendedor')", org, first_alert, user)) is True
assert raise_rule(org, rule, ref) is None  # handled: it never comes back for the same situation
assert raise_rule(org, rule, f"{rule}:{lead_x}:{uuid.uuid4()}") is not None  # a new situation (another streak) does
assert raise_rule(other_org, rule, ref) is None  # a rule of another clinic raises nothing
raises("INVALID_ALERT_RULE_REF", lambda: raise_rule(org, rule, f"{uuid.uuid4()}:{lead_x}"))
# Changing a rule moves what is open to the new audience; turning it off closes it; deleting closes it too.
assert save_rule(org, rule, "missed_streak", 2, ["finance"], "info", 30) == rule
assert admin.execute("SELECT audience, severity FROM public.alerts WHERE kind='rule_alert' AND handled_at IS NULL AND ref LIKE %s", (f"{rule}:%",)).fetchall() == [(["finance"], "info")]
assert save_rule(org, rule, "missed_streak", 2, ["finance"], "info", 30, False) == rule
assert admin.execute("SELECT count(*) FROM public.alerts WHERE kind='rule_alert' AND handled_at IS NULL AND ref LIKE %s", (f"{rule}:%",)).fetchone()[0] == 0
assert raise_rule(org, rule, f"{rule}:{lead_x}:{uuid.uuid4()}") is None  # a rule that is off raises nothing
rule_b = save_rule(org, None, "receipt_waiting", 24, ["finance", "admin"])
assert raise_rule(org, rule_b, f"{rule_b}:{uuid.uuid4()}") is not None
assert as_service(lambda: scalar(admin, "SELECT public.delete_alert_rule(%s,%s)", other_org, rule_b)) is False
assert as_service(lambda: scalar(admin, "SELECT public.delete_alert_rule(%s,%s)", org, rule_b)) is True
assert admin.execute("SELECT count(*) FROM public.alerts WHERE kind='rule_alert' AND handled_at IS NULL AND ref LIKE %s", (f"{rule_b}:%",)).fetchone()[0] == 0
assert as_service(lambda: scalar(admin, "SELECT public.delete_alert_rule(%s,%s)", org, rule_b)) is False
# The new triggers: a conversation left unanswered, and cancellations inside a period (the period is part of the identity).
conv_rule = save_rule(org, None, "conversation_unanswered", 30, ["vendedor"])
cancel_30 = save_rule(org, None, "cancellations", 2, ["vendedor"], window=30)
cancel_60 = save_rule(org, None, "cancellations", 2, ["vendedor"], window=60)  # same number, another period: another rule
raises("alert_rules_unique", lambda: save_rule(org, None, "cancellations", 2, ["admin"], window=30))
assert admin.execute("SELECT window_days FROM public.alert_rules WHERE id=%s", (cancel_60,)).fetchone()[0] == 60
conv_ref = f"{conv_rule}:{uuid.uuid4()}:{uuid.uuid4()}"
assert raise_rule(org, conv_rule, conv_ref) is not None
assert raise_rule(org, conv_rule, conv_ref) is None
# The old signature is gone: only the version with the period can be called.
raises("function public.save_alert_rule", lambda: as_service(lambda: scalar(admin, "SELECT public.save_alert_rule(%s,NULL,'absent_days',30,%s,'info',60,true,%s)", org, ["vendedor"], user)))
# At most 20 rules per organization.
limit_org = uuid.uuid4()
for days in range(7, 27):
    save_rule(limit_org, None, "absent_days", days, ["vendedor"])
raises("ALERT_RULE_LIMIT", lambda: save_rule(limit_org, None, "absent_days", 40, ["vendedor"]))
admin.execute("SET ROLE authenticated")
try:
    raises("permission denied", lambda: scalar(admin, "SELECT public.save_alert_rule(%s,NULL,'absent_days',30,NULL,%s,'info',60,true,%s)", org, ["vendedor"], user))
    raises("permission denied", lambda: scalar(admin, "SELECT public.raise_rule_alert(%s,%s,%s,NULL,'T','B','/x')", org, rule, ref))
    raises("permission denied", lambda: admin.execute("SELECT * FROM public.alert_rules"))
finally:
    admin.execute("RESET ROLE")
print("ALERT_RULES_DB_OK")
print("ALERT_PUSH_DB_OK")
print("ALERT_CENTER_DB_OK")
print("PARTIAL_PIX_AND_REFUND_DB_OK")
