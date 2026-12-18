import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// This isolated fixture exercises the policy SQL; it is not a full migration replay.
const org = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const admin = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const manager = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ids = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
let db: PGlite;
beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create role anon; create role authenticated; create role service_role;
        create table public.profiles(id uuid, organization_id uuid, role text, status text, unique(id, organization_id));
        create table public.leads(id uuid, organization_id uuid, contact_name text, company text, payment_method text, unique(id, organization_id));
        create table public.patient_monthly_due_preferences(organization_id uuid, lead_id uuid, monthly_due_day numeric);
        create table public.appointments(id uuid, organization_id uuid, lead_id uuid, payment_status text);
        create table public.monthly_billing_charges(organization_id uuid, patient_id uuid);
        create table public.monthly_billing_pix_requests(organization_id uuid, patient_id uuid);`);
    const migration = readFileSync('supabase/migrations/20270109000000_platform_payment_policies.sql', 'utf8');
    await db.exec(migration.split('-- Apply policy-aware eligibility')[0]);
    await db.query("insert into profiles values ($1,$2,'admin','active'),($3,$2,'manager','active')", [admin, org, manager]);
    for (const [index, method] of ['Mensal', 'Ao final de cada consulta', 'No agendamento', 'outro texto'].entries()) {
        await db.query("insert into leads values ($1,$2,'Paciente','Sintético',$3)", [ids[index], org, method]);
    }
}, 60_000);
afterAll(async () => { await db.close(); });

describe('payment policy conversion and tenant authorization', () => {
    it('previews without changing patients and converts once with retained text', async () => {
        const expected = { monthly: 1, after_session: 1, booking: 1, unmatched: 1 };
        const before = await db.query('select payment_method from leads where organization_id=$1 order by id', [org]);
        expect((await db.query('select * from patient_payment_policies')).rows).toHaveLength(0);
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
        await db.query('insert into patient_monthly_due_preferences values ($1,$2,17)', [org, ids[0]]);
        expect((await db.query<{ day: number }>('select patient_monthly_policy_day($1,$2) as day', [org, ids[0]])).rows[0].day).toBe(17);
        expect((await db.query<{ day: number | null }>('select patient_monthly_policy_day($1,$2) as day', [other, ids[0]])).rows[0].day).toBeNull();
    });
    it('refuses non-admin changes, deactivation in use and cross-tenant assignment', async () => {
        const row = (await db.query<{ id: string }>("select id from payment_policies where organization_id=$1 and initial_key='monthly'", [org])).rows[0];
        const args = [org, manager, row.id, 'Mensal', 'monthly', 'all_open', null, 5, false];
        await expect(db.query('select save_payment_policy($1,$2,$3,$4,$5,$6,$7,$8,$9)', args)).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        args[1] = admin;
        await expect(db.query('select save_payment_policy($1,$2,$3,$4,$5,$6,$7,$8,$9)', args)).rejects.toThrow('PAYMENT_POLICY_IN_USE');
        await expect(db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [other, admin, ids[3], row.id])).rejects.toThrow('PAYMENT_POLICY_FORBIDDEN');
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, manager, ids[3], row.id]);
        await db.query('insert into monthly_billing_charges values ($1,$2)', [org, ids[3]]);
    });
    it('stores a weekly day, keeps appointments open when changing policy, and deactivates only when unused', async () => {
        const created = await db.query<{ id: string }>('select save_payment_policy($1,$2,null,$3,$4,$5,$6,null,true) as id', [org, admin, 'Semanal', 'weekly', 'all_open', 1]);
        const weekly = created.rows[0].id;
        expect((await db.query<{ weekday: number }>('select weekday from payment_policies where id=$1', [weekly])).rows[0].weekday).toBe(1);
        await db.query("insert into appointments values ('aaaaaaaa-0000-4000-8000-000000000001',$1,$2,'pending')", [org, ids[0]]);
        await db.query('select assign_patient_payment_policy($1,$2,$3,$4)', [org, manager, ids[0], weekly]);
        expect((await db.query<{ payment_status: string }>('select payment_status from appointments where lead_id=$1', [ids[0]])).rows[0].payment_status).toBe('pending');
        await expect(db.query('insert into monthly_billing_charges values ($1,$2)', [org, ids[0]])).rejects.toThrow('PAYMENT_POLICY_REQUIRED');
        await expect(db.query('select save_payment_policy($1,$2,$3,$4,$5,$6,$7,null,false)', [org, admin, weekly, 'Semanal', 'weekly', 'all_open', 1])).rejects.toThrow('PAYMENT_POLICY_IN_USE');
        await db.query('select assign_patient_payment_policy($1,$2,$3,null)', [org, manager, ids[0]]);
        await db.query('select save_payment_policy($1,$2,$3,$4,$5,$6,$7,null,false)', [org, admin, weekly, 'Semanal', 'weekly', 'all_open', 1]);
        expect((await db.query<{ active: boolean }>('select active from payment_policies where id=$1', [weekly])).rows[0].active).toBe(false);
        expect((await db.query<{ allowed: boolean }>("select has_table_privilege('authenticated','payment_policies','select') as allowed")).rows[0].allowed).toBe(false);
    });
});
