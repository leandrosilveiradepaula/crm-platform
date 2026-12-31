#!/usr/bin/env python3
"""Real PostgreSQL checks for offering a cancelled slot to the waiting list.

Runs against a throwaway local database that already replayed every migration.
Synthetic data only; refuses anything but a specifically named local database.
"""
from __future__ import annotations

import os
import uuid
from datetime import datetime, timedelta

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
org, other_org, user = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
admin.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s)", (user, f"{user}@example.test"))
admin.execute("""INSERT INTO public.profiles (id, organization_id, role, status, full_name) VALUES (%s, %s, 'admin', 'active', 'QA')
    ON CONFLICT (id) DO UPDATE SET organization_id = excluded.organization_id, role = 'admin', status = 'active'""", (user, org))


def entry(**columns):
    lead, entry_id = uuid.uuid4(), uuid.uuid4()
    service.execute("INSERT INTO public.leads (id, organization_id, contact_name, company) VALUES (%s, %s, 'Paciente QA', '')", (lead, org))
    names = ", ".join(columns)
    marks = ", ".join(["%s"] * len(columns))
    service.execute(f"INSERT INTO public.waitlist_entries (id, organization_id, lead_id{', ' + names if names else ''}) VALUES (%s, %s, %s{', ' + marks if marks else ''})",
                    (entry_id, org, lead, *columns.values()))
    return entry_id, lead


def slot(organization=org, professional="p1", start="2027-03-04 17:00+00", **extra):
    ends = (datetime.fromisoformat(start) + timedelta(minutes=50)).isoformat()
    columns = {"organization_id": organization, "professional_id": professional, "professional_name": "Dra. QA", "starts_at": start,
               "ends_at": ends, **extra}
    return scalar(service, f"INSERT INTO public.waitlist_open_slots ({', '.join(columns)}) VALUES ({', '.join(['%s'] * len(columns))}) RETURNING id",
                  *columns.values())


# What the person asked for: structured days and periods, plus the consent.
first, lead = entry(weekdays=[1, 3], periods=["morning", "evening"], notify_consent_at="2027-01-01 10:00+00")
assert scalar(service, "SELECT weekdays FROM public.waitlist_entries WHERE id = %s", first) == [1, 3]
assert scalar(service, "SELECT notify_consent_at IS NOT NULL FROM public.waitlist_entries WHERE id = %s", first) is True
plain, _ = entry()
assert scalar(service, "SELECT weekdays = '{}' AND periods = '{}' AND notify_consent_at IS NULL FROM public.waitlist_entries WHERE id = %s", plain) is True
raises("waitlist_entries_weekdays_check", lambda: entry(weekdays=[7]))
raises("waitlist_entries_periods_check", lambda: entry(periods=["night"]))

# An open slot: one per professional and start, and only the allowed kinds.
open_slot = slot()
raises("waitlist_open_slots_once", lambda: slot())
slot(professional="p2")
slot(start="2027-03-05 17:00+00")
raises("waitlist_open_slots_time_check", lambda: slot(start="2027-03-06 17:00+00", ends_at="2027-03-06 16:00+00"))
raises("waitlist_open_slots_modality_check", lambda: slot(start="2027-03-07 17:00+00", modality="phone"))
raises("waitlist_open_slots_place_check", lambda: slot(start="2027-03-08 17:00+00", place="home"))
raises("waitlist_open_slots_status_check", lambda: service.execute("UPDATE public.waitlist_open_slots SET status = 'half' WHERE id = %s", (open_slot,)))
slot(start="2027-03-09 17:00+00", modality="online", place="professional_office")

# An offer: one per slot and person, tied to the slot of the same organization.
OFFER = "INSERT INTO public.waitlist_offers (organization_id, slot_id, entry_id, lead_id) VALUES (%s, %s, %s, %s)"
service.execute(OFFER, (org, open_slot, first, lead))
raises("waitlist_offers_once", lambda: service.execute(OFFER, (org, open_slot, first, lead)))
other_entry, other_lead = entry()
raises("CRM_CROSS_ORGANIZATION_REFERENCE", lambda: service.execute(OFFER, (other_org, open_slot, other_entry, other_lead)))
raises("waitlist_offers_status_check", lambda: service.execute("UPDATE public.waitlist_offers SET status = 'maybe' WHERE entry_id = %s", (first,)))
raises("waitlist_offers_detail_check", lambda: service.execute("UPDATE public.waitlist_offers SET detail = %s WHERE entry_id = %s", ("x" * 201, first)))
service.execute("UPDATE public.waitlist_offers SET status = 'accepted', answered_at = now() WHERE entry_id = %s", (first,))

# Removing the entry or the slot takes the offers with it; erasing the patient removes the entry.
service.execute(OFFER, (org, open_slot, other_entry, other_lead))
assert scalar(service, "SELECT public.erase_patient_data(%s, %s, %s)", org, other_lead, user) is True
assert scalar(service, "SELECT count(*) FROM public.waitlist_offers WHERE entry_id = %s", other_entry) == 0
assert scalar(service, "SELECT count(*) FROM public.waitlist_offers WHERE slot_id = %s", open_slot) == 1
admin.execute("DELETE FROM public.waitlist_open_slots WHERE id = %s", (open_slot,))
assert scalar(service, "SELECT count(*) FROM public.waitlist_offers WHERE entry_id = %s", first) == 0

# Server-only tables: RLS on, nothing for the browser roles, and the server cannot delete offers by hand.
for table in ("waitlist_open_slots", "waitlist_offers"):
    assert scalar(admin, "SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", f"public.{table}") is True
    for role in ("anon", "authenticated"):
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            assert scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, f"public.{table}", privilege) is False, (table, role, privilege)
    assert scalar(admin, "SELECT has_table_privilege('service_role', %s, 'DELETE')", f"public.{table}") is False

print("WAITLIST_OFFERS_DATABASE_CHECKS_OK")
