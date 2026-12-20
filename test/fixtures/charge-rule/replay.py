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


def connect(dbname="postgres"):
    return psycopg.connect(
        host="127.0.0.1", port=port, user="postgres", dbname=dbname, password=pw, autocommit=True
    )


try:
    admin = connect()
    admin.execute("create role anon;create role authenticated;create role service_role bypassrls")
    admin.execute("create database bootstrap")
    stubs = """create publication supabase_realtime;set search_path=public,extensions; create schema auth;create schema storage;create schema extensions;create extension pgcrypto with schema extensions;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb,created_at timestamptz,updated_at timestamptz);
 create function auth.uid() returns uuid language sql as 'select null::uuid';
 create function auth.role() returns text language sql as 'select current_user::text';
 create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key,bucket_id text,name text,owner uuid,metadata jsonb);
 create function storage.foldername(text) returns text[] language sql as 'select string_to_array($1,chr(47))';
 alter default privileges in schema public grant all on tables to service_role;
 alter default privileges in schema public grant all on sequences to service_role;"""

    def replay(conn, hooks=None):
        conn.execute(stubs)
        for i, p in enumerate(sorted(P("supabase/migrations").glob("*.sql")), 1):
            if hooks and p.name in hooks:
                hooks[p.name]()
            try:
                conn.execute(p.read_text(encoding="utf-8-sig"))
            except Exception as e:
                print(i, p, e)
                sys.exit(1)
        return i

    # An empty database first: the bootstrap check refuses any data.
    with connect("bootstrap") as empty:
        empty.add_notice_handler(lambda x: print(x.message_primary))
        replay(empty)
        empty.execute(P("scripts/verify_platform_bootstrap.sql").read_text())
    c = admin
    from uuid import uuid4

    past_org, past_user, past_lead = [uuid4() for _ in range(3)]
    past = {}

    def seed_past():
        c.execute("insert into auth.users(id) values (%s)", (past_user,))
        c.execute(
            """insert into profiles(id,organization_id,role,status) values(%s,%s,'admin','active')
             on conflict(id) do update set organization_id=excluded.organization_id,role='admin',status='active'""",
            (past_user, past_org),
        )
        c.execute(
            "insert into leads(id,organization_id,company,contact_name,payment_method) values(%s,%s,'Synthetic','Past','Mensal')",
            (past_lead, past_org),
        )
        # Offsets from now: a miss already marked, a past session not marked yet,
        # one booked before the rule that happens after it, and a prepaid one.
        for name, start in [("missed", "-2 hours"), ("unmarked", "-2 hours"), ("upcoming", "4 seconds"), ("prepaid", "72 hours")]:
            past[name] = uuid4()
            c.execute(
                """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
                 professional_id,professional_name,starts_at,ends_at,booked_by_type)
                 values (%s,%s,%s,'crm',%s,'s','Test',%s,'Test',clock_timestamp()+%s::interval,
                 clock_timestamp()+%s::interval+interval '1 hour','user')""",
                (past[name], past_org, past_lead, name, name, start, start),
            )
        c.execute("update appointments set attendance='no_show',attendance_at=now(),attendance_by=%s where id=%s", (past_user, past["missed"]))
        # The previous "mark as paid" kept no amount.
        c.execute("update appointments set payment_status='paid',paid_at=now(),paid_by=%s where id=%s", (past_user, past["prepaid"]))

    # Plans that exist before the configurable plan migration, to prove the conversion.
    old_org, old_admin = uuid4(), uuid4()
    old_patients = {key: uuid4() for key in ["monthly", "weekly", "after_session", "booking"]}

    def seed_old_plans():
        c.execute("insert into auth.users(id) values (%s)", (old_admin,))
        c.execute(
            """insert into profiles(id,organization_id,role,status) values(%s,%s,'admin','active')
             on conflict(id) do update set organization_id=excluded.organization_id,role='admin',status='active'""",
            (old_admin, old_org),
        )
        for key, method in [("monthly", "Mensal"), ("weekly", None), ("after_session", "Ao final de cada consulta"), ("booking", "No agendamento")]:
            c.execute(
                "insert into leads(id,organization_id,company,contact_name,payment_method) values(%s,%s,'Synthetic','Old',%s)",
                (old_patients[key], old_org, method),
            )
        c.execute(
            "select activate_payment_policies(%s,%s,%s::jsonb)",
            (old_org, old_admin, '{"monthly":1,"after_session":1,"booking":1,"unmatched":1}'),
        )
        c.execute("update payment_policies set monthly_day=12 where organization_id=%s and initial_key='monthly'", (old_org,))
        weekly = c.execute(
            """insert into payment_policies(organization_id,name,trigger_kind,scope,weekday)
             values (%s,'Semanal','weekly','all_open',3) returning id""",
            (old_org,),
        ).fetchone()[0]
        c.execute("insert into patient_payment_policies values (%s,%s,%s)", (old_org, old_patients["weekly"], weekly))

    print(
        replay(c, {"20270108000000_platform_charge_rule.sql": seed_past, "20270110000000_platform_payment_plans.sql": seed_old_plans}),
        "migrations",
    )
    import itertools
    import json
    from concurrent.futures import ThreadPoolExecutor
    from uuid import UUID

    from psycopg.types.json import Jsonb

    # Full replay above includes the policy migration. Convert synthetic patients
    # only after replay, and compare every bucket and the total before/after.
    policy_org, policy_admin, policy_manager = [uuid4() for _ in range(3)]
    c.execute('insert into auth.users(id) values (%s),(%s)', (policy_admin, policy_manager))
    c.execute("insert into profiles(id,organization_id,role,status) values (%s,%s,'admin','active'),(%s,%s,'manager','active') on conflict(id) do update set organization_id=excluded.organization_id,role=excluded.role,status=excluded.status",
              (policy_admin, policy_org, policy_manager, policy_org))
    policy_patients = [uuid4() for _ in range(4)]
    for patient, method in zip(policy_patients, ['Mensal', 'Ao final de cada consulta', 'No agendamento', 'outro texto']):
        c.execute("insert into leads(id,organization_id,company,contact_name,payment_method) values (%s,%s,'Synthetic','Synthetic',%s)", (patient, policy_org, method))
    expected = {'monthly': 1, 'after_session': 1, 'booking': 1, 'unmatched': 1}
    preview = {}
    for key, _old_text, count in c.execute('select * from preview_payment_policy_conversion(%s,%s)', (policy_org, policy_admin)).fetchall():
        preview[key] = preview.get(key, 0) + count
    assert preview == expected and sum(preview.values()) == len(policy_patients)
    assert c.execute('select count(*) from patient_payment_policies where organization_id=%s', (policy_org,)).fetchone()[0] == 0
    c.execute('select activate_payment_policies(%s,%s,%s)', (policy_org, policy_admin, Jsonb(expected)))
    c.execute('select activate_payment_policies(%s,%s,%s)', (policy_org, policy_admin, Jsonb(expected)))
    after = dict(c.execute("""select coalesce(p.initial_key,'unmatched'),count(*) from leads l
        left join patient_payment_policies a on a.organization_id=l.organization_id and a.lead_id=l.id
        left join payment_policies p on p.organization_id=a.organization_id and p.id=a.policy_id
        where l.organization_id=%s group by 1""", (policy_org,)).fetchall())
    assert after == expected and sum(after.values()) == len(policy_patients)
    assert c.execute('select count(*) from payment_policies where organization_id=%s', (policy_org,)).fetchone()[0] == 3
    assert c.execute('select payment_method from leads where id=%s', (policy_patients[3],)).fetchone()[0] == 'outro texto'
    assert not c.execute("select has_function_privilege('authenticated','public.activate_payment_policies(uuid,uuid,jsonb)','execute')").fetchone()[0]

    # Conversion keeps the meaning of every existing plan and assignment.
    converted = {
        row[0]: row[1:]
        for row in c.execute(
            """select name,trigger_kind,scope,interval_count,interval_unit,weekday,monthly_day,due_offset_days
             from payment_policies where organization_id=%s""",
            (old_org,),
        )
    }
    assert converted == {
        "Mensal": ("periodic", "all_open", 1, "months", None, 12, 0),
        "Semanal": ("periodic", "all_open", 1, "weeks", 3, None, 0),
        "Após a sessão": ("after_session", "all_open", None, None, None, None, 0),
        "No agendamento": ("booking", "triggering_appointment", None, None, None, None, 0),
    }, converted
    today = c.execute("select (now() at time zone 'America/Sao_Paulo')::date").fetchone()[0]
    assert c.execute(
        "select count(*),min(started_on),max(started_on) from patient_payment_policies where organization_id=%s", (old_org,)
    ).fetchone() == (4, today, today)

    def plan_day(patient, tenant=old_org):
        return c.execute("select patient_monthly_policy_day(%s,%s)", (tenant, patient)).fetchone()[0]

    def rejected(sql, args, error):
        try:
            c.execute(sql, args)
        except psycopg.Error as exc:
            assert error in str(exc), exc
            return
        raise AssertionError(error)

    assert {key: plan_day(lead_id) for key, lead_id in old_patients.items()} == {
        "monthly": 12, "weekly": None, "after_session": None, "booking": None,
    }
    for key in ["weekly", "after_session", "booking"]:
        # A request reaches the balance lock first, which uses the same eligibility.
        for table, error in [("monthly_billing_charges", "PAYMENT_POLICY_REQUIRED"), ("monthly_billing_pix_requests", "MONTHLY_BILLING_PATIENT_CHANGED")]:
            rejected(f"insert into {table}(organization_id,patient_id) values (%s,%s)", (old_org, old_patients[key]), error)
    save = "select save_payment_policy(%s,%s,null,%s,%s,%s,%s,%s,%s,%s,%s,true)"
    for index, rule in enumerate([
        ("periodic", "all_open", 15, "days", None, None, 0),
        ("periodic", "all_open", 2, "weeks", 5, None, 3),
        ("periodic", "all_open", 3, "months", None, 31, 0),
        ("periodic", "all_open", 1, "months", None, 5, 2),
        ("periodic", "all_open", 4, "consultations", None, None, 0),
        ("booking", "all_open", None, None, None, None, 1),
    ]):
        created = c.execute(save, (old_org, old_admin, f"Plano {index}", *rule)).fetchone()[0]
        c.execute("select assign_patient_payment_policy(%s,%s,%s,%s)", (old_org, old_admin, old_patients["weekly"], created))
        assert plan_day(old_patients["weekly"]) is None, rule
    for rule in [
        ("periodic", "all_open", None, "days", None, None, 0),
        ("periodic", "all_open", 1, None, None, None, 0),
        ("periodic", "all_open", 1, "weeks", None, None, 0),
        ("periodic", "all_open", 1, "months", None, None, 0),
        ("periodic", "all_open", 1, "days", 1, None, 0),
        ("periodic", "triggering_appointment", 1, "months", None, 5, 0),
        ("booking", "all_open", 1, "months", None, 5, 0),
        ("after_session", "all_open", None, None, None, None, -1),
        ("weekly", "all_open", None, None, 1, None, 0),
    ]:
        rejected(save, (old_org, old_admin, "Recusado", *rule), "violates check constraint")

    # An activated monthly patient is still charged exactly as before; a changed plan is not.
    c.execute(
        """insert into app_settings(organization_id,key,value) values (%s,'scheduling','{}'::jsonb),
         (%s,'payment_policy','{"monthlyBilling":{"startsOn":"2020-01-01"}}'::jsonb)""", (old_org, old_org)
    )
    session = uuid4()
    c.execute(
        """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
         professional_id,professional_name,starts_at,ends_at,booked_by_type)
         values (%s,%s,%s,'crm','old','s','Test','old','Test',now()+interval '1 second',now()+interval '1 hour','user')""",
        (session, old_org, old_patients["monthly"]),
    )
    c.execute("select pg_sleep(1.2)")
    c.execute("update appointments set attendance='attended',attendance_at=now() where id=%s", (session,))
    c.execute(
        "select record_appointment_price_snapshot(%s,%s,%s,null,'s','plan','p','Plano',7000,7000,%s,'{}'::jsonb)",
        (old_org, session, old_patients["monthly"], old_admin),
    )
    assert c.execute("select patient_plan_chargeable_count(%s,%s)", (old_org, old_patients["monthly"])).fetchone()[0] == 1
    issue_old = """select charge_id from create_monthly_billing_pix_charge(%s,%s,date '2020-01-01',
         timestamptz '2020-01-01 03:00Z',clock_timestamp(),current_date,%s,7000,%s,repeat('X',60),%s)"""
    offset_plan = c.execute("select id from payment_policies where organization_id=%s and name='Plano 3'", (old_org,)).fetchone()[0]
    monthly_plan = c.execute("select id from payment_policies where organization_id=%s and name='Mensal'", (old_org,)).fetchone()[0]
    c.execute("select assign_patient_payment_policy(%s,%s,%s,%s)", (old_org, old_admin, old_patients["monthly"], offset_plan))
    rejected(issue_old, (old_org, old_patients["monthly"], [session], "OFFSET", old_admin), "MONTHLY_BILLING_PATIENT_CHANGED")
    c.execute("select assign_patient_payment_policy(%s,%s,%s,%s)", (old_org, old_admin, old_patients["monthly"], monthly_plan))
    assert c.execute(issue_old, (old_org, old_patients["monthly"], [session], "MONTHLY", old_admin)).fetchone()[0]
    c.execute("select set_patient_plan_weekday(%s,%s,%s,2)", (old_org, old_admin, old_patients["weekly"]))
    assert c.execute(
        "select weekly_due_weekday,monthly_due_day from patient_monthly_due_preferences where lead_id=%s", (old_patients["weekly"],)
    ).fetchone() == (2, None)
    for role in ["anon", "authenticated"]:
        assert not c.execute(
            """select exists (select from pg_proc where pronamespace='public'::regnamespace
             and proname in ('save_payment_policy','set_patient_plan_weekday','patient_plan_chargeable_count',
             'organization_time_zone','set_patient_plan_start','patient_monthly_policy_day','guard_payment_policy_charge')
             and has_function_privilege(%s,oid,'execute'))""",
            (role,),
        ).fetchone()[0]
    print("PASS: plan conversion, plan rules, monthly-only charging")

    # Run actual TS functions against the same inputs as the migrated SQL helpers.
    cases = list(
        itertools.product(
            ["confirmed", "cancelled"], ["attended", "no_show", None], [True, False, None], [None, "cancel", "reschedule"]
        )
    )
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
        assert value("select appointment_chargeable(%s,%s,%s,%s)", args) == result, args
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
         'decide_appointment_change','end_appointment_series','lock_monthly_balance','guard_request_appointments','list_billing_review','list_monthly_billing_preview',
         'create_monthly_billing_pix_charge','confirm_monthly_billing_paid','confirm_monthly_billing_pix_charge',
         'mark_appointment_paid')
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

    def appointment(attendance=None, hours=2, paid=False, overdue=False, series=None, seconds=0):
        # Future by default: only a start still ahead can be changed by the team or the assistant.
        key = uuid4()
        c.execute(
            """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
         professional_id,professional_name,starts_at,ends_at,booked_by_type,attendance,series_id)
         values (%s,%s,%s,'crm',%s,'s','Test',%s,'Test',now()+make_interval(hours=>%s,secs=>%s),
         now()+make_interval(hours=>%s+1),'user',%s,%s)""",
            (key, org, lead, str(key), str(key), hours, seconds, hours, attendance, series),
        )
        if attendance is not None:
            c.execute("update appointments set attendance_at=clock_timestamp() where id=%s", (key,))
        if paid or overdue:
            # What PaymentService.afterBooking writes: the advance payment is awaited.
            c.execute(
                "update appointments set payment_status='pending',payment_due_at=now()+make_interval(hours=>%s) where id=%s",
                (-1 if overdue else 24, key),
            )
        if paid:
            assert pay(key, 8000)
        return key

    def pay(key, cents=None, tenant=org, by=user):
        # PaymentService.markPaid.
        return value("select mark_appointment_paid(%s,%s,%s,%s::numeric)", (tenant, key, by, cents))

    def mark(key, attendance, tenant=org, by=user):
        # SchedulingService.markAttendance: only after the start, and the same columns.
        assert value("select status='confirmed' and starts_at <= now() from appointments where id=%s", (key,))
        c.execute(
            """update appointments set attendance=%s,attendance_at=case when %s then now() end,
         attendance_by=case when %s then %s::uuid end,updated_at=now() where id=%s and organization_id=%s and status='confirmed'""",
            (attendance, attendance is not None, attendance is not None, by, key, tenant),
        )

    def as_role(role):
        c.execute("update profiles set role=%s where id=%s", (role, user))

    def elapse(*keys):
        # Time passes: the session was due and is now over, so it enters the monthly balance.
        for key in keys:
            c.execute("update appointments set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=%s", (key,))

    def notice(key, kind="cancel", actor="user", reason="Paciente avisou", withdraw=None, tenant=org, conn=c):
        return conn.execute(
            "select request_appointment_change(%s,%s,%s,%s,%s,%s,%s,%s)",
            (tenant, key, lead, kind, actor, user if actor == "user" else None, reason, withdraw),
        ).fetchone()[0]

    def price(key, cents=7000, tenant=org, patient=lead, by=user):
        return value(
            """select record_appointment_price_snapshot(%s,%s,%s,null,'s','plan','p','Plano',%s,7000,%s,%s)""",
            (tenant, key, patient, cents, by, Jsonb(settings)),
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
        expect=None,
    ):
        # `expect` is the outcome the screen showed. The database aborts when it records another one.
        return conn.execute(
            "select decide_appointment_change(%s,%s,%s,%s,%s,%s,null,%s,%s,%s,%s)",
            (
                tenant,
                key,
                lead,
                actor,
                user if actor == "user" else None,
                reason,
                expect if actor == "user" else None,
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

    miss, late, free = appointment("no_show", hours=-1), appointment(), appointment()
    fails(lambda: decide(late, tenant=other, expect=True), "INVALID_CHANGE_ACTOR")
    # The screen said no charge, the database would record one: nothing is saved.
    fails(lambda: decide(late, expect=False), "CHANGE_PREVIEW_EXPIRED")
    assert value("select status from appointments where id=%s", (late,)) == "confirmed"
    fails(lambda: decide(late, actor="agent"), "CHANGE_UNAVAILABLE")
    assert decide(late, expect=True)["charged"]
    assert not decide(free, "Profissional desmarcou", expect=False)["charged"]
    # A charged slot stays in the balance; a free one never leaves a pending payment behind.
    assert value("select payment_status is null and payment_due_at is null and cancel_charged is false from appointments where id=%s", (free,))
    elapse(late)

    # B1: "Pagamento não confirmado" belongs to the system. No user, however privileged, can use it to waive a charge.
    scratch = []

    def kept(**kwargs):
        # Negative cases leave nothing behind for the billing assertions that follow.
        scratch.append(appointment(**kwargs))
        return scratch[-1]

    unpaid_reason = kept(hours=2)
    for expected in (True, False):
        fails(lambda: decide(unpaid_reason, "Pagamento não confirmado", expect=expected), "INVALID_CHANGE_ACTOR")
    fails(lambda: decide(unpaid_reason, "Pagamento não confirmado", actor="agent"), "INVALID_CHANGE_ACTOR")
    assert value("select status from appointments where id=%s", (unpaid_reason,)) == "confirmed"
    lapsed = appointment(hours=48, overdue=True)
    fails(lambda: decide(lapsed, "Pagamento não confirmado", expect=False), "INVALID_CHANGE_ACTOR")
    fails(lambda: decide(lapsed, "Viagem", actor="system"), "CHANGE_UNAVAILABLE")
    fails(lambda: decide(kept(hours=48), "Pagamento não confirmado", actor="system"), "CHANGE_UNAVAILABLE")
    assert not decide(lapsed, "Pagamento não confirmado", actor="system")["charged"]
    assert value(
        """select status='cancelled' and cancel_charged is false and payment_status is null and payment_due_at is null
     and cancelled_by_type='system' and cancelled_by is null and change_kind='cancel'
     from appointments where id=%s""",
        (lapsed,),
    )

    # I1: the team and the assistant cannot cancel after the start or once presence/absence is marked.
    fails(lambda: decide(kept(hours=-1), "Profissional desmarcou", expect=False), "CHANGE_UNAVAILABLE")
    fails(lambda: decide(kept(attendance="no_show", hours=-1), "Profissional desmarcou", expect=False), "CHANGE_UNAVAILABLE")
    fails(lambda: decide(kept(attendance="attended", hours=2), "Profissional desmarcou", expect=False), "CHANGE_UNAVAILABLE")
    fails(lambda: decide(kept(attendance="no_show", hours=100), "Viagem", actor="agent"), "CHANGE_UNAVAILABLE")
    fails(lambda: notice(kept(hours=-1)), "INVALID_CHANGE_REQUEST")
    fails(lambda: notice(kept(attendance="no_show", hours=2)), "INVALID_CHANGE_REQUEST")
    c.execute("delete from appointments where id = any(%s)", (scratch,))
    # N1: the date of the appointment decides, not the moment it was marked.
    def chargeable_past():
        return {
            r[0]
            for r in c.execute("select appointment_id from list_monthly_billing_preview(%s,'2020-01-01',now(),50) where attendance is not null", (past_org,))
        }

    def no_show_chargeable(key):
        return value("select no_show_chargeable from appointments where id=%s", (key,))

    c.execute(
        """insert into app_settings(organization_id,key,value) values (%s,'scheduling',%s),(%s,'payment_policy',%s)""",
        (past_org, Jsonb(settings), past_org, Jsonb(policy)),
    )
    later = uuid4()
    c.execute(
        """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
         professional_id,professional_name,starts_at,ends_at,booked_by_type)
         values (%s,%s,%s,'crm','later','s','Test','later','Test',now()+interval '1 second',now()+interval '1 hour','user')""",
        (later, past_org, past_lead),
    )
    c.execute("select pg_sleep(greatest(0,extract(epoch from max(starts_at)-clock_timestamp())+0.2)) from appointments where id=any(%s)",
              ([later, past["upcoming"]],))
    assert not chargeable_past()
    mark(past["missed"], None, past_org, past_user)
    mark(past["missed"], "no_show", past_org, past_user)
    mark(past["unmarked"], "no_show", past_org, past_user)
    assert not no_show_chargeable(past["missed"]) and not no_show_chargeable(past["unmarked"])
    assert not chargeable_past()
    assert not value("select count(*) from list_billing_review(%s,null,null,50)", (past_org,))
    for key in (later, past["upcoming"]):
        mark(key, "no_show", past_org, past_user)
        assert no_show_chargeable(key)
    assert chargeable_past() == {later, past["upcoming"]}
    # A payment confirmed before the amount was kept: nothing is credited or refunded against it.
    fails(
        lambda: c.execute(
            "select decide_appointment_change(%s,%s,%s,'user',%s,'Profissional desmarcou',null,false,'credit',1,null)",
            (past_org, past["prepaid"], past_lead, past_user),
        ),
        "PAID_AMOUNT_UNKNOWN",
    )
    assert value("select status from appointments where id=%s", (past["prepaid"],)) == "confirmed"

    # I3: confirming a payment keeps what was received, or asks for it.
    due = appointment(hours=48)
    assert not pay(due, 8000)  # nothing awaiting payment
    c.execute("update appointments set payment_status='pending',payment_due_at=now()+interval '1 day' where id=%s", (due,))
    for cents in (None, 0, -1, 10000001, 0.5):
        fails(lambda: pay(due, cents), "PAID_AMOUNT_REQUIRED")
    fails(lambda: pay(due, 8000, tenant=other), "INVALID_PAYMENT_ACTOR")
    for role in ("manager", "vendedor"):
        as_role(role)
        fails(lambda: pay(due, 8000), "INVALID_PAYMENT_ACTOR")
    as_role("finance")
    assert pay(due, 8000)
    assert not pay(due, 9000)
    as_role("admin")
    assert value("select paid_amount_cents=8000 and payment_due_at is null and paid_by=%s from appointments where id=%s", (user, due))
    # With a recorded price, that price is what was received; the typed value does not override it.
    priced = uuid4()
    c.execute(
        """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
         professional_id,professional_name,starts_at,ends_at,booked_by_type,payment_status,payment_due_at)
         values (%s,%s,%s,'crm','priced','s','Test','priced','Test',now()+interval '1 second',now()+interval '1 hour',
         'user','pending',now())""",
        (priced, past_org, past_lead),
    )
    c.execute("select pg_sleep(1.2)")
    mark(priced, "attended", past_org, past_user)
    price(priced, 7000, past_org, past_lead, past_user)
    assert pay(priced, 9999, past_org, past_user)
    assert value("select paid_amount_cents from appointments where id=%s", (priced,)) == 7000
    c.execute("delete from appointments where id=%s", (due,))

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

    # I4: a cancellation stored before the rule (cancel_charged without a recorded decision) is never converted into a charge.
    legacy = appointment(hours=-3)
    c.execute(
        "update appointments set status='cancelled',cancelled_at=now(),cancelled_by_type='user',cancel_reason='Viagem',cancel_charged=true where id=%s",
        (legacy,),
    )
    assert value("select change_kind is null and cancel_charged from appointments where id=%s", (legacy,))
    assert legacy not in {
        row[0] for row in c.execute("select appointment_id from list_monthly_billing_preview(%s,'2020-01-01',now(),50)", (org,))
    }
    assert value("select count(*) from list_billing_review(%s,null,null,50)", (org,)) == 2
    fails(lambda: price(legacy), "APPOINTMENT_NOT_ELIGIBLE")
    c.execute("delete from appointments where id=%s", (legacy,))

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
            pending = pool.submit(decide, miss, "Profissional desmarcou", conn=second, expect=False)
            assert_blocked(second)
        fails(pending.result, "CHANGE_PIX_OPEN")
    assert value(
        "select array_agg(outcome order by outcome) from monthly_billing_charge_items where charge_id=%s", (charge,)
    ) == ["cancel", "no_show"]
    assert value("select confirm_monthly_billing_pix_charge(%s,%s,%s)", (org, charge, user))
    assert value("select count(*) from appointments where organization_id=%s and payment_status='paid'", (org,)) == 2

    paid = appointment(hours=72, paid=True)
    # I2: a notice records who registered it and why, once per kind, and cannot be anonymous or blank.
    for bad in (
        lambda: notice(paid, reason="  "),
        lambda: notice(paid, reason="x" * 101),
        lambda: notice(paid, actor="system"),
        lambda: notice(paid, actor="agent", withdraw="2020-01-01"),
        lambda: notice(paid, tenant=other),
    ):
        fails(bad, "INVALID_CHANGE_REQUEST")
    first = notice(paid)
    assert notice(paid, reason="Outra tentativa") == first
    fails(lambda: notice(paid, withdraw="2020-01-01"), "INVALID_CHANGE_REQUEST")
    c.execute(
        "update appointments set cancel_requested_at=now()-interval '80 hours', starts_at=now()+interval '1 hour' where id=%s",
        (paid,),
    )
    fails(lambda: decide(paid, expect=False), "PAID_RESOLUTION_REQUIRED")
    # I3: the ceiling is what the team confirmed as received.
    fails(lambda: decide(paid, resolution="credit", cents=8001, expect=False), "PAID_RESOLUTION_REQUIRED")
    for role in ("manager", "vendedor"):
        as_role(role)
        fails(lambda: decide(paid, resolution="credit", cents=8000, expect=False), "PAID_RESOLUTION_REQUIRED")
    # billing:confirm: finance records a resolution, and nothing else.
    as_role("finance")
    fails(lambda: decide(kept(), expect=True), "INVALID_CHANGE_ACTOR")
    assert not decide(paid, resolution="credit", cents=8000, expect=False)["charged"]
    as_role("admin")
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
    fails(lambda: decide(old, "Pagamento não confirmado", move=move, expect=False), "INVALID_CHANGE_ACTOR")
    fails(lambda: decide(old, None, "credit", 7000, move, expect=True), "INVALID_PAID_RESOLUTION")
    fails(lambda: decide(old, None, move=move, expect=False), "CHANGE_PREVIEW_EXPIRED")
    assert not value("select count(*) from appointments where rescheduled_from=%s", (old,))
    assert not decide(old, "Profissional desmarcou", "refund", 7000, move, expect=False)["charged"]
    assert value("select count(*) from appointments where rescheduled_from=%s", (old,)) == 1
    assert value(
        "select cancel_reason='Profissional desmarcou' and paid_resolution='refund' and payment_status='paid' from appointments where id=%s",
        (old,),
    )

    other_slot = appointment(hours=2)
    fails(lambda: decide(other_slot, None, move=move, expect=True), "duplicate key")
    assert value("select status from appointments where id=%s", (other_slot,)) == "confirmed"
    move["external_id"] = "newer"
    move["professional_id"] = "q"
    with connect() as second, ThreadPoolExecutor(1) as pool:
        second.execute("set role service_role")
        with c.transaction():
            result = decide(other_slot, None, move=move, expect=True)
            competing = {**move, "external_id": "competing", "professional_id": "another"}
            pending = pool.submit(decide, other_slot, None, move=competing, conn=second, expect=True)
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
    elapse(other_slot)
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
    notice(early, "reschedule")
    c.execute("update appointments set reschedule_requested_at=now()-interval '26 hours' where id=%s", (early,))
    assert not decide(early, None, move={**move, "external_id": "early", "professional_id": "r"}, expect=False)["charged"]
    assert value(
        "select change_notice_at=reschedule_requested_at and cancel_charged is false from appointments where id=%s",
        (early,),
    )

    # A timely cancellation notice also protects a later reschedule.
    early_cancel = appointment(hours=2)
    notice(early_cancel, "cancel")
    c.execute("update appointments set cancel_requested_at=now()-interval '26 hours' where id=%s", (early_cancel,))
    assert not decide(early_cancel, None, move={**move, "external_id": "early-cancel", "professional_id": "early-cancel-prof"}, expect=False)["charged"]
    assert value("select change_notice_at=cancel_requested_at and cancel_charged is false from appointments where id=%s", (early_cancel,))

    prepaid = appointment(hours=2, paid=True)
    result = decide(prepaid, None, move={**move, "external_id": "prepaid", "professional_id": "t"}, expect=True)
    assert result["charged"] and result["replacement"]["payment_status"] is None
    assert value(
        "select payment_status='paid' and paid_resolution is null and cancel_charged from appointments where id=%s",
        (prepaid,),
    )
    # I2: withdrawing a notice is audited, needs the exact active timestamp and makes the decision count from now.
    kept_notice = appointment(hours=72)
    registered = notice(kept_notice, reason="Paciente avisou por mensagem")
    notice(kept_notice, reason="Paciente manteve a consulta", withdraw=registered)
    fails(lambda: notice(kept_notice, withdraw=registered), "INVALID_CHANGE_REQUEST")
    notice(kept_notice, actor="agent", reason="Pedido do paciente ao assistente")
    assert value(
        """select cancel_requested_at is not null and jsonb_array_length(change_notice_history)=3
     and change_notice_history->0->>'event'='registered' and change_notice_history->0->>'actor'='user'
     and change_notice_history->0->>'user_id'=%s::text
     and change_notice_history->1->>'event'='withdrawn' and change_notice_history->1->>'reason'='Paciente manteve a consulta'
     and change_notice_history->2->>'actor'='agent' and change_notice_history->2->>'user_id' is null
     from appointments where id=%s""",
        (user, kept_notice),
    )
    revoked = appointment(hours=2)
    notice(revoked)
    c.execute("update appointments set cancel_requested_at=now()-interval '80 hours' where id=%s", (revoked,))
    active = value("select cancel_requested_at from appointments where id=%s", (revoked,))
    notice(revoked, reason="Paciente desistiu do pedido", withdraw=active)
    assert value("select cancel_requested_at is null from appointments where id=%s", (revoked,))
    assert decide(revoked, expect=True)["charged"]

    # B2: ending a fixed time follows the single rule for every future date, in one transaction, with the author recorded.
    series = uuid4()
    c.execute(
        """insert into appointment_series(id,organization_id,lead_id,provider,service_id,service_name,professional_id,
     professional_name,weekday,start_time,duration_minutes,starts_on) values (%s,%s,%s,'crm','s','Test','sp','Test',1,'10:00',60,current_date-30)""",
        (series, org, lead),
    )
    far, near = appointment(hours=100, series=series), appointment(hours=3, series=series)
    settled = appointment(hours=100, paid=True, series=series)

    def end_series(expected, tenant=org):
        return value("select end_appointment_series(%s,%s,%s,%s)", (tenant, series, user, Jsonb(expected) if expected is not None else None))

    plan = end_series(None)
    assert plan == {str(far): False, str(near): True}
    for wrong in ({str(far): False, str(near): False}, {str(far): False}, {}):
        fails(lambda: end_series(wrong), "CHANGE_PREVIEW_EXPIRED")
    fails(lambda: end_series(plan, tenant=other), "INVALID_CHANGE_ACTOR")
    assert value("select count(*) from appointments where series_id=%s and status='confirmed'", (series,)) == 3
    assert value("select ends_on is null from appointment_series where id=%s", (series,))
    assert end_series(plan) == plan
    assert value(
        """select (select count(*) from appointments where series_id=%s and status='cancelled' and cancelled_by=%s
         and cancelled_by_type='user' and cancel_reason='Horário fixo encerrado' and change_kind='cancel'
         and payment_status is null and cancel_charged is false and id=%s)=1
     and (select count(*) from appointments where series_id=%s and status='cancelled' and cancelled_by=%s
         and cancel_charged and id=%s)=1
     and (select status='confirmed' and payment_status='paid' from appointments where id=%s)
     and (select ends_on is not null from appointment_series where id=%s)""",
        (series, user, far, series, user, near, settled, series),
    )
    fails(lambda: end_series(plan), "SERIES_UNAVAILABLE")
    print("PASS: grants, tenant isolation, review, snapshot, manual Pix, lock, paid, requests, atomic rescheduling")

    # The due guard and bank code registration delegate to the same lock and total.
    c.execute(
        "select set_patient_monthly_due_day(%s,%s,%s,1)",
        (org, user, lead),
    )
    auto = appointment("no_show", hours=-1)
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
    assert decide(bank, expect=True)["charged"]
    elapse(bank)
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
    plain = appointment("no_show", hours=-1)
    price(plain)
    assert value(f"select confirm_monthly_billing_paid(%s,%s,{cutoff},%s,7000,%s)", (org, lead, [plain], user))
    # A new setting cannot change an existing decision or price.
    c.execute(
        "update app_settings set value=jsonb_set(value,'{cancellation,freeHours}','72') where organization_id=%s and key='payment_policy'",
        (org,),
    )
    assert value("select change_free_hours=24 and cancel_charged from appointments where id=%s", (late,))
    fails(lambda: notice(appointment(hours=72), tenant=other), "INVALID_CHANGE_REQUEST")
    assert not value("select count(*) from list_monthly_billing_preview(%s,'2020-01-01',now(),50)", (other,))
    print("PASS: due guard, automatic issuance, bank request, settlement with and without Pix")

finally:
    run("pg_ctl", "-D", d / "db", "-m", "fast", "-w", "stop")
    import shutil

    if d.resolve().parent == home.resolve():
        shutil.rmtree(d)
