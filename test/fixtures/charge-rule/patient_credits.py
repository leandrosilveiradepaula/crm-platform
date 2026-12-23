"""Patient credit migration tests, using only replay.py's disposable database."""

from uuid import uuid4

import psycopg


class Fixture:
    def __init__(self, conn):
        self.c = conn
        self.org, self.other, self.admin, self.finance, self.manager, self.patient = [uuid4() for _ in range(6)]
        self.old, self.new = uuid4(), uuid4()

    def seed(self):
        c = self.c
        for user, role in [(self.admin, 'admin'), (self.finance, 'finance'), (self.manager, 'manager')]:
            c.execute('insert into auth.users(id) values (%s)', (user,))
            c.execute("insert into profiles(id,organization_id,role,status) values (%s,%s,%s,'active') on conflict(id) do update set organization_id=excluded.organization_id,role=excluded.role,status='active'", (user, self.org, role))
        c.execute("insert into leads(id,organization_id,company,contact_name) values (%s,%s,'Synthetic','Credit')", (self.patient, self.org))
        for appointment in (self.old, self.new):
            c.execute("""insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
                professional_id,professional_name,starts_at,ends_at,booked_by_type)
                values (%s,%s,%s,'crm',%s,'s','Test',%s,'Test',now()+interval '2 days',now()+interval '2 days 1 hour','user')""",
                (appointment, self.org, self.patient, str(appointment), str(appointment)))
        self.cancel(self.old)

    def cancel(self, appointment):
        self.c.execute("""update appointments set status='cancelled',cancelled_at=now(),cancelled_by_type='user',cancelled_by=%s,
            cancel_charged=false, payment_status='paid',paid_at=now(),paid_by=%s,paid_amount_cents=10000,
            paid_resolution='credit',resolution_cents=10000 where id=%s""", (self.admin, self.admin, appointment))

    def check(self, connect):
        c = self.c
        def lot(appointment):
            return c.execute('select id,status,available_cents from patient_credit_lots where source_appointment_id=%s', (appointment,)).fetchone()

        old_id, status, balance = lot(self.old)
        assert (status, balance) == ('review', 0)
        assert not c.execute("select has_table_privilege('authenticated','patient_credit_lots','select')").fetchone()[0]
        assert not c.execute("select has_function_privilege('anon','review_patient_credit(uuid,uuid,uuid,integer)','execute')").fetchone()[0]
        self.cancel(self.new)
        _, status, balance = lot(self.new)
        assert (status, balance) == ('available', 10000)
        c.execute('set role service_role')
        try:
            c.execute('select review_patient_credit(%s,%s,%s,%s)', (self.org, old_id, self.manager, 5000))
            raise AssertionError('manager could approve credit')
        except psycopg.Error as exc:
            assert 'BILLING_ACTOR_NOT_ALLOWED' in str(exc)
        try:
            c.execute('select review_patient_credit(%s,%s,%s,%s)', (self.other, old_id, self.finance, 5000))
            raise AssertionError('cross-tenant review was accepted')
        except psycopg.Error as exc:
            assert 'BILLING_ACTOR_NOT_ALLOWED' in str(exc)
        assert c.execute('select review_patient_credit(%s,%s,%s,%s)', (self.org, old_id, self.finance, 10001)).fetchone()[0] is False
        assert c.execute('select review_patient_credit(%s,%s,%s,%s)', (self.org, old_id, self.finance, 4500)).fetchone()[0] is True
        assert c.execute('select review_patient_credit(%s,%s,%s,%s)', (self.org, old_id, self.finance, 4500)).fetchone()[0] is False
        assert lot(self.old)[1:] == ('available', 4500)
        c.execute('reset role')
        with connect() as other:
            other.autocommit = False
            other.execute("select pg_advisory_xact_lock(hashtextextended('pix_ofx:' || %s::text, 0))", (self.org,))
            retry_appt = uuid4()
            c.execute("""insert into appointments(id,organization_id,lead_id,provider,external_id,service_id,service_name,
                professional_id,professional_name,starts_at,ends_at,booked_by_type)
                values (%s,%s,%s,'crm',%s,'s','Test',%s,'Test',now()+interval '2 days',now()+interval '2 days 1 hour','user')""",
                (retry_appt, self.org, self.patient, str(retry_appt), str(retry_appt)))
            try:
                self.cancel(retry_appt)
                raise AssertionError('contended capture_patient_credit should be retried')
            except psycopg.Error as exc:
                assert 'PATIENT_CREDIT_RETRY' in str(exc)
            other.rollback()
        self.cancel(retry_appt)
        assert lot(retry_appt)[1:] == ('available', 10000)
        c.execute('delete from appointments where id in (%s, %s)', (self.new, retry_appt))
        assert lot(self.new) is None and lot(retry_appt) is None
        charge = uuid4()
        c.execute("select set_config('crm.credit_issuer',%s,false)", (f'{self.org}:{self.patient}',))
        c.execute("""insert into monthly_billing_charges(id,organization_id,patient_id,starts_on,from_at,before_at,due_on,
            amount_cents,appointment_ids,pix_txid,pix_payload,created_by)
            values (%s,%s,%s,current_date,now()-interval '1 day',now(),current_date,2000,ARRAY[%s]::uuid[],%s,%s,%s)""",
            (charge, self.org, self.patient, self.old, uuid4().hex[:25], 'X' * 60, self.admin))
        c.execute("select set_config('crm.credit_issuer','',false)")
        assert c.execute('select reserve_patient_credit(%s,%s,%s,%s)', (self.org, self.patient, charge, 3000)).fetchone()[0] == 3000
        assert lot(self.old)[1:] == ('available', 1500)
        with connect() as other:
            other.autocommit = False
            other.execute("select pg_advisory_xact_lock(hashtextextended('pix_ofx:' || %s::text, 0))", (self.org,))
            try:
                c.execute("update monthly_billing_charges set status='replaced' where id=%s", (charge,))
                raise AssertionError('contended update should be retried')
            except psycopg.Error as exc:
                assert 'PATIENT_CREDIT_RETRY' in str(exc)
            other.rollback()
        c.execute("update monthly_billing_charges set status='replaced' where id=%s", (charge,))
        assert c.execute('select finish_patient_credit_reservation(%s,%s,false)', (self.org, charge)).fetchone()[0] == 0
        assert lot(self.old)[1:] == ('available', 4500)
        assert c.execute("select state from patient_credit_allocations where charge_id=%s", (charge,)).fetchone()[0] == 'released'
        other_charge = uuid4()
        c.execute("select set_config('crm.credit_issuer',%s,false)", (f'{self.org}:{self.patient}',))
        c.execute("""insert into monthly_billing_charges(id,organization_id,patient_id,starts_on,from_at,before_at,due_on,
            amount_cents,appointment_ids,pix_txid,pix_payload,created_by)
            values (%s,%s,%s,current_date,now()-interval '1 day',now(),current_date,2000,ARRAY[%s]::uuid[],%s,%s,%s)""",
            (other_charge, self.org, self.patient, self.old, uuid4().hex[:25], 'X' * 60, self.admin))
        c.execute("select set_config('crm.credit_issuer','',false)")
        assert c.execute('select reserve_patient_credit(%s,%s,%s,%s)', (self.org, self.patient, other_charge, 8000)).fetchone()[0] == 4500
        assert lot(self.old)[1:] == ('exhausted', 0)
        assert c.execute('select finish_patient_credit_reservation(%s,%s,true)', (self.org, other_charge)).fetchone()[0] == 4500
        assert c.execute('select finish_patient_credit_reservation(%s,%s,false)', (self.org, other_charge)).fetchone()[0] == 0
        assert lot(self.old)[1:] == ('exhausted', 0)
        print('PASS: historical credit review, tenant access, reservation and release')
