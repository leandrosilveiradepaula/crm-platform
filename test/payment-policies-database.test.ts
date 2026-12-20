import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// This isolated fixture exercises the policy SQL; it is not a full migration replay.
const org = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const admin = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const manager = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const finance = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const seller = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ids = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
let db: PGlite;

type Rule = [trigger: string, scope: string, count: number | null, unit: string | null, weekday: number | null, day: number | null, offset: number];
const monthlyRule = (day: number): Rule => ['periodic', 'all_open', 1, 'months', null, day, 0];
const bookingRule: Rule = ['booking', 'triggering_appointment', null, null, null, null, 0];
const save = (tenant: string, user: string, id: string | null, name: string, rule: Rule, active = true, confirmed: number | null = null) =>
    db.query<{ id: string }>('select save_payment_policy($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as id', [tenant, user, id, name, ...rule, active, confirmed]);
const policyId = async (key: string) => (await db.query<{ id: string }>('select id from payment_policies where organization_id=$1 and initial_key=$2', [org, key])).rows[0].id;
const day = async (lead: string, tenant = org) => (await db.query<{ day: number | null }>('select patient_monthly_policy_day($1,$2) as day', [tenant, lead])).rows[0].day;
beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create role anon; create role authenticated; create role service_role;
        create table public.profiles(id uuid, organization_id uuid, role text, status text, unique(id, organization_id));
        create table public.leads(id uuid, organization_id uuid, contact_name text, company text, payment_method text, unique(id, organization_id));
        create table public.patient_monthly_due_preferences(organization_id uuid, lead_id uuid, monthly_due_day numeric, whatsapp_billing_opt_in boolean, whatsapp_billing_opt_in_phone text, whatsapp_billing_consent_updated_at timestamptz, whatsapp_billing_consent_updated_by uuid, unique(organization_id, lead_id), foreign key(lead_id, organization_id) references leads(id, organization_id));
        create table public.appointments(id uuid, organization_id uuid, lead_id uuid, payment_status text, provider text, starts_at timestamptz, status text, attendance text, no_show_chargeable boolean, cancel_charged boolean, change_kind text, service_id text, service_name text, professional_name text);
        create table public.appointment_price_snapshots(organization_id uuid, appointment_id uuid, revision bigint, lead_id uuid, service_id text, amount_cents numeric, coverage_kind text, plan_id text, plan_name text);
        create table public.app_settings(organization_id uuid, key text, value jsonb);
        create function public.appointment_chargeable(text,text,boolean,text) returns boolean language sql immutable as $$ select $1 = 'confirmed' and $2 in ('attended','no_show') $$;
        create table public.monthly_billing_charges(organization_id uuid, patient_id uuid);
        create table public.monthly_billing_pix_requests(organization_id uuid, patient_id uuid);`);
    for (const file of ['20270109000000_platform_payment_policies.sql', '20270110000000_platform_payment_plans.sql']) {
        await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
    }
    await db.query("insert into profiles values ($1,$2,'admin','active'),($3,$2,'manager','active'),($4,$2,'finance','active'),($5,$2,'vendedor','active')", [admin, org, manager, finance, seller]);
    for (const [index, method] of ['Mensal', 'Ao final de cada consulta', 'No agendamento', 'outro texto'].entries()) {
        await db.query("insert into leads values ($1,$2,'Paciente','Sintético',$3)", [ids[index], org, method]);
    }
}, 60_000);
afterAll(async () => { await db.close(); });

describe('payment policy conversion and tenant authorization', () => {
    it('rolls back activation if a conversion insert is suppressed', async () => {
        await db.exec(`create function suppress_policy_assignment() returns trigger language plpgsql as $$ begin return null; end $$;
            create trigger suppress_policy_assignment before insert on patient_payment_policies for each row execute function suppress_policy_assignment();`);
        await expect(db.query('select activate_payment_policies($1,$2,$3::jsonb)', [org, admin, JSON.stringify({ monthly: 1, after_session: 1, booking: 1, unmatched: 1 })])).rejects.toThrow('PAYMENT_POLICY_CONVERSION_CHANGED');
        expect((await db.query('select * from payment_policy_activation where organization_id=$1', [org])).rows).toHaveLength(0);
        expect((await db.query('select * from payment_policies where organization_id=$1', [org])).rows).toHaveLength(0);
        await db.exec('drop trigger suppress_policy_assignment on patient_payment_policies; drop function suppress_policy_assignment();');
    });
    it('previews without changing patients and converts once with retained text', async () => {
        const expected = { monthly: 1, after_session: 1, booking: 1, unmatched: 1 };
        const before = await db.query('select payment_method from leads where organization_id=$1 order by id', [org]);
        expect((await db.query('select * from patient_payment_policies')).rows).toHaveLength(0);
        expect((await db.query('select * from preview_payment_policy_conversion($1,$2)', [org, admin])).rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ policy_key: 'unmatched', previous_method: 'outro texto', patient_count: 1 }),
        ]));
        await expect(db.query('select activate_payment_policies($1,$2,$3::jsonb)', [org, manager, JSON.stringify(expected)])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select activate_payment_policies($1,$2,$3::jsonb)', [org, admin, JSON.stringify({ ...expected, monthly: 0 })])).rejects.toThrow('PAYMENT_POLICY_PREVIEW_CHANGED');
        await db.query('select activate_payment_policies($1,$2,$3::jsonb)', [org, admin, JSON.stringify(expected)]);
        await db.query('select activate_payment_policies($1,$2,$3::jsonb)', [org, admin, JSON.stringify(expected)]);
        expect((await db.query('select * from payment_policies where organization_id=$1', [org])).rows).toHaveLength(3);
        expect((await db.query('select * from patient_payment_policies where organization_id=$1', [org])).rows).toHaveLength(3);
        expect((await db.query('select payment_method from leads where organization_id=$1 order by id', [org])).rows).toEqual(before.rows);
        expect((await db.query('select * from list_payment_policy_patients($1)', [org])).rows).toHaveLength(1);
    });
    it('blocks charges without a policy and preserves individual monthly day', async () => {
        await expect(db.query('insert into monthly_billing_charges values ($1,$2)', [org, ids[3]])).rejects.toThrow('PAYMENT_POLICY_REQUIRED');
        await expect(db.query('insert into monthly_billing_pix_requests values ($1,$2)', [org, ids[3]])).rejects.toThrow('PAYMENT_POLICY_REQUIRED');
        await expect(db.query('select set_patient_monthly_due_day($1,$2,$3,17)', [org, manager, ids[0]])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select set_patient_monthly_due_day($1,$2,$3,17)', [org, seller, ids[0]])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await db.query('select set_patient_monthly_due_day($1,$2,$3,17)', [org, finance, ids[0]]);
        expect((await db.query<{ day: number }>('select patient_monthly_policy_day($1,$2) as day', [org, ids[0]])).rows[0].day).toBe(17);
        expect((await db.query<{ day: number | null }>('select patient_monthly_policy_day($1,$2) as day', [other, ids[0]])).rows[0].day).toBeNull();
    });
    it('refuses non-admin changes, deactivation in use and cross-tenant assignment', async () => {
        const monthly = await policyId('monthly');
        await expect(save(org, manager, monthly, 'Mensal', monthlyRule(5), false)).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(save(org, finance, monthly, 'Mensal', monthlyRule(5))).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(save(org, admin, monthly, 'Mensal', monthlyRule(5), false)).rejects.toThrow('PAYMENT_POLICY_IN_USE');
        await expect(save(other, admin, monthly, 'Mensal', monthlyRule(5))).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [other, admin, ids[3], monthly])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, manager, ids[3], monthly])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, seller, ids[3], monthly])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select assign_patient_payment_policy($1,$2,$3,null)', [org, finance, ids[3]])).rejects.toThrow('PAYMENT_POLICY_REQUIRED');
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, ids[3], monthly]);
        await db.query('insert into monthly_billing_charges values ($1,$2)', [org, ids[3]]);
    });
    it('protects in-use rules and keeps appointments open on reassignment', async () => {
        const monthly = await policyId('monthly');
        for (const rule of [bookingRule, ['periodic', 'all_open', 2, 'months', null, 5, 0], ['periodic', 'all_open', 1, 'days', null, null, 0]] as Rule[]) {
            await expect(save(org, admin, monthly, 'Mensal', rule)).rejects.toThrow('PAYMENT_POLICY_IN_USE');
        }
        for (const rule of [monthlyRule(12), ['periodic', 'all_open', 1, 'months', null, 5, 3] as Rule]) {
            await expect(save(org, admin, monthly, 'Mensal', rule)).rejects.toThrow('PAYMENT_POLICY_DAY_CONFIRMATION_REQUIRED');
            await expect(save(org, admin, monthly, 'Mensal', rule, true, 1)).rejects.toThrow('PAYMENT_POLICY_DAY_CONFIRMATION_REQUIRED');
        }
        await save(org, admin, monthly, 'Mensal', monthlyRule(12), true, 2);
        expect(await day(ids[0])).toBe(17);
        expect(await day(ids[3])).toBe(12);
        await db.query("insert into appointments (id,organization_id,lead_id,payment_status,provider) values ('aaaaaaaa-0000-4000-8000-000000000001',$1,$2,'pending','crm')", [org, ids[0]]);
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, ids[0], await policyId('booking')]);
        expect((await db.query<{ payment_status: string }>('select payment_status from appointments where lead_id=$1', [ids[0]])).rows[0].payment_status).toBe('pending');
        await expect(db.query('insert into monthly_billing_charges values ($1,$2)', [org, ids[0]])).rejects.toThrow('PAYMENT_POLICY_REQUIRED');
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, ids[0], monthly]);
        expect((await db.query<{ allowed: boolean }>("select has_table_privilege('authenticated','payment_policies','select') as allowed")).rows[0].allowed).toBe(false);
        const unused = (await save(org, admin, null, 'Agendamento extra', bookingRule)).rows[0].id;
        await save(org, admin, unused, 'Agendamento extra', bookingRule, false);
        expect((await db.query<{ active: boolean }>('select active from payment_policies where id=$1', [unused])).rows[0].active).toBe(false);
        await save(org, admin, unused, 'Agendamento extra', bookingRule);
        expect((await db.query<{ active: boolean }>('select active from payment_policies where id=$1', [unused])).rows[0].active).toBe(true);
    });
    it('accepts every plan combination, charges none but the 1-month plan and rejects the rest', async () => {
        const patient = '00000000-0000-4000-8000-000000000020';
        await db.query("insert into leads values ($1,$2,'Combinações','Combinações',null)", [patient, org]);
        const accepted: Rule[] = [
            ['booking', 'all_open', null, null, null, null, 0], ['booking', 'triggering_appointment', null, null, null, null, 2],
            ['after_session', 'all_open', null, null, null, null, 0], ['after_session', 'triggering_appointment', null, null, null, null, 365],
            ['periodic', 'all_open', 15, 'days', null, null, 0], ['periodic', 'all_open', 2, 'weeks', 5, null, 1],
            ['periodic', 'all_open', 3, 'months', null, 31, 0], ['periodic', 'all_open', 1, 'months', null, 5, 1],
            ['periodic', 'all_open', 4, 'consultations', null, null, 0],
        ];
        for (const [index, rule] of accepted.entries()) {
            const id = (await save(org, admin, null, `Combinação ${index}`, rule)).rows[0].id;
            await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, patient, id]);
            expect(await day(patient), JSON.stringify(rule)).toBeNull();
            await expect(db.query('insert into monthly_billing_charges values ($1,$2)', [org, patient])).rejects.toThrow('PAYMENT_POLICY_REQUIRED');
            await expect(db.query('insert into monthly_billing_pix_requests values ($1,$2)', [org, patient])).rejects.toThrow('PAYMENT_POLICY_REQUIRED');
        }
        const rejected: Rule[] = [
            ['periodic', 'all_open', null, 'days', null, null, 0], ['periodic', 'all_open', 0, 'days', null, null, 0], ['periodic', 'all_open', 366, 'days', null, null, 0],
            ['periodic', 'all_open', 1, null, null, null, 0], ['periodic', 'all_open', 1, 'years', null, null, 0], ['periodic', 'all_open', 1, 'weeks', null, null, 0],
            ['periodic', 'all_open', 1, 'weeks', 8, null, 0], ['periodic', 'all_open', 1, 'months', null, null, 0], ['periodic', 'all_open', 1, 'months', 1, 5, 0],
            ['periodic', 'all_open', 1, 'days', 1, null, 0], ['periodic', 'all_open', 1, 'consultations', null, 5, 0],
            ['periodic', 'triggering_appointment', 1, 'months', null, 5, 0], ['booking', 'all_open', 1, 'months', null, 5, 0],
            ['after_session', 'all_open', null, null, 1, null, 0], ['after_session', 'all_open', null, null, null, null, -1],
            ['booking', 'all_open', null, null, null, null, 366], ['monthly', 'all_open', null, null, null, 5, 0], ['weekly', 'all_open', null, null, 1, null, 0],
        ];
        for (const rule of rejected) await expect(save(org, admin, null, 'Recusado', rule), JSON.stringify(rule)).rejects.toThrow('violates check constraint');
    });
    it('stores when the plan started and keeps it unless the plan changes', async () => {
        const started = async () => (await db.query<{ day: string }>('select started_on::text as day from patient_payment_policies where organization_id=$1 and lead_id=$2', [org, ids[3]])).rows[0].day;
        const today = (await db.query<{ day: string }>("select (now() at time zone 'America/Sao_Paulo')::date::text as day")).rows[0].day;
        expect(await started()).toBe(today);
        await db.query("alter table patient_payment_policies disable trigger set_patient_plan_start");
        await db.query("update patient_payment_policies set started_on='2026-01-02' where organization_id=$1 and lead_id=$2", [org, ids[3]]);
        await db.query("alter table patient_payment_policies enable trigger set_patient_plan_start");
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, ids[3], await policyId('monthly')]);
        expect(await started()).toBe('2026-01-02');
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, ids[3], await policyId('booking')]);
        expect(await started()).toBe(today);
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, ids[3], await policyId('monthly')]);
    });
    it('lets only admin and finance set the weekday, inside their organization', async () => {
        for (const user of [manager, seller]) await expect(db.query('select set_patient_plan_weekday($1,$2,$3,2)', [org, user, ids[1]])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select set_patient_plan_weekday($1,$2,$3,2)', [other, admin, ids[1]])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await expect(db.query('select set_patient_plan_weekday($1,$2,$3,8)', [org, admin, ids[1]])).rejects.toThrow('INVALID_PLAN_WEEKDAY');
        await db.query('select set_patient_plan_weekday($1,$2,$3,2)', [org, finance, ids[1]]);
        expect((await db.query<{ weekly_due_weekday: number }>('select weekly_due_weekday from patient_monthly_due_preferences where organization_id=$1 and lead_id=$2', [org, ids[1]])).rows[0].weekly_due_weekday).toBe(2);
        for (const name of ['set_patient_plan_weekday(uuid,uuid,uuid,integer)', 'patient_plan_chargeable_count(uuid,uuid)', 'organization_time_zone(uuid)']) {
            expect((await db.query<{ allowed: boolean }>("select has_function_privilege('authenticated',$1,'execute') as allowed", [name])).rows[0].allowed).toBe(false);
        }
    });
    it('counts only chargeable consultations since the plan started', async () => {
        const patient = '00000000-0000-4000-8000-000000000021';
        await db.query("insert into leads values ($1,$2,'Contagem','Contagem',null)", [patient, org]);
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, finance, patient, await policyId('after_session')]);
        // Before the plan, unmarked and unattended do not count; the fixture rule charges attended and no-show.
        for (const [index, [when, attendance, chargeableNoShow]] of ([
            ['-30 days', 'attended', null], ['0 seconds', 'attended', null], ['0 seconds', 'no_show', true], ['0 seconds', 'no_show', null], ['0 seconds', null, null], ['10 days', 'attended', null],
        ] as const).entries()) {
            await db.query(`insert into appointments(id,organization_id,lead_id,provider,status,starts_at,attendance,no_show_chargeable)
                values ($1,$2,$3,'crm','confirmed',now()+$4::interval,$5,$6)`, [`aaaaaaaa-0000-4000-8000-00000000002${index}`, org, patient, when, attendance, chargeableNoShow]);
        }
        expect((await db.query<{ total: number }>('select patient_plan_chargeable_count($1,$2) as total', [org, patient])).rows[0].total).toBe(2);
        expect((await db.query<{ total: number }>('select patient_plan_chargeable_count($1,$2) as total', [other, patient])).rows[0].total).toBe(0);
    });
    it('falls back to the default time zone when the configured one is invalid', async () => {
        await db.query("insert into app_settings values ($1,'scheduling','{\"timeZone\":\"Nowhere/City\"}'::jsonb)", [other]);
        expect((await db.query<{ zone: string }>('select organization_time_zone($1) as zone', [other])).rows[0].zone).toBe('America/Sao_Paulo');
        await db.query('delete from app_settings where organization_id=$1', [other]);
    });
    it('executes policy-aware preview and locked balance functions from the complete migration', async () => {
        const appt = 'aaaaaaaa-0000-4000-8000-000000000002';
        await db.query("insert into appointments(id,organization_id,lead_id,payment_status,provider,starts_at,status,attendance,service_id,service_name,professional_name) values ($1,$2,$3,'pending','crm','2026-11-01T12:00Z','confirmed','attended','s','Consulta','Profissional')", [appt, org, ids[0]]);
        await db.query("insert into appointment_price_snapshots values ($1,$2,1,$3,'s',15000,'particular',null,null)", [org, appt, ids[0]]);
        const rows = await db.query<{ appointment_id: string; payment_method: string; monthly_due_day: number }>('select * from list_monthly_billing_preview($1,$2,$3,100)', [org, '2026-01-01T00:00Z', '2027-01-01T00:00Z']);
        expect(rows.rows.find((row) => row.appointment_id === appt)).toMatchObject({ payment_method: 'Mensal', monthly_due_day: '17' });
        const locked = await db.query<{ ids: string[] }>('select lock_monthly_balance($1,$2,$3,$4,$5::uuid[],$6) as ids', [org, ids[0], '2026-01-01T00:00Z', '2027-01-01T00:00Z', [appt], 15000]);
        expect(locked.rows[0].ids).toEqual([appt]);
        await db.query("insert into app_settings values ($1,'payment_policy', '{\"monthlyBilling\":{\"startsOn\":\"2026-01-01\",\"automaticPixIssuanceEnabled\":false}}'::jsonb),($1,'scheduling','{}'::jsonb)", [org]);
        await expect(db.query('select create_automatic_monthly_billing_pix_charge($1,$2,$3,$4,$5,$6,$7::uuid[],$8,$9,$10,$11,$12,$13)', [org, ids[0], '2026-01-01', '2026-01-01T03:00Z', '2026-12-01T00:00Z', '2026-12-05', [appt], 15000, 'abc', 'x'.repeat(40), 'key', 'name', 'city'])).rejects.toThrow('MONTHLY_BILLING_AUTOMATION_DISABLED_OR_START_CHANGED');
    });
    it('excludes prospects without a CRM appointment and restricts due-day writes at the database', async () => {
        const prospect = '00000000-0000-4000-8000-000000000010';
        const patient = '00000000-0000-4000-8000-000000000011';
        await db.query("insert into leads values ($1,$3,'Prospect','Prospect',null),($2,$3,'Patient','Patient',null)", [prospect, patient, org]);
        await db.query("insert into appointments(id,organization_id,lead_id,provider) values ('aaaaaaaa-0000-4000-8000-000000000010',$1,$2,'crm')", [org, patient]);
        const listed = await db.query<{ lead_id: string }>('select * from list_payment_policy_patients($1)', [org]);
        expect(listed.rows.map((row) => row.lead_id)).toContain(patient);
        expect(listed.rows.map((row) => row.lead_id)).not.toContain(prospect);
        expect((await db.query<{ allowed: boolean }>("select has_column_privilege('service_role','patient_monthly_due_preferences','monthly_due_day','UPDATE') as allowed")).rows[0].allowed).toBe(false);
        const def = (await db.query<{ body: string }>("select pg_get_functiondef('public.lock_monthly_balance(uuid,uuid,timestamptz,timestamptz,uuid[],numeric)'::regprocedure) as body")).rows[0].body;
        expect(def.indexOf('pg_advisory_xact_lock')).toBeLessThan(def.indexOf('FOR UPDATE'));
    });
});
