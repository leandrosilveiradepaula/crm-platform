"""Charges for every payment plan, on the disposable cluster replay.py creates. Synthetic data only."""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from uuid import uuid4

import psycopg
from psycopg.types.json import Jsonb

PAYLOAD = "X" * 60
ZONE = "America/Sao_Paulo"


def run(c, connect):
    """`c` is the superuser connection; RPCs run as service_role, like the application."""

    def value(sql, args=()):
        return c.execute(sql, args).fetchone()[0]

    def rows(sql, args=()):
        return c.execute(sql, args).fetchall()

    def fails(action, error):
        try:
            action()
        except psycopg.Error as exc:
            assert error in str(exc), exc
            return
        raise AssertionError(error)

    c.execute("reset role")
    org, other = uuid4(), uuid4()
    users = {role: uuid4() for role in ["admin", "finance", "manager", "vendedor"]}
    outsider = uuid4()
    for role, user in [*users.items(), ("admin", outsider)]:
        c.execute("insert into auth.users(id) values (%s)", (user,))
        c.execute(
            """insert into profiles(id,organization_id,role,status) values(%s,%s,%s,'active')
             on conflict(id) do update set organization_id=excluded.organization_id,role=excluded.role,status='active'""",
            (user, other if user == outsider else org, role),
        )
    admin, finance = users["admin"], users["finance"]
    settings = {"timeZone": ZONE}
    policy = {
        "cancellation": {"enabled": True, "freeHours": 24},
        "monthlyBilling": {
            "startsOn": "2020-01-01",
            "automaticPixIssuanceEnabled": False,
            "pixRecipient": {"key": "fixture", "city": "TEST", "name": "TEST"},
        },
    }
    for tenant in (org, other):
        c.execute(
            "insert into app_settings(organization_id,key,value) values (%s,'scheduling',%s),(%s,'payment_policy',%s)",
            (tenant, Jsonb(settings), tenant, Jsonb(policy)),
        )
        c.execute(
            "select activate_payment_policies(%s,%s,%s)",
            (tenant, admin if tenant == org else outsider, Jsonb({"monthly": 0, "after_session": 0, "booking": 0, "unmatched": 0})),
        )
    today = value("select (now() at time zone %s)::date", (ZONE,))

    def plan(trigger, scope="all_open", every=None, unit=None, weekday=None, monthly_day=None, offset=0):
        return value(
            "select save_payment_policy(%s,%s,null,%s,%s,%s,%s,%s,%s,%s,%s,true)",
            (org, admin, f"Plano {uuid4().hex[:8]}", trigger, scope, every, unit, weekday, monthly_day, offset),
        )

    def patient(policy_id, started_days_ago=0):
        lead = uuid4()
        c.execute("insert into leads(id,organization_id,company,contact_name) values(%s,%s,'Synthetic','Plan')", (lead, org))
        c.execute("select assign_patient_payment_policy(%s,%s,%s,%s)", (org, admin, lead, policy_id))
        if started_days_ago:
            # The start date is the database's; only a test moves it.
            c.execute("reset role")
            c.execute("alter table patient_payment_policies disable trigger set_patient_plan_start")
            c.execute("update patient_payment_policies set started_on=%s where lead_id=%s",
                      (today - timedelta(days=started_days_ago), lead))
            c.execute("alter table patient_payment_policies enable trigger set_patient_plan_start")
            c.execute("set role service_role")
        return lead

    def price(key, lead, cents=7000):
        value("select record_appointment_price_snapshot(%s,%s,%s,null,'s','plan','p','Plano',%s,7000,%s,%s)",
              (org, key, lead, cents, admin, Jsonb(settings)))

    def session(lead, days_ago=1, attendance="attended", priced=True):
        """A past session at noon, marked on the same day."""
        key = uuid4()
        c.execute(
            """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
             professional_id,professional_name,starts_at,ends_at,booked_by_type,attendance,attendance_at)
             select %(id)s,%(org)s,%(lead)s,'crm',%(text)s,'s','Test',%(text)s,'Test',at,at+interval '1 minute','user',
             %(attendance)s,case when %(attendance)s::text is not null then at end
             from (select least((%(day)s::date+time '12:00') at time zone %(zone)s, now()-interval '2 minutes') as at) t""",
            {"id": key, "org": org, "lead": lead, "text": str(key), "attendance": attendance,
             "day": today - timedelta(days=days_ago), "zone": ZONE},
        )
        if priced and attendance:
            price(key, lead)
        return key

    def booking(lead, hours=72, priced=True):
        key = uuid4()
        c.execute(
            """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
             professional_id,professional_name,starts_at,ends_at,booked_by_type)
             values (%s,%s,%s,'crm',%s,'s','Test',%s,'Test',now()+make_interval(hours=>%s),now()+make_interval(hours=>%s+1),'user')""",
            (key, org, lead, str(key), str(key), hours, hours),
        )
        if priced:
            price(key, lead)
        return key

    def items(lead, now="clock_timestamp()", tenant=org):
        return {
            row[0]: {"selectable": row[1], "advance": row[2], "charge_on": row[3], "due_on": row[4], "cycle": row[5], "auto": row[6]}
            for row in rows(
                f"""select appointment_id,selectable,advance,charge_on,due_on,cycle_key,automatic_key
                 from plan_charge_items(%s,%s,{now})""",
                (tenant, lead),
            )
        }

    def open_charges(lead):
        return [row[0] for row in rows(
            "select id from monthly_billing_charges where patient_id=%s and status='open' order by created_at", (lead,))]

    def issue(lead, ids, replaces=(), listed=None, total=None, conn=None, by=finance, tenant=org, txid=None):
        conn = conn or c
        listed = list(items(lead)) if listed is None else listed
        return conn.execute(
            "select charge_id from create_monthly_billing_pix_charge(%s,%s,%s::uuid[],%s::uuid[],%s,%s::uuid[],%s,%s,%s)",
            (tenant, lead, listed, list(ids), 7000 * len(ids) if total is None else total, list(replaces),
             txid or uuid4().hex[:25], PAYLOAD, by),
        ).fetchone()[0]

    def confirm(charge, by=finance, tenant=org):
        return value("select confirm_monthly_billing_pix_charge(%s,%s,%s)", (tenant, charge, by))

    def charge(key):
        return c.execute(
            """select status,amount_cents,due_on,replaced_reason,replaced_by,pix_payload,created_via,cycle_key
             from monthly_billing_charges where id=%s""",
            (key,),
        ).fetchone()

    def mark(key, attendance):
        c.execute(
            """update appointments set attendance=%s,attendance_at=case when %s then now() end,
             attendance_by=case when %s then %s::uuid end where id=%s and organization_id=%s""",
            (attendance, attendance is not None, attendance is not None, admin, key, org),
        )

    def cancel(key, lead, charged):
        return value(
            "select decide_appointment_change(%s,%s,%s,'user',%s,'Viagem',null,%s,null,null,null)",
            (org, key, lead, admin, charged),
        )

    def paid(key):
        return value("select payment_status is not distinct from 'paid' from appointments where id=%s", (key,))

    c.execute("set role service_role")

    # After each consultation, everything open, due three days later.
    after_all = plan("after_session", offset=3)
    lead = patient(after_all)
    first, second = session(lead, 3), session(lead, 1)
    listed = items(lead)
    assert set(listed) == {first, second}, listed
    assert {entry["charge_on"] for entry in listed.values()} == {today - timedelta(days=1)}
    assert {entry["due_on"] for entry in listed.values()} == {today + timedelta(days=2)}
    one = issue(lead, [first, second])
    assert charge(one)[:3] == ("open", 14000, today + timedelta(days=2))
    # The same sessions again: the same charge and code.
    assert issue(lead, [first, second]) == one
    assert open_charges(lead) == [one]

    # Nothing owed (a plan without copay): never charged, and it does not move the due date.
    covered = patient(after_all)
    owed, gratis = session(covered, 3), session(covered, 1, priced=False)
    price(gratis, covered, 0)
    assert set(items(covered)) == {owed}
    assert items(covered)[owed]["charge_on"] == today - timedelta(days=3)
    assert charge(issue(covered, [owed]))[:2] == ("open", 7000)

    # After each consultation, only that consultation: one charge each.
    single = patient(plan("after_session", "triggering_appointment"))
    a, b = session(single, 3), session(single, 1)
    listed = items(single)
    assert listed[a]["cycle"] != listed[b]["cycle"]
    assert (listed[a]["due_on"], listed[b]["due_on"]) == (today - timedelta(days=3), today - timedelta(days=1))
    charge_a = issue(single, [a])
    assert set(items(single)) == {b}, "a consultation in an open charge is not offered again"
    charge_b = issue(single, [b])
    assert open_charges(single) == [charge_a, charge_b]

    # At booking: charged before it happens, price recorded ahead; other plans cannot price the future.
    booker_plan = plan("booking", "triggering_appointment", offset=1)
    booker = patient(booker_plan)
    fails(lambda: booking(lead, hours=200), "APPOINTMENT_NOT_ELIGIBLE")
    c.execute("delete from appointments where lead_id=%s and attendance is null", (lead,))
    old_debt = session(booker, 40)
    ahead = booking(booker)
    listed = items(booker)
    assert listed[ahead]["advance"] and listed[ahead]["selectable"]
    assert (listed[ahead]["charge_on"], listed[ahead]["due_on"]) == (today, today + timedelta(days=1))
    booked = issue(booker, [ahead])
    assert value("select advance from monthly_billing_charge_items where charge_id=%s", (booked,))
    assert set(items(booker)) == {old_debt}, "the older debt stays separate"

    # A free cancellation replaces the unpaid charge; a late one keeps it.
    assert not cancel(ahead, booker, False)["charged"]
    assert charge(booked)[0] == "replaced" and charge(booked)[3] == "appointment_no_longer_chargeable"
    soon = booking(booker, hours=2)
    kept = issue(booker, [soon])
    assert cancel(soon, booker, True)["charged"]
    assert charge(kept)[0] == "open"
    assert confirm(kept) and paid(soon)

    # Paid in advance and then cancelled in time: the existing credit or refund applies.
    prepaid = booking(booker)
    assert confirm(issue(booker, [prepaid]))
    assert value("select paid_amount_cents from appointments where id=%s", (prepaid,)) == 7000
    fails(lambda: value("select decide_appointment_change(%s,%s,%s,'user',%s,'Viagem',null,false,null,null,null)",
                        (org, prepaid, booker, admin)), "PAID_RESOLUTION_REQUIRED")
    value("select decide_appointment_change(%s,%s,%s,'user',%s,'Viagem',null,false,'credit',7000,null)",
          (org, prepaid, booker, finance))
    credit_session = session(booker, 2)
    credit_listed = list(items(booker))
    assert value("select settle_plan_with_patient_credit(%s,%s,%s::uuid[],%s::uuid[],%s,%s::uuid[],%s)",
                 (org, booker, credit_listed, [credit_session], 7000, [], finance))
    assert paid(credit_session)
    assert value("select available_cents from patient_credit_lots where source_appointment_id=%s", (prepaid,)) == 0
    assert value("select count(*) from patient_credit_settlements where patient_id=%s", (booker,)) == 1

    # A partial credit reduces the Pix; a replaced old Pix with reused credit
    # records the received money for review without paying its appointments.
    discounted = patient(plan('booking', 'all_open'))
    source = booking(discounted)
    assert confirm(issue(discounted, [source]))
    value("select decide_appointment_change(%s,%s,%s,'user',%s,'Viagem',null,false,'credit',7000,null)",
          (org, source, discounted, finance))
    # Legacy/gross issuer is blocked while the patient has available credit.
    dx, dy, dz = session(discounted, 3), session(discounted, 2), session(discounted, 1)
    fails(lambda: issue(discounted, [dx]), "PATIENT_CREDIT_REQUIRES_CREDIT_AWARE_ISSUER")
    def credit_issue(ids, replaces=(), credit_cents=7000):
        return value("select create_plan_pix_with_credit(%s,%s,%s::uuid[],%s::uuid[],%s,%s::uuid[],%s,%s,%s,%s)",
                     (org, discounted, list(items(discounted)), ids, 7000 * len(ids), list(replaces), credit_cents,
                      uuid4().hex[:25], PAYLOAD, finance))
    first_discounted = credit_issue([dx, dy])
    assert charge(first_discounted)[1] == 7000
    second_discounted = credit_issue([dx, dz], [first_discounted])
    assert charge(first_discounted)[0] == 'replaced'
    assert charge(second_discounted)[1] == 7000
    assert confirm(first_discounted)
    assert not paid(dx) and not paid(dy)
    assert value("select count(*) from monthly_billing_charge_reviews where charge_id=%s and kind='old_credit_reused'", (first_discounted,)) == 1
    assert confirm(second_discounted)
    assert paid(dx) and paid(dz) and not paid(dy)

    # An open gross charge can be re-issued for the same sessions once a new
    # credit arrives, and excess credit stays available for subsequent charges.
    reprice_lead = patient(plan('booking', 'all_open'))
    rp_a, rp_b = session(reprice_lead, 2), session(reprice_lead, 1)
    gross_open = issue(reprice_lead, [rp_a, rp_b])
    assert charge(gross_open)[1] == 14000
    rp_source = booking(reprice_lead)
    assert confirm(issue(reprice_lead, [rp_source]))
    value("select decide_appointment_change(%s,%s,%s,'user',%s,'Viagem',null,false,'credit',4000,null)",
          (org, rp_source, reprice_lead, finance))
    reissued_net = value("select create_plan_pix_with_credit(%s,%s,%s::uuid[],%s::uuid[],%s,%s::uuid[],%s,%s,%s,%s)",
                         (org, reprice_lead, list(items(reprice_lead)), [rp_a, rp_b], 14000, [gross_open], 4000,
                          uuid4().hex[:25], PAYLOAD, finance))
    assert charge(gross_open)[0] == 'replaced' and charge(reissued_net)[1] == 10000
    # Same sessions at the exact same net amount still blocks duplicate issuance.
    fails(lambda: value("select create_plan_pix_with_credit(%s,%s,%s::uuid[],%s::uuid[],%s,%s::uuid[],%s,%s,%s,%s)",
                        (org, reprice_lead, list(items(reprice_lead)), [rp_a, rp_b], 14000, [reissued_net], 4000,
                         uuid4().hex[:25], PAYLOAD, finance)),
          "MONTHLY_BILLING_EXISTING_PIX_OPEN")

    # OFX reconciliation matches a net-of-credit charge and routes an old code
    # with reused credit to review without settling its sessions.
    ofx_lead = patient(plan('booking', 'all_open'))
    ofx_src = booking(ofx_lead)
    assert confirm(issue(ofx_lead, [ofx_src]))
    value("select decide_appointment_change(%s,%s,%s,'user',%s,'Viagem',null,false,'credit',5000,null)",
          (org, ofx_src, ofx_lead, finance))
    ox1, ox2, ox3 = session(ofx_lead, 3), session(ofx_lead, 2), session(ofx_lead, 1)
    ofx_old = value("select create_plan_pix_with_credit(%s,%s,%s::uuid[],%s::uuid[],%s,%s::uuid[],%s,%s,%s,%s)",
                    (org, ofx_lead, list(items(ofx_lead)), [ox1, ox2], 14000, [], 5000, uuid4().hex[:25], PAYLOAD, finance))
    ofx_new = value("select create_plan_pix_with_credit(%s,%s,%s::uuid[],%s::uuid[],%s,%s::uuid[],%s,%s,%s,%s)",
                    (org, ofx_lead, list(items(ofx_lead)), [ox1, ox3], 14000, [ofx_old], 5000, uuid4().hex[:25], PAYLOAD, finance))
    bank_acc = value("insert into pix_bank_accounts(organization_id,institution,account_label,created_by,updated_by) values (%s,'Banco','QA',%s,%s) returning id", (org, finance, finance))
    imp_res = value("""select import_pix_bank_statement(%s,%s,%s,'a.ofx',repeat('a',64),100,current_date,current_date,0,0,0,
        jsonb_build_array(
            jsonb_build_object('amountCents',9000,'postedOn',current_date,'transactionType','CREDIT','reference','PIX','fitId','fit-old'),
            jsonb_build_object('amountCents',9000,'postedOn',current_date,'transactionType','CREDIT','reference','PIX','fitId','fit-new')
        ))""", (org, bank_acc, finance))
    assert imp_res["newCreditCount"] == 2
    c_old = value("select id from pix_bank_statement_credits where organization_id=%s and fitid='fit-old'", (org,))
    c_new = value("select id from pix_bank_statement_credits where organization_id=%s and fitid='fit-new'", (org,))
    assert value("select confirm_monthly_billing_pix_charge_from_ofx(%s,%s,%s,%s,'{}')", (org, ofx_old, c_old, finance))
    assert not paid(ox1) and not paid(ox2)
    assert value("select count(*) from monthly_billing_charge_reviews where charge_id=%s and kind='old_credit_reused'", (ofx_old,)) == 1
    assert value("select confirm_monthly_billing_pix_charge_from_ofx(%s,%s,%s,%s,'{}')", (org, ofx_new, c_new, finance))
    assert paid(ox1) and paid(ox3) and not paid(ox2)

    # At booking with everything open: the new one and the older debt together.
    everything = patient(plan("booking", "all_open"))
    debt = session(everything, 5)
    fresh = booking(everything)
    both = issue(everything, [debt, fresh])
    assert charge(both)[1] == 14000
    # Attendance of a session charged in advance does not disturb the charge.
    mark(fresh, "attended")
    assert charge(both)[0] == "open"
    assert confirm(both) and paid(debt) and paid(fresh)

    # Every N days: from the start date, up to the last charge day.
    by_days = plan("periodic", every=15, unit="days", offset=2)
    waiting = patient(by_days)
    session(waiting, 0)
    assert items(waiting) == {}, "nothing before the first cycle"
    fails(lambda: issue(waiting, [uuid4()], listed=[]), "MONTHLY_BILLING_PATIENT_CHANGED")
    days = patient(by_days, started_days_ago=20)
    inside, outside = session(days, 10), session(days, 1)
    listed = items(days)
    assert set(listed) == {inside}, listed
    assert (listed[inside]["charge_on"], listed[inside]["due_on"]) == (today - timedelta(days=5), today - timedelta(days=3))
    assert charge(issue(days, [inside]))[2] == today - timedelta(days=3)

    # Every N weeks on a weekday, and the patient's own weekday.
    charge_day = today - timedelta(days=3)
    weekly = patient(plan("periodic", every=1, unit="weeks", weekday=charge_day.isoweekday()), started_days_ago=30)
    early, late = session(weekly, 4), session(weekly, 1)
    listed = items(weekly)
    assert set(listed) == {early} and listed[early]["charge_on"] == charge_day, listed
    c.execute("select set_patient_plan_weekday(%s,%s,%s,%s)", (org, admin, weekly, (today - timedelta(days=1)).isoweekday()))
    listed = items(weekly)
    assert set(listed) == {early, late} and listed[late]["charge_on"] == today - timedelta(days=1)

    # Every N months; a shorter month uses its last day; the patient's own day.
    month_plan = plan("periodic", every=1, unit="months", monthly_day=31)
    monthly = patient(month_plan, started_days_ago=70)
    old = session(monthly, 45)
    listed = items(monthly)
    last_month_end = today.replace(day=1) - timedelta(days=1)
    tomorrow = today + timedelta(days=1)
    expected_day = today if tomorrow.day == 1 else last_month_end
    assert listed[old]["charge_on"] == expected_day, (listed, expected_day)
    c.execute("select set_patient_monthly_due_day(%s,%s,%s,%s)", (org, admin, monthly, today.day))
    assert items(monthly)[old]["charge_on"] == today
    for args, expected in [
        (("months", 1, None, 31, date(2027, 1, 15), date(2027, 2, 28)), date(2027, 2, 28)),
        (("months", 1, None, 31, date(2028, 1, 15), date(2028, 2, 29)), date(2028, 2, 29)),
        (("months", 3, None, 10, date(2027, 1, 15), date(2027, 4, 30)), date(2027, 2, 10)),
        (("months", 3, None, 10, date(2027, 1, 15), date(2027, 2, 9)), None),
        (("months", 3, None, 10, date(2027, 1, 15), date(2027, 5, 10)), date(2027, 5, 10)),
        (("days", 10, None, None, date(2027, 1, 1), date(2027, 1, 10)), None),
        (("weeks", 2, 1, None, date(2027, 1, 6), date(2027, 1, 24)), date(2027, 1, 11)),
    ]:
        assert value("select plan_cycle_date(%s,%s,%s,%s,%s,%s)", args) == expected, (args, expected)

    # Every N chargeable consultations.
    counted = patient(plan("periodic", every=3, unit="consultations"), started_days_ago=30)
    s1, s2 = session(counted, 9), session(counted, 8)
    assert items(counted) == {}
    session(counted, 7, attendance=None, priced=False)
    s3 = session(counted, 6, attendance="no_show")
    held = items(counted)
    assert {key for key, entry in held.items() if entry["selectable"]} == {s1, s2, s3}
    fails(lambda: issue(counted, [s1], listed=[s1, s2, s3]), "MONTHLY_BILLING_ATTENDANCE_REQUIRES_REVIEW")
    c.execute("delete from appointments where lead_id=%s and attendance is null", (counted,))
    s4 = session(counted, 2)
    listed = items(counted)
    assert set(listed) == {s1, s2, s3} and s4 not in listed
    assert {entry["cycle"] for entry in listed.values()} == {f"appt:{s3}"}

    # TypeScript shows the next charge; SQL charges the last one. Same calendar.
    calendar = []
    for start in [date(2027, 1, 1), date(2027, 1, 31), date(2028, 2, 29)]:
        for unit, every, weekday, monthly_day in [
            ("days", 1, None, None), ("days", 15, None, None), ("weeks", 1, 1, None), ("weeks", 3, 7, None),
            ("months", 1, None, 31), ("months", 2, None, 1), ("months", 12, None, 29),
        ]:
            for ahead_days in [0, 1, 27, 59, 60, 365, 425]:
                day = start + timedelta(days=ahead_days)
                last = value("select plan_cycle_date(%s,%s,%s,%s,%s,%s)", (unit, every, weekday, monthly_day, start, day))
                rule = {"trigger_kind": "periodic", "scope": "all_open", "interval_count": every, "interval_unit": unit,
                        "weekday": weekday, "monthly_day": monthly_day, "due_offset_days": 0}
                calendar.append([rule, str(start), str(day), None if last is None else str(last)])
    script = """
    import { nextPlanCharge } from './src/config/payment-plan.ts';
    const cases = JSON.parse(await new Response(process.stdin).text());
    const next = (rule, startedOn, today) => nextPlanCharge(rule, { today, startedOn }).date;
    const after = (day) => new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    console.log(JSON.stringify(cases.filter(([rule, start, today, last]) => last === null
        ? next(rule, start, start) <= today
        : !(next(rule, start, last) === last && next(rule, start, after(last)) > today))));
    """
    mismatches = json.loads(subprocess.check_output(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", script], input=json.dumps(calendar).encode()))
    assert not mismatches, mismatches[:5]
    print("PASS: a charge for every trigger and unit;", len(calendar), "calendar cases match TypeScript")

    # Marking paid replaces the charge but preserves its old payable code.
    manual = patient(after_all)
    paid_one, still_due = session(manual, 3), session(manual, 1)
    old_charge = issue(manual, [paid_one, still_due])
    c.execute("update appointments set payment_status='pending' where id=%s", (paid_one,))
    def mark_paid(key, tenant=org, by=finance):
        return value("select mark_appointment_paid(%s,%s,%s,null)", (tenant, key, by))
    fails(lambda: mark_paid(paid_one, by=users['manager']), 'INVALID_PAYMENT_ACTOR')
    fails(lambda: mark_paid(paid_one, by=outsider), 'INVALID_PAYMENT_ACTOR')
    assert not mark_paid(paid_one, tenant=other, by=outsider)
    assert charge(old_charge)[0] == 'open' and not paid(paid_one)
    assert mark_paid(paid_one) and not mark_paid(paid_one)
    assert charge(old_charge)[0:2] == ('replaced', 14000) and charge(old_charge)[3] == 'appointment_paid'
    assert set(items(manual)) == {still_due}
    assert value("select rebuild_billing_charge(%s,%s,%s::uuid[],%s::uuid[],7000,%s,%s)",
                 (org, old_charge, list(items(manual)), [still_due], uuid4().hex[:25], PAYLOAD))
    new_charge = open_charges(manual)[0]
    assert confirm(old_charge) and paid(still_due)
    assert charge(new_charge)[0] == 'replaced'
    assert rows("select kind,appointment_id,amount_cents from monthly_billing_charge_reviews where charge_id=%s", (old_charge,)) == [('old_code_excess', paid_one, 7000)]

    solo = patient(after_all)
    solo_appt = session(solo, 1)
    solo_charge = issue(solo, [solo_appt])
    c.execute("update appointments set payment_status='pending' where id=%s", (solo_appt,))
    assert mark_paid(solo_appt) and charge(solo_charge)[0] == 'replaced'
    assert not items(solo) and not open_charges(solo)
    def bank_request(lead, appointment):
        return value("""insert into monthly_billing_pix_requests(organization_id,patient_id,patient_name,starts_on,
            from_at,before_at,due_on,amount_cents,appointment_ids,appointment_snapshot,recipient_profile_id,recipient_snapshot,created_by)
            select organization_id,lead_id,'Synthetic','2020-01-01',current_date-30,current_date+1,current_date,7000,array[id],
            jsonb_build_array(jsonb_build_object('appointmentId',id,'startsAt',starts_at,'serviceName',service_name,
                'professionalName',professional_name,'amountCents',7000,'coverageLabel','Plano')),
            'testprofile','{"key":"fixture","city":"TEST","name":"TEST"}',%s from appointments where id=%s returning id""",
            (finance, appointment))
    waiting_patient = patient(after_all)
    waiting_appointment = session(waiting_patient, 1)
    waiting_request = bank_request(waiting_patient, waiting_appointment)
    c.execute("update appointments set payment_status='pending' where id=%s", (waiting_appointment,))
    assert mark_paid(waiting_appointment)
    assert value("select status from monthly_billing_pix_requests where id=%s", (waiting_request,)) == 'cancelled'
    fails(lambda: value("select register_monthly_billing_bank_pix(%s,%s,%s,%s,%s)",
                        (org, waiting_request, uuid4().hex[:25], PAYLOAD, finance)), 'MONTHLY_BANK_PIX_REQUEST_NOT_OPEN')
    bank_patient = patient(after_all)
    bank_appt = session(bank_patient, 1)
    bank_req = bank_request(bank_patient, bank_appt)
    bank_charge = value("select register_monthly_billing_bank_pix(%s,%s,%s,%s,%s)",
                        (org, bank_req, uuid4().hex[:25], PAYLOAD, finance))
    c.execute("update monthly_billing_charges set whatsapp_notification_status='sending' where id=%s", (bank_charge,))
    assert not value("select begin_monthly_billing_pix_manual_delivery(%s,%s,%s,%s,false)", (org, bank_req, bank_charge, finance))
    c.execute("update monthly_billing_charges set whatsapp_notification_status='not_queued' where id=%s", (bank_charge,))
    assert value("select begin_monthly_billing_pix_manual_delivery(%s,%s,%s,%s,false)", (org, bank_req, bank_charge, finance))
    assert value("select whatsapp_notification_status='needs_review' and whatsapp_notification_detail='manual_link_pending' from monthly_billing_charges where id=%s", (bank_charge,))
    fails(lambda: value("select cancel_bank_manual_delivery(%s,%s,%s)", (org, bank_charge, users['manager'])), 'BILLING_ACTOR_NOT_ALLOWED')
    assert value("select cancel_bank_manual_delivery(%s,%s,%s)", (org, bank_charge, finance))
    assert not value("select cancel_bank_manual_delivery(%s,%s,%s)", (org, bank_charge, finance))
    assert value("select status from monthly_billing_pix_requests where id=%s", (bank_req,)) == 'needs_review'
    assert not value("select begin_monthly_billing_pix_manual_delivery(%s,%s,%s,%s,false)", (org, bank_req, bank_charge, finance))
    assert value("select begin_monthly_billing_pix_manual_delivery(%s,%s,%s,%s,true)", (org, bank_req, bank_charge, finance))
    assert value("select confirm_monthly_billing_pix_manual_delivery(%s,%s,%s)", (org, bank_charge, finance))
    assert value("select whatsapp_notification_status='sent_manual' and status='open' from monthly_billing_charges where id=%s", (bank_charge,))
    c.execute("update appointments set payment_status='pending' where id=%s", (bank_appt,))
    assert mark_paid(bank_appt) and charge(bank_charge)[0] == 'replaced'
    assert value("select status from monthly_billing_pix_requests where id=%s", (bank_req,)) == 'cancelled'
    assert not value("select rebuild_billing_charge(%s,%s,%s::uuid[],%s::uuid[],7000,%s,%s)",
                     (org, bank_charge, [bank_appt], [bank_appt], uuid4().hex[:25], PAYLOAD))
    print('PASS: marking paid replaces charges, rebuilds remaining items and preserves old Pix review')

    # Deselection: the rest stays open; only the selected need a price.
    part = patient(after_all)
    x, y = session(part, 3), session(part, 2)
    unpriced = session(part, 1, priced=False)
    listed = list(items(part))
    fails(lambda: issue(part, [x, unpriced]), "MONTHLY_BILLING_PRICE_REQUIRES_REVIEW")
    fails(lambda: issue(part, [x], listed=[x, y]), "MONTHLY_BILLING_BALANCE_CHANGED")
    fails(lambda: issue(part, [x], total=6999), "MONTHLY_BILLING_BALANCE_CHANGED")
    fails(lambda: issue(part, [x, ahead]), "MONTHLY_BILLING_BALANCE_CHANGED")
    partial = issue(part, [x], listed=listed)
    assert c.execute("""select chargeable_open_count,charged_count,cardinality(excluded_appointment_ids),
        cardinality(double_active_appointment_ids) from monthly_billing_cycle_records where charge_id=%s""",
                     (partial,)).fetchone() == (3, 1, 2, 0)

    # A new charge with sessions of the open one replaces it and keeps its code.
    price(unpriced, part)
    fails(lambda: issue(part, [x, y, unpriced]), "MONTHLY_BILLING_EXISTING_PIX_OPEN")
    full = issue(part, [x, y, unpriced], replaces=[partial])
    assert charge(partial)[0] == "replaced" and charge(partial)[3:6] == ("new_charge", full, PAYLOAD)
    assert open_charges(part) == [full]

    # Paying the old code settles only its sessions; the open charge is replaced.
    fails(lambda: confirm(partial, by=users["manager"]), "BILLING_ACTOR_NOT_ALLOWED")
    assert confirm(partial)
    assert paid(x) and not paid(y) and not paid(unpriced)
    assert charge(partial)[0] == "paid" and charge(full)[0] == "replaced" and charge(full)[3] == "old_code_paid"
    assert set(items(part)) == {y, unpriced}
    fails(lambda: confirm(partial), "MONTHLY_BILLING_PIX_NOT_OPEN")
    # The replaced code is then paid too: what was already paid goes to finance.
    rebuilt = issue(part, [y])
    assert confirm(full) and paid(y) and paid(unpriced)
    assert rows("select kind,appointment_id,amount_cents from monthly_billing_charge_reviews where charge_id=%s", (full,)) == [
        ("old_code_excess", x, 7000)]
    assert charge(rebuilt)[0] == "replaced"

    # No appointment in two active charges, even by direct write.
    two = patient(after_all)
    z = session(two, 1)
    only = issue(two, [z])
    fails(lambda: c.execute(
        """insert into monthly_billing_charges(organization_id,patient_id,starts_on,from_at,before_at,due_on,amount_cents,
         appointment_ids,pix_txid,pix_payload,created_by) select organization_id,patient_id,starts_on,from_at,before_at,due_on,
         amount_cents,appointment_ids,'DOUBLE',pix_payload,created_by from monthly_billing_charges where id=%s""", (only,)),
          "monthly_billing_active_appointments_pkey")

    # Undone attendance: unpaid is replaced and the rest is offered again; paid goes to review.
    undo = patient(after_all)
    u1, u2 = session(undo, 2), session(undo, 1)
    unpaid = issue(undo, [u1, u2])
    mark(u2, None)
    assert charge(unpaid)[0] == "replaced" and charge(unpaid)[3] == "appointment_no_longer_chargeable"
    assert set(items(undo)) == {u1}, "the undone consultation is left out and does not hold the rest"
    def rebuild(old, ids, tenant=org):
        return value("select rebuild_billing_charge(%s,%s,%s::uuid[],%s::uuid[],%s,%s,%s)",
                     (tenant, old, list(items(undo)), list(ids), 7000 * len(ids), uuid4().hex[:25], PAYLOAD))

    assert not rebuild(unpaid, [u1], tenant=other)
    fails(lambda: rebuild(unpaid, [u1, uuid4()]), "MONTHLY_BILLING_BALANCE_CHANGED")
    assert rebuild(unpaid, [u1])
    assert not rebuild(unpaid, [u1]), "rebuilt once"
    rebuilt = open_charges(undo)[0]
    assert charge(unpaid)[4] == rebuilt and charge(rebuilt)[:2] == ("open", 7000)
    mark(u2, "attended")
    settled = issue(undo, [u1, u2], replaces=[rebuilt])
    assert confirm(settled)
    mark(u1, None)
    assert charge(settled)[0] == "paid" and paid(u1)
    assert rows("select kind,amount_cents from monthly_billing_charge_reviews where appointment_id=%s", (u1,)) == [
        ("paid_attendance_undone", 7000)]
    review = value("select id from monthly_billing_charge_reviews where appointment_id=%s", (u1,))
    fails(lambda: value("select resolve_billing_charge_review(%s,%s,%s)", (org, review, users["vendedor"])), "BILLING_ACTOR_NOT_ALLOWED")
    assert not value("select resolve_billing_charge_review(%s,%s,%s)", (other, review, outsider))
    assert value("select resolve_billing_charge_review(%s,%s,%s)", (org, review, finance))

    # Settlement without Pix, for the selected sessions only.
    cash = patient(after_all)
    m1, m2 = session(cash, 2), session(cash, 1)

    def settle(ids, by=finance, tenant=org):
        return value("select confirm_monthly_billing_paid(%s,%s,%s::uuid[],%s::uuid[],%s,%s)",
                     (tenant, cash, list(items(cash)), ids, 7000 * len(ids), by))

    fails(lambda: settle([m1], by=users["manager"]), "BILLING_ACTOR_NOT_ALLOWED")
    assert settle([m1]) and paid(m1) and not paid(m2)
    assert set(items(cash)) == {m2}

    # Concurrent issuance produces one charge.
    def assert_blocked(second):
        for _ in range(100):
            if value("select pg_backend_pid()=any(pg_blocking_pids(%s))", (second.info.backend_pid,)):
                return
            c.execute("select pg_sleep(0.01)")
        raise AssertionError("competing issuance did not wait")

    for same in (True, False):
        race = patient(after_all)
        r1, r2 = session(race, 2), session(race, 1)
        listed = [r1, r2]
        with connect() as second, ThreadPoolExecutor(1) as pool:
            second.execute("set role service_role")
            with c.transaction():
                winner = issue(race, listed, listed=listed)
                pending = pool.submit(issue, race, listed if same else [r2], listed=listed, conn=second)
                assert_blocked(second)
            if same:
                assert pending.result() == winner
            else:
                fails(pending.result, "MONTHLY_BILLING_EXISTING_PIX_OPEN")
        assert open_charges(race) == [winner]

    # Other organizations and roles are refused.
    guarded = patient(after_all)
    g = session(guarded, 1)
    fails(lambda: issue(guarded, [g], by=users["manager"]), "BILLING_ACTOR_NOT_ALLOWED")
    fails(lambda: issue(guarded, [g], by=users["vendedor"]), "BILLING_ACTOR_NOT_ALLOWED")
    fails(lambda: issue(guarded, [g], by=outsider), "BILLING_ACTOR_NOT_ALLOWED")
    fails(lambda: issue(guarded, [g], by=outsider, tenant=other, listed=[g]), "MONTHLY_BILLING_PATIENT_CHANGED")
    assert items(guarded, tenant=other) == {}
    assert not rows("select 1 from list_plan_charge_items(%s,%s,10)", (other, guarded))
    mine = issue(guarded, [g])
    fails(lambda: confirm(mine, by=outsider, tenant=other), "MONTHLY_BILLING_PIX_NOT_OPEN")
    c.execute("reset role")
    for role in ["anon", "authenticated"]:
        assert not value(
            """select exists (select from pg_proc where pronamespace='public'::regnamespace
             and proname in ('billing_actor_authorize','plan_cycle_date','plan_month_day','plan_charge_items','list_plan_charge_items',
             'lock_plan_balance','replace_billing_charge','issue_plan_charge','create_monthly_billing_pix_charge',
             'create_automatic_monthly_billing_pix_charge','confirm_monthly_billing_paid','confirm_monthly_billing_pix_charge',
             'resolve_billing_charge_review','track_active_charge_appointments','reconcile_charges_after_appointment_change')
             and has_function_privilege(%s,oid,'execute'))""",
            (role,),
        )
        for table in ["monthly_billing_active_appointments", "monthly_billing_cycle_records", "monthly_billing_charge_reviews"]:
            assert not value("select has_table_privilege(%s,%s,'SELECT,INSERT,UPDATE,DELETE')", (role, f"public.{table}"))
    print("PASS: deselection, replacement, old code, undone attendance, one charge under concurrency, refusals")

    # Automatic issuance: off by default, then the same for every plan, once per cycle, never replacing.
    c.execute("set role service_role")

    def automatic(lead, key):
        due = [appointment for appointment, entry in items(lead).items() if entry["auto"] == key and entry["selectable"]]
        return value(
            "select create_automatic_monthly_billing_pix_charge(%s,%s,%s,%s::uuid[],%s,%s,%s,'fixture','TEST','TEST')",
            (org, lead, key, due, 7000 * len(due), uuid4().hex[:25], PAYLOAD),
        )

    auto_patients = []
    for policy_id, started, build in [
        (after_all, 0, lambda lead: session(lead, 1)),
        (plan("after_session", "triggering_appointment"), 0, lambda lead: session(lead, 1)),
        (booker_plan, 0, lambda lead: booking(lead)),
        (by_days, 20, lambda lead: session(lead, 10)),
        (month_plan, 70, lambda lead: session(lead, 45)),
        (plan("periodic", every=1, unit="consultations"), 5, lambda lead: session(lead, 1)),
    ]:
        lead = patient(policy_id, started)
        build(lead)
        auto_patients.append((lead, next(iter(items(lead).values()))["auto"]))
    fails(lambda: automatic(*auto_patients[0]), "MONTHLY_BILLING_AUTOMATION_DISABLED_OR_START_CHANGED")
    c.execute("reset role")
    c.execute("""update app_settings set value=jsonb_set(value,'{monthlyBilling,automaticPixIssuanceEnabled}','true')
        where organization_id=%s and key='payment_policy'""", (org,))
    c.execute("set role service_role")
    for lead, key in auto_patients:
        assert automatic(lead, key), key
        assert not automatic(lead, key)
        assert value("select count(*) from monthly_billing_charges where patient_id=%s and created_via='automatic'", (lead,)) == 1
    # A late cancellation previously charged under a single-appointment plan
    # stays available to finance, but must not start a second automatic cycle.
    cancelled_lead = patient(booker_plan)
    cancelled_slot = booking(cancelled_lead, hours=2)
    previous_charge = issue(cancelled_lead, [cancelled_slot])
    assert cancel(cancelled_slot, cancelled_lead, True)["charged"]
    value("select replace_billing_charge(%s,%s,'new_charge',%s)", (org, previous_charge, finance))
    cancelled_item = items(cancelled_lead, "clock_timestamp() + interval '3 hours'")[cancelled_slot]
    assert cancelled_item['selectable'] and cancelled_item['auto'] is None
    # WhatsApp notice: every plan's charge starts unqueued, takes the same authorization,
    # and a queued notice ends when its charge is replaced.
    def consent(lead, by=finance, tenant=org):
        value("select set_patient_whatsapp_consent(%s,%s,%s,true,'5511988887777')", (tenant, by, lead))

    manual_lead = patient(after_all)
    manual_slot = session(manual_lead, 1)
    manual_charge = issue(manual_lead, [manual_slot])
    begin_manual = lambda actor=finance, tenant=org: value("select begin_charge_manual_delivery(%s,%s,%s,'5511988887777',false)", (tenant, manual_charge, actor))
    resolve_manual = lambda sent, actor=finance, tenant=org: value("select resolve_charge_manual_delivery(%s,%s,%s,%s)", (tenant, manual_charge, actor, sent))
    assert not begin_manual()  # no patient consent
    consent(manual_lead)
    fails(lambda: begin_manual(users['manager']), 'BILLING_ACTOR_NOT_ALLOWED')
    assert not begin_manual(outsider, other)
    assert begin_manual() and not begin_manual()
    assert value("select whatsapp_notification_detail from monthly_billing_charges where id=%s", (manual_charge,)) == 'manual_link_pending'
    assert resolve_manual(False) and not resolve_manual(False)
    assert begin_manual() and resolve_manual(True) and not begin_manual()
    assert value("select status='open' and whatsapp_notification_status='sent_manual' from monthly_billing_charges where id=%s", (manual_charge,))
    assert value("select count(*) from monthly_billing_manual_deliveries where charge_id=%s and outcome='confirmed_not_sent'", (manual_charge,)) == 1
    assert value("select count(*) from monthly_billing_manual_deliveries where charge_id=%s and outcome='confirmed_sent'", (manual_charge,)) == 1
    concurrent_lead = patient(after_all)
    concurrent_charge = issue(concurrent_lead, [session(concurrent_lead, 1)])
    consent(concurrent_lead)
    def claim_manual():
        with connect() as connection:
            connection.execute('set role service_role')
            return connection.execute("select begin_charge_manual_delivery(%s,%s,%s,'5511988887777',false)", (org, concurrent_charge, finance)).fetchone()[0]
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: claim_manual(), range(2))) == [False, True]
    for role in ['anon', 'authenticated']:
        assert not value("select has_function_privilege(%s,'public.begin_charge_manual_delivery(uuid,uuid,uuid,text,boolean)','EXECUTE')", (role,))
        assert not value("select has_table_privilege(%s,'public.monthly_billing_manual_deliveries','SELECT')", (role,))

    for lead, _ in auto_patients:
        open_charge = open_charges(lead)[0]
        assert value("select whatsapp_notification_status from monthly_billing_charges where id=%s", (open_charge,)) == "not_queued"
        for role in ["manager", "vendedor"]:
            fails(lambda: consent(lead, users[role]), "PAYMENT_POLICY_FORBIDDEN")
        fails(lambda: consent(lead, outsider), "PAYMENT_POLICY_FORBIDDEN")
        fails(lambda: consent(lead, outsider, other), "foreign key")
        consent(lead)
        with c.transaction(force_rollback=True):
            c.execute("update monthly_billing_charges set whatsapp_notification_status='pending' where id=%s", (open_charge,))
            value("select replace_billing_charge(%s,%s,'new_charge',%s)", (org, open_charge, finance))
            assert value("""select status='replaced' and whatsapp_notification_status='suppressed'
                from monthly_billing_charges where id=%s""", (open_charge,))

    # A rebuilt automatic charge stays automatic.
    pair = patient(after_all)
    p1, p2 = session(pair, 2), session(pair, 1)
    assert automatic(pair, f"appt:{p2}")
    first_charge = open_charges(pair)[0]
    mark(p1, None)
    assert value("select rebuild_billing_charge(%s,%s,%s::uuid[],%s::uuid[],7000,%s,%s)",
                 (org, first_charge, list(items(pair)), [p2], uuid4().hex[:25], PAYLOAD))
    assert charge(open_charges(pair)[0])[6] == "automatic"

    lead, _ = auto_patients[0]
    later = session(lead, 0)
    fails(lambda: automatic(lead, f"appt:{later}"), "MONTHLY_BILLING_EXISTING_PIX_OPEN")

    # Before plans are activated, the legacy monthly text charges as before and nothing else does.
    c.execute("reset role")
    legacy_org = uuid4()
    legacy_admin = uuid4()
    c.execute("insert into auth.users(id) values (%s)", (legacy_admin,))
    c.execute("""insert into profiles(id,organization_id,role,status) values(%s,%s,'admin','active')
        on conflict(id) do update set organization_id=excluded.organization_id,role='admin',status='active'""",
              (legacy_admin, legacy_org))
    c.execute("insert into app_settings(organization_id,key,value) values (%s,'scheduling',%s),(%s,'payment_policy',%s)",
              (legacy_org, Jsonb(settings), legacy_org, Jsonb(policy)))
    legacy = {}
    for method in ["Mensal", "No agendamento"]:
        legacy[method] = uuid4()
        c.execute("insert into leads(id,organization_id,company,contact_name,payment_method) values(%s,%s,'Synthetic','Old',%s)",
                  (legacy[method], legacy_org, method))
        c.execute(
            """insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
             professional_id,professional_name,starts_at,ends_at,booked_by_type,attendance)
             values (%s,%s,%s,'crm',%s,'s','Test','p','Test',now()-interval '2 hours',now()-interval '1 hour','user','attended')""",
            (uuid4(), legacy_org, legacy[method], method))
    listed = rows("select patient_id,charge_on,due_on from plan_charge_items(%s,null,clock_timestamp())", (legacy_org,))
    assert [row[0] for row in listed] == [legacy["Mensal"]]
    assert listed[0][1] == today and listed[0][2].day == 5 and listed[0][2] >= today
    # A delayed legacy automatic run must retain this month's due day; the
    # manual preview continues to offer the next due day as before.
    if today.day > 1:
        legacy_slot = value("select id from appointments where organization_id=%s and lead_id=%s", (legacy_org, legacy['Mensal']))
        c.execute("insert into patient_monthly_due_preferences(organization_id,lead_id,monthly_due_day) values(%s,%s,1)",
                  (legacy_org, legacy['Mensal']))
        value("select record_appointment_price_snapshot(%s,%s,%s,null,'s','plan','p','Plano',7000,7000,%s,%s)",
              (legacy_org, legacy_slot, legacy['Mensal'], legacy_admin, Jsonb(settings)))
        c.execute("update app_settings set value=jsonb_set(value,'{monthlyBilling,automaticPixIssuanceEnabled}','true') where organization_id=%s and key='payment_policy'", (legacy_org,))
        cycle = f'date:{today.replace(day=1)}'
        assert value("select create_automatic_monthly_billing_pix_charge(%s,%s,%s,%s::uuid[],7000,%s,%s,'fixture','TEST','TEST')",
                     (legacy_org, legacy['Mensal'], cycle, [legacy_slot], uuid4().hex[:25], PAYLOAD))
        assert value("select due_on from monthly_billing_charges where organization_id=%s and patient_id=%s", (legacy_org, legacy['Mensal'])) == today.replace(day=1)
    print("PASS: automatic issuance for every plan, once per cycle; legacy monthly before activation")
