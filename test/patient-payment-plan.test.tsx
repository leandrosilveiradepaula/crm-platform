import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    tables: {} as Record<string, unknown[]>, rpc: {} as Record<string, unknown>, filters: [] as [string, string, unknown][], role: 'admin', weekdays: [] as unknown[],
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: async (permission: string) => {
    const permissions: Record<string, string[]> = { admin: ['billing:confirm', 'leads:edit'], finance: ['billing:confirm', 'billing:view'], manager: ['leads:edit'], vendedor: ['leads:edit'], nobody: [] };
    if (!permissions[fixture.role]?.includes(permission)) throw new Error('Forbidden');
    return { organizationId: 'org', userId: 'actor' };
} }));
vi.mock('@/lib/admin-audit', () => ({ requireAuditedAdminAction: async () => ({ organizationId: 'org', userId: 'actor' }) }));
// Only rows matching every filter come back, so a missing tenant filter would show another organization's data.
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: unknown) => { if (name === 'set_patient_plan_weekday') fixture.weekdays.push(args); return { data: fixture.rpc[name] ?? null, error: null }; },
    from: (table: string) => {
        const filters: [string, unknown][] = [];
        const rows = () => (fixture.tables[table] ?? []).filter((row) => filters.every(([column, value]) => (row as Record<string, unknown>)[column] === value));
        const query = {
            select: () => query,
            eq: (column: string, value: unknown) => { filters.push([column, value]); fixture.filters.push([table, column, value]); return query; },
            order: async () => ({ data: rows(), error: null }),
            maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        };
        return query;
    },
}) }));

import { PaymentPolicyService } from '../src/services/PaymentPolicyService';
import { getPatientPaymentPolicy } from '../src/app/(dashboard)/settings/payment-policy-actions';
import { savePlanWeekday } from '../src/app/(dashboard)/leads/payment-preference-actions';
import { PatientPlanSection, type PatientPlanState } from '../src/components/leads/PatientPaymentPolicy';

const now = Date.parse('2027-01-01T12:00:00Z');
const weekly = { organization_id: 'org', id: 'weekly', name: 'Semanal', trigger_kind: 'periodic', scope: 'all_open', interval_count: 1, interval_unit: 'weeks', weekday: 3, monthly_day: null, due_offset_days: 2, active: true };
const record = (state: PatientPlanState) => renderToStaticMarkup(<PatientPlanSection leadId="lead" state={state} showDueDay showWhatsApp onChanged={() => {}} />);
const load = async (leadId = 'lead') => ({ ...await PaymentPolicyService.patientPlan('org', leadId, now), canAssign: true });

beforeEach(() => {
    fixture.role = 'admin'; fixture.filters = []; fixture.weekdays = [];
    fixture.rpc = { organization_time_zone: 'America/Sao_Paulo', patient_plan_chargeable_count: 3 };
    fixture.tables = {
        payment_policy_activation: [{ organization_id: 'org', activated_at: '2026-12-01' }],
        payment_policies: [weekly, { ...weekly, organization_id: 'other', id: 'foreign', name: 'De outra organização' }],
        patient_payment_policies: [{ organization_id: 'org', lead_id: 'lead', policy_id: 'weekly', started_on: '2027-01-01' }],
        leads: [{ organization_id: 'org', id: 'lead', payment_method: 'Mensal' }, { organization_id: 'org', id: 'empty', payment_method: null }, { organization_id: 'other', id: 'foreign-lead', payment_method: 'Mensal' }],
        patient_monthly_due_preferences: [],
    };
});

describe('patient record with a plan', () => {
    it('shows the plan, its rule, the next charge and the fields that fit it', async () => {
        const html = record(await load());
        for (const text of ['Plano de pagamento', 'Semanal', 'A cada semana, quarta-feira', '06/01/2027, vence em 08/01/2027', 'Usar o do plano (Quarta-feira)', 'Cobranças por WhatsApp']) {
            expect(html).toContain(text);
        }
        expect(html).not.toMatch(/mensa(l|is)/i);
        expect(html).not.toContain('De outra organização');
        for (const table of ['payment_policies', 'patient_payment_policies', 'leads', 'patient_monthly_due_preferences']) {
            expect(fixture.filters).toContainEqual([table, 'organization_id', 'org']);
        }
    });

    it('uses the patient day and shows the event for consultation plans', async () => {
        fixture.tables.patient_monthly_due_preferences = [{ organization_id: 'org', lead_id: 'lead', monthly_due_day: null, weekly_due_weekday: 1 }];
        expect((await load()).plan).toMatchObject({ weekday: 1, next: { date: '2027-01-04' } });
        fixture.tables.payment_policies = [{ ...weekly, interval_count: 4, interval_unit: 'consultations', weekday: null }];
        const html = record(await load());
        expect(html).toContain('em 1 consulta cobrável (3 desde o início do plano)');
        expect(html).not.toContain('Dia da cobrança deste paciente');
    });

    it('treats every legacy payment text the same way before activation', async () => {
        fixture.tables.payment_policy_activation = [];
        for (const method of ['Mensal', 'No agendamento', 'Ao final de cada consulta', 'Quinzenal']) {
            fixture.tables.leads = [{ organization_id: 'org', id: 'lead', payment_method: method }];
            const state = await load();
            expect(state).toMatchObject({ plan: null, legacyMethod: method });
            const html = record(state);
            expect(html).toContain(`Forma de pagamento: ${method}`);
            expect(html).toContain('Dia da cobrança deste paciente');
            expect(html).toContain('Cobranças por WhatsApp');
            for (const text of ['Regra', 'Próxima cobrança', 'Plano de pagamento', '<select id="patient-policy']) expect(html).not.toContain(text);
        }
    });

    it('shows no legacy text when the patient has none', async () => {
        fixture.tables.payment_policy_activation = [];
        for (const method of [null, '']) {
            fixture.tables.leads = [{ organization_id: 'org', id: 'lead', payment_method: method }];
            expect(record(await load())).not.toContain('Forma de pagamento');
        }
    });
});

describe('patient record without a plan', () => {
    it('offers only the choice of a plan after activation, and nothing to who cannot choose', async () => {
        const state = await load('empty');
        expect(state.plan).toBeNull();
        const html = record(state);
        expect(html).toContain('Escolher plano');
        for (const text of ['Regra', 'Próxima cobrança', 'WhatsApp', 'Dia da cobrança']) expect(html).not.toContain(text);
        expect(record({ ...state, canAssign: false })).toBe('');
    });

    it('does not load a patient of another organization', async () => {
        await expect(PaymentPolicyService.patientPlan('org', 'foreign-lead', now)).rejects.toThrow('Não foi possível carregar o plano do paciente.');
    });
});

describe('record authorization', () => {
    it('reads for record and billing roles only, and lets only admin and finance change the day', async () => {
        for (const role of ['admin', 'finance', 'manager', 'vendedor']) {
            fixture.role = role;
            expect((await getPatientPaymentPolicy('lead')).canAssign).toBe(role === 'admin' || role === 'finance');
            expect((await savePlanWeekday('11111111-1111-4111-8111-111111111111', 2)).success).toBe(role === 'admin' || role === 'finance');
        }
        fixture.role = 'nobody';
        await expect(getPatientPaymentPolicy('lead')).rejects.toThrow('Forbidden');
        expect(fixture.weekdays).toHaveLength(2);
        expect(fixture.weekdays[0]).toMatchObject({ p_org: 'org', p_user: 'actor', p_weekday: 2 });
        fixture.role = 'admin';
        for (const value of [0, 8, 1.5, '2', undefined]) expect((await savePlanWeekday('11111111-1111-4111-8111-111111111111', value)).success).toBe(false);
    });
});
