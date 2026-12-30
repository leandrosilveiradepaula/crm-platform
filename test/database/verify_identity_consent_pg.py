#!/usr/bin/env python3
"""Real PostgreSQL checks for WhatsApp user IDs, the message count and the minor records.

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


def patient(organization=org):
    lead = uuid.uuid4()
    service.execute("INSERT INTO public.leads (id, organization_id, contact_name, company) VALUES (%s, %s, 'Paciente QA', '')", (lead, organization))
    return lead


# Conversations take the user ID.
conversation = scalar(service, """INSERT INTO public.omnichannel_conversations (organization_id, channel, external_id, wa_user_id)
    VALUES (%s, 'whatsapp', 'BR.123456789', 'BR.123456789') RETURNING id""", org)
assert conversation
raises("omnichannel_conversations_wa_user_check",
       lambda: service.execute("UPDATE public.omnichannel_conversations SET wa_user_id = 'x' WHERE id = %s", (conversation,)))


# One record per priced message; the server can add and read, never rewrite.
def price(message="a" * 64, organization=org):
    service.execute("""INSERT INTO public.whatsapp_message_charges (organization_id, message_hash, category, pricing_type)
        VALUES (%s, %s, 'utility', 'regular') ON CONFLICT (organization_id, message_hash) DO NOTHING""", (organization, message))


price()
price()
price(organization=other_org)
assert scalar(service, "SELECT count(*) FROM public.whatsapp_message_charges WHERE organization_id = %s", org) == 1
# A raw Meta ID, which can embed the number, is refused.
raises("message_hash", lambda: price(message="wamid.HBgNTU1MTE5"))
raises("permission denied", lambda: service.execute("UPDATE public.whatsapp_message_charges SET category = 'service'"))
raises("permission denied", lambda: service.execute("DELETE FROM public.whatsapp_message_charges"))

# Birth date and authorization.
lead = patient()
INSERT_RECORD = "INSERT INTO public.patient_minor_records (organization_id, lead_id, birth_date, updated_by) VALUES (%s, %s, '2015-03-10', %s)"
service.execute(INSERT_RECORD, (org, lead, user))
raises("patient_minor_records_pkey", lambda: service.execute(INSERT_RECORD, (org, lead, user)))
raises("patient_minor_records_lead_fkey", lambda: service.execute(INSERT_RECORD, (other_org, patient(), user)))


def update(sql, *args):
    service.execute(f"UPDATE public.patient_minor_records SET {sql} WHERE organization_id = %s AND lead_id = %s", (*args, org, lead))


raises("patient_minor_records_authorization_check", lambda: update("guardian_name = 'Maria'"))
raises("patient_minor_records_authorization_check", lambda: update("storage_path = %s, mime_type = 'image/png', file_size = 10", f"{org}/{lead}/a.png"))
AUTHORIZE = "guardian_name = 'Maria', signed_on = '2026-12-01', authorized_by = %s, authorized_at = now()"
raises("patient_minor_records_file_check", lambda: update(AUTHORIZE + ", storage_path = %s", user, f"{org}/{lead}/a.png"))
raises("patient_minor_records_path_check",
       lambda: update(AUTHORIZE + ", storage_path = %s, mime_type = 'image/png', file_size = 10", user, f"{other_org}/{lead}/a.png"))
update(AUTHORIZE + ", storage_path = %s, mime_type = 'image/png', file_size = 10", user, f"{org}/{lead}/a.png")

# The anonymizing erasure leaves the row to the application (kept only for attended patients); a hard delete cascades.
assert scalar(service, "SELECT public.erase_patient_data(%s, %s, %s)", org, lead, user) is True
assert scalar(service, "SELECT count(*) FROM public.patient_minor_records WHERE lead_id = %s", lead) == 1
admin.execute("DELETE FROM public.leads WHERE id = %s", (lead,))
assert scalar(service, "SELECT count(*) FROM public.patient_minor_records WHERE lead_id = %s", lead) == 0

# Server-only tables.
for table in ("whatsapp_message_charges", "patient_minor_records"):
    assert scalar(admin, "SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", f"public.{table}") is True
    for role in ("anon", "authenticated"):
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            assert scalar(admin, "SELECT has_table_privilege(%s, %s, %s)", role, f"public.{table}", privilege) is False, (table, role, privilege)

print("IDENTITY_AND_CONSENT_DATABASE_CHECKS_OK")
