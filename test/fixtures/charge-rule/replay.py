"""Run from repo root with the PostgreSQL bin directory as the sole argument. No DSN accepted."""

import os
import secrets
import socket
import subprocess
import sys
import tempfile
from pathlib import Path as P

import psycopg

if not __debug__:
    raise RuntimeError("Assertions must be enabled")
home = P(tempfile.gettempdir())
pg_bin = P(sys.argv[1]).resolve(strict=True)
for key in list(os.environ):
    if key.startswith("PG"):
        del os.environ[key]
d = P(tempfile.mkdtemp(dir=home))
pw = secrets.token_hex(20)
(d / "pw").write_text(pw)
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]


def run(prog, *args):
    subprocess.run(
        [str(pg_bin / (prog + (".exe" if os.name == "nt" else ""))), *args],
        check=True,
        stdout=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


run(
    "initdb",
    "-D",
    d / "db",
    "-U",
    "postgres",
    "--no-locale",
    "-E",
    "UTF8",
    "-A",
    "scram-sha-256",
    "--pwfile",
    d / "pw",
)
(d / "pw").unlink()
run("pg_ctl", "-D", d / "db", "-o", f"-h 127.0.0.1 -p {port} -F", "-l", d / "pg.log", "-w", "start")


def connect():
    return psycopg.connect(
        host="127.0.0.1", port=port, user="postgres", dbname="postgres", password=pw, autocommit=True
    )


try:
    c = connect()
    c.execute("""create role anon;create role authenticated;create role service_role bypassrls;
 create publication supabase_realtime;set search_path=public,extensions; create schema auth;create schema storage;create schema extensions;create extension pgcrypto with schema extensions;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb,created_at timestamptz,updated_at timestamptz);
 create function auth.uid() returns uuid language sql as 'select null::uuid';
 create function auth.role() returns text language sql as 'select current_user::text';
 create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key,bucket_id text,name text,owner uuid,metadata jsonb);
 create function storage.foldername(text) returns text[] language sql as 'select string_to_array($1,chr(47))';
 alter default privileges in schema public grant all on tables to service_role;
 alter default privileges in schema public grant all on sequences to service_role;""")
    for i, p in enumerate(sorted(P("supabase/migrations").glob("*.sql")), 1):
        try:
            c.execute(p.read_text(encoding="utf-8-sig"))
        except Exception as e:
            print(i, p, e)
            sys.exit(1)
    c.add_notice_handler(lambda x: print(x.message_primary))
    c.execute(P("scripts/verify_platform_bootstrap.sql").read_text())
    print(i, "migrations")
    import itertools
    import json
    from concurrent.futures import ThreadPoolExecutor
    from uuid import UUID, uuid4

    from psycopg.types.json import Jsonb

    # Run actual TS functions against the same inputs as the migrated SQL helpers.
    cases = list(itertools.product(["confirmed", "cancelled"], ["attended", "no_show", None], [True, False, None]))
    changes = list(
        itertools.product(
            [12, 24, 48, 72], [-3600000, -1000, -1, 0, 1, 1000, 3600000], [True, False], [True, False]
        )
    )
    script = """
 import { appointmentChargeable, changeChargeDue } from './src/config/payment.ts';
 const [cases, changes] = JSON.parse(await new Response(process.stdin).text());
 console.log(JSON.stringify([cases.map(args => appointmentChargeable(...args)),
     changes.map(([freeHours, delta, enabled, clinic]) =>
         changeChargeDue({ cancellation: { freeHours, enabled } }, '2027-01-01T09:00:00-03:00',
             Date.parse('2027-01-01T12:00:00Z') - freeHours * 3600000 + delta, clinic))]));
 """
    expected = json.loads(
        subprocess.check_output(
            ["node", "--experimental-strip-types", "--input-type=module", "-e", script],
            input=json.dumps([cases, changes]).encode(),
        )
    )

    def value(sql, args=()):
        return c.execute(sql, args).fetchone()[0]

    for args, result in zip(cases, expected[0], strict=True):
        assert value("select appointment_chargeable(%s,%s,%s)", args) == result, args
    for args, result in zip(changes, expected[1], strict=True):
        hours, delta, enabled, clinic = args
        assert (
            value(
                """select change_charge_due(now(),now()-make_interval(hours=>%s)+%s*interval '1 millisecond',
         %s,%s,%s)""",
                (hours, delta, hours, enabled, clinic),
            )
            == result
        ), args
    print("TS/SQL parity:", len(cases) + len(changes))

    for role in ["anon", "authenticated"]:
        assert not value(
            """select exists (select from pg_proc where pronamespace='public'::regnamespace
         and proname in ('appointment_chargeable','change_charge_due','request_appointment_change',
         'decide_appointment_change','lock_monthly_balance','guard_request_appointments','list_billing_review','list_monthly_billing_preview',
         'create_monthly_billing_pix_charge','confirm_monthly_billing_paid','confirm_monthly_billing_pix_charge')
         and has_function_privilege(%s,oid,'execute'))""",
            (role,),
        )
        assert not value("select has_table_privilege(%s,'public.appointments','SELECT,UPDATE,INSERT')", (role,))

    org, other, user, lead = [uuid4() for _ in range(4)]
    c.execute("insert into auth.users(id) values (%s)", (user,))
    c.execute(
        """insert into profiles(id,organization_id,role,status) values(%s,%s,'admin','active')
              on conflict(id) do update set organization_id=excluded.organization_id,role='admin',status='active'""",
        (user, org),
    )
    c.execute(
        "insert into leads(id,organization_id,company,contact_name,payment_method) values(%s,%s,'Synthetic','Fixture','Mensal')",
        (lead, org),
    )
    settings = {"timeZone": "America/Sao_Paulo"}
    policy = {
        "cancellation": {"enabled": True, "freeHours": 24},
        "monthlyBilling": {
            "startsOn": "2020-01-01",
            "automaticPixIssuanceEnabled": True,
            "pixRecipient": {"key": "fixture", "city": "TEST", "name": "TEST"},
        },
    }
    c.execute(
        """insert into app_settings(organization_id,key,value) values (%s,'scheduling',%s),(%s,'payment_policy',%s)""",
        (org, Jsonb(settings), org, Jsonb(policy)),
    )
    c.execute("set role service_role")

    def appointment(attendance=None, hours=-1, paid=False):
        key = uuid4()
        c.execute(
            """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
         professional_id,professional_name,starts_at,ends_at,booked_by_type,attendance,payment_status,paid_at,paid_by)
         values (%s,%s,%s,'crm',%s,'s','Test',%s,'Test',now()+make_interval(hours=>%s),
         now()+make_interval(hours=>%s),'user',%s,%s,case when %s then now() end,%s)""",
            (
                key,
                org,
                lead,
                str(key),
                str(key),
                hours,
                hours + 1,
                attendance,
                "paid" if paid else None,
                paid,
                user if paid else None,
            ),
        )
        return key

    def price(key, cents=7000):
        return value(
            """select record_appointment_price_snapshot(%s,%s,%s,null,'s','plan','p','Plano',%s,7000,%s,%s)""",
            (org, key, lead, cents, user, Jsonb(settings)),
        )

    def decide(
        key,
        reason="Viagem",
        resolution=None,
        cents=None,
        move=None,
        tenant=org,
        conn=c,
        actor="user",
        preview="now",
    ):
        return conn.execute(
            "select decide_appointment_change(%s,%s,%s,%s,%s,%s,null,%s,%s,%s,%s)",
            (
                tenant,
                key,
                lead,
                actor,
                user if actor == "user" else None,
                reason,
                preview if actor == "user" else None,
                resolution,
                cents,
                Jsonb(move) if move else None,
            ),
        ).fetchone()[0]

    def fails(action, error):
        try:
            action()
        except psycopg.Error as exc:
            assert error in str(exc), exc
            return
        raise AssertionError(error)

    miss, late, free = appointment("no_show"), appointment(), appointment()
    fails(lambda: decide(late, tenant=other), "INVALID_CHANGE_ACTOR")
    fails(lambda: decide(late, preview="2020-01-01"), "CHANGE_PREVIEW_EXPIRED")
    fails(lambda: decide(late, actor="agent"), "CHANGE_UNAVAILABLE")
    assert decide(late)["charged"]
    assert not decide(free, "Profissional desmarcou")["charged"]
    price(miss)
    cutoff = "date '2020-01-01',timestamptz '2020-01-01 03:00Z',clock_timestamp()"

    def issue(conn=c, ids=None, txid="MANUAL"):
        ids = ids or [miss, late]
        return conn.execute(
            f"""select charge_id from create_monthly_billing_pix_charge(%s,%s,{cutoff},
         current_date,%s,%s,%s,repeat('X',60),%s)""",
            (org, lead, ids, 7000 * len(ids), txid, user),
        ).fetchone()[0]

    fails(issue, "MONTHLY_BILLING_PRICE_REQUIRES_REVIEW")
    price(late)
    rows = c.execute(
        "select appointment_id,amount_cents from list_monthly_billing_preview(%s,'2020-01-01',now(),50)", (org,)
    ).fetchall()
    assert dict(rows) == {miss: 7000, late: 7000}
    assert not value("select count(*) from list_billing_review(%s,null,null,50)", (other,))
    assert value("select count(*) from list_billing_review(%s,null,null,50)", (org,)) == 2

    def assert_blocked(second):
        # Prove actual blocking, not just sequential execution.
        for _ in range(100):
            if value("select pg_backend_pid()=any(pg_blocking_pids(%s))", (second.info.backend_pid,)):
                return
            c.execute("select pg_sleep(0.01)")
        raise AssertionError("competing change did not wait on the first transaction")

    with connect() as second, ThreadPoolExecutor(1) as pool:
        second.execute("set role service_role")
        with c.transaction():
            charge = issue()
            pending = pool.submit(decide, miss, "Profissional desmarcou", conn=second)
            assert_blocked(second)
        fails(pending.result, "CHANGE_PIX_OPEN")
    assert value(
        "select array_agg(outcome order by outcome) from monthly_billing_charge_items where charge_id=%s", (charge,)
    ) == ["cancel", "no_show"]
    assert value("select confirm_monthly_billing_pix_charge(%s,%s,%s)", (org, charge, user))
    assert value("select count(*) from appointments where payment_status='paid'") == 2

    paid = appointment(hours=72, paid=True)
    notice = value("select request_appointment_change(%s,%s,%s,'cancel')", (org, paid, lead))
    assert value("select request_appointment_change(%s,%s,%s,'cancel')", (org, paid, lead)) == notice
    c.execute(
        "update appointments set cancel_requested_at=now()-interval '80 hours', starts_at=now()+interval '1 hour' where id=%s",
        (paid,),
    )
    fails(lambda: decide(paid), "PAID_RESOLUTION_REQUIRED")
    assert not decide(paid, resolution="credit", cents=8000)["charged"]
    assert value(
        """select payment_status='paid' and paid_by=%s and paid_at is not null and change_free_hours=24
     and change_time_zone='America/Sao_Paulo' and change_notice_at=cancel_requested_at and cancelled_by=%s
     from appointments where id=%s""",
        (user, user, paid),
    )
    assert value("select resolution_cents from list_billing_review(%s,null,null,50,true)", (org,)) == 8000

    move = {
        "provider": "crm",
        "lead_id": str(lead),
        "external_id": "new",
        "service_id": "s",
        "service_name": "Test",
        "professional_id": "p",
        "professional_name": "Test",
        "starts_at": "2099-01-01 13:00Z",
        "ends_at": "2099-01-01 14:00Z",
    }
    old = appointment(hours=2, paid=True)
    fails(lambda: decide(old, None, move=move, actor="agent"), "CHANGE_UNAVAILABLE")
    fails(lambda: decide(old, "Pagamento não confirmado", move=move), "INVALID_CHANGE_ACTOR")
    fails(lambda: decide(old, None, "credit", 7000, move), "INVALID_PAID_RESOLUTION")
    fails(lambda: decide(old, None, move=move, preview="2020-01-01"), "CHANGE_PREVIEW_EXPIRED")
    assert not value("select count(*) from appointments where rescheduled_from=%s", (old,))
    assert not decide(old, "Profissional desmarcou", "refund", 7000, move)["charged"]
    assert value("select count(*) from appointments where rescheduled_from=%s", (old,)) == 1
    assert value(
        "select cancel_reason='Profissional desmarcou' and paid_resolution='refund' and payment_status='paid' from appointments where id=%s",
        (old,),
    )

    other_slot = appointment(hours=-2)
    fails(lambda: decide(other_slot, None, move=move), "duplicate key")
    assert value("select status from appointments where id=%s", (other_slot,)) == "confirmed"
    move["external_id"] = "newer"
    move["professional_id"] = "q"
    with connect() as second, ThreadPoolExecutor(1) as pool:
        second.execute("set role service_role")
        with c.transaction():
            result = decide(other_slot, None, move=move)
            competing = {**move, "external_id": "competing", "professional_id": "another"}
            pending = pool.submit(decide, other_slot, None, move=competing, conn=second)
            assert_blocked(second)
        fails(pending.result, "CHANGE_UNAVAILABLE")
    assert value("select count(*) from appointments where rescheduled_from=%s", (other_slot,)) == 1
    assert result["charged"]
    assert value(
        "select change_kind='reschedule' and cancelled_by=%s and change_free_hours=24 and cancel_charged from appointments where id=%s",
        (user, other_slot),
    )
    new_slot = result["replacement"]["id"]
    assert value(
        "select status='confirmed' and payment_status is null and rescheduled_from=%s from appointments where id=%s",
        (other_slot, new_slot),
    )
    # Advance the synthetic replacement and mark it attended. Both prices are due separately.
    c.execute(
        "update appointments set starts_at=now()-interval '1 hour',ends_at=now(),attendance='attended' where id=%s",
        (new_slot,),
    )
    price(other_slot)
    price(new_slot)
    moved_charge = issue(ids=[other_slot, UUID(new_slot)], txid="MOVED")
    assert value("select amount_cents from monthly_billing_charges where id=%s", (moved_charge,)) == 14000
    assert value(
        "select array_agg(outcome order by outcome) from monthly_billing_charge_items where charge_id=%s",
        (moved_charge,),
    ) == ["attended", "reschedule"]
    assert value("select confirm_monthly_billing_pix_charge(%s,%s,%s)", (org, moved_charge, user))

    # Earliest notice, not processing time, decides the fee.
    early = appointment(hours=2)
    value("select request_appointment_change(%s,%s,%s,'reschedule')", (org, early, lead))
    c.execute("update appointments set reschedule_requested_at=now()-interval '26 hours' where id=%s", (early,))
    assert not decide(early, None, move={**move, "external_id": "early", "professional_id": "r"})["charged"]
    assert value(
        "select change_notice_at=reschedule_requested_at and cancel_charged is false from appointments where id=%s",
        (early,),
    )

    prepaid = appointment(hours=2, paid=True)
    result = decide(prepaid, None, move={**move, "external_id": "prepaid", "professional_id": "t"})
    assert result["charged"] and result["replacement"]["payment_status"] is None
    assert value(
        "select payment_status='paid' and paid_resolution is null and cancel_charged from appointments where id=%s",
        (prepaid,),
    )
    print("PASS: grants, tenant isolation, review, snapshot, manual Pix, lock, paid, requests, atomic rescheduling")

    # The due guard and bank code registration delegate to the same lock and total.
    c.execute(
        "insert into patient_monthly_due_preferences(organization_id,lead_id,monthly_due_day) values(%s,%s,1)",
        (org, lead),
    )
    auto = appointment("no_show")
    price(auto)
    due = "date_trunc('month',now() at time zone 'America/Sao_Paulo')::date"

    def automatic(date):
        return value(
            f"""select create_automatic_monthly_billing_pix_charge(%s,%s,{cutoff},
         {date},%s,7000,'AUTOTEST',repeat('X',60),'fixture','TEST','TEST')""",
            (org, lead, [auto]),
        )

    fails(lambda: automatic("current_date+40"), "MONTHLY_BILLING_AUTOMATIC_NOT_DUE")
    assert automatic(due)
    assert not automatic(due)
    auto_id = value("select id from monthly_billing_charges where created_via='automatic'")
    assert value("select confirm_monthly_billing_pix_charge(%s,%s,%s)", (org, auto_id, user))

    bank = appointment()
    assert decide(bank)["charged"]
    price(bank)
    request_id = value(
        f"""insert into monthly_billing_pix_requests(organization_id,patient_id,patient_name,starts_on,
     from_at,before_at,due_on,amount_cents,appointment_ids,appointment_snapshot,recipient_profile_id,recipient_snapshot,created_by)
     select organization_id,lead_id,'Fixture',{cutoff},current_date,7000,array[id],
     jsonb_build_array(jsonb_build_object('appointmentId',id,'startsAt',starts_at,'serviceName',service_name,
         'professionalName',professional_name,'amountCents',7000,'coverageLabel','Plano')),
     'testprofile','{{"key":"fixture","city":"TEST","name":"TEST"}}',%s from appointments where id=%s returning id""",
        (user, bank),
    )
    bank_id = value(
        "select register_monthly_billing_bank_pix(%s,%s,'BANKTEST',repeat('Y',60),%s)", (org, request_id, user)
    )
    assert value("select confirm_monthly_billing_pix_charge(%s,%s,%s)", (org, bank_id, user))
    assert value("select status from monthly_billing_pix_requests where id=%s", (request_id,)) == "paid"
    plain = appointment("no_show")
    price(plain)
    assert value(f"select confirm_monthly_billing_paid(%s,%s,{cutoff},%s,7000,%s)", (org, lead, [plain], user))
    # A new setting cannot change an existing decision or price.
    c.execute(
        "update app_settings set value=jsonb_set(value,'{cancellation,freeHours}','72') where organization_id=%s and key='payment_policy'",
        (org,),
    )
    assert value("select change_free_hours=24 and cancel_charged from appointments where id=%s", (late,))
    fails(
        lambda: value("select request_appointment_change(%s,%s,%s,'cancel')", (other, other_slot, lead)),
        "INVALID_CHANGE_REQUEST",
    )
    assert not value("select count(*) from list_monthly_billing_preview(%s,'2020-01-01',now(),50)", (other,))
    print("PASS: due guard, automatic issuance, bank request, settlement with and without Pix")

finally:
    run("pg_ctl", "-D", d / "db", "-m", "fast", "-w", "stop")
    import shutil

    if d.resolve().parent == home.resolve():
        shutil.rmtree(d)
