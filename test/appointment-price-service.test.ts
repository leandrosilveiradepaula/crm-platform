import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    organizationId: 'org-a', authorized: true, appointment: null as Record<string, unknown> | null,
    scheduling: null as Record<string, unknown> | null, latest: null as Record<string, unknown> | null,
    fail: '' as string, rpcCalls: [] as Array<Record<string, unknown>>,
}));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: async (permission: string) => {
    if (!fixture.authorized || permission !== 'leads:edit') throw new Error('Forbidden');
    return { organizationId: fixture.organizationId, userId: '00000000-0000-0000-0000-000000000001' };
} }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: (table: string) => {
        const filters: Record<string, string> = {};
        const query = {
            select: () => query,
            eq: (field: string, value: string) => { filters[field] = value; return query; },
            order: () => query,
            limit: () => query,
            maybeSingle: async () => {
                if (fixture.fail === table) return { data: null, error: new Error('database') };
                if (filters.organization_id !== 'org-a') return { data: null, error: null };
                if (table === 'appointments') return { data: fixture.appointment, error: null };
                if (table === 'app_settings') return { data: fixture.scheduling ? { value: fixture.scheduling } : null, error: null };
                if (table === 'appointment_price_snapshots') return { data: fixture.latest, error: null };
                throw new Error('Unexpected table');
            },
            range: async () => {
                if (fixture.fail === table) return { data: null, error: new Error('database') };
                return { data: filters.organization_id === 'org-a' && filters.lead_id === 'lead-a' ? [{ amount_cents: 9000 }] : [], error: null };
            },
        };
        return query;
    },
    rpc: async (_name: string, args: Record<string, unknown>) => {
        fixture.rpcCalls.push(args);
        if (fixture.fail === 'rpc') return { error: { message: 'STALE_APPOINTMENT_PRICE' } };
        if (fixture.fail === 'rpc-settings') return { error: { message: 'PRICE_SETTINGS_CHANGED' } };
        return { error: null };
    },
}) }));

import { getAppointmentPrice, recordAppointmentPrice } from '../src/app/(dashboard)/agenda/appointment-price-actions';
import { AppointmentPriceService } from '../src/services/AppointmentPriceService';

const appointmentId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
beforeEach(() => {
    fixture.organizationId = 'org-a'; fixture.authorized = true; fixture.fail = ''; fixture.rpcCalls = [];
    fixture.appointment = { id: appointmentId, lead_id: 'lead-a', service_id: 's1', provider: 'crm', status: 'confirmed', attendance: 'attended' };
    fixture.scheduling = { healthPlans: [{ id: 'p1', name: 'Plano A', copayInPix: true }, { id: 'p2', name: 'Plano B', coveragePending: true }],
        services: [{ id: 's1', name: 'Consulta', price: 150, planPrices: [{ planId: 'p1', clinicSessionPrice: 70 }, { planId: 'p2', price: 80 }] }] };
    fixture.latest = null;
});

describe('explicit appointment price registration', () => {
    it('offers only verified per-session values and saves the selected plan as its exact amount', async () => {
        const view = await getAppointmentPrice(appointmentId);
        expect(view).toEqual({ success: true, value: { serviceId: 's1', patientId: 'lead-a', saved: null, latestRevision: null, needsReview: false, suggestedKey: null, options: [
            { key: 'particular', label: 'Particular', amountCents: 15000, clinicSessionPriceCents: null }, { key: 'plan:p1', label: 'Plano A', amountCents: 7000, clinicSessionPriceCents: 7000 },
        ] } });
        expect(await recordAppointmentPrice(appointmentId, 'plan:p1', 7000, 7000, null, 's1', 'lead-a')).toEqual({ success: true, value: null });
        expect(fixture.rpcCalls).toHaveLength(1);
        expect(fixture.rpcCalls[0]).toMatchObject({ p_organization_id: 'org-a', p_appointment_id: appointmentId, p_lead_id: 'lead-a', p_service_id: 's1',
            p_coverage_kind: 'plan', p_plan_id: 'p1', p_plan_name: 'Plano A', p_amount_cents: 7000, p_clinic_session_price_cents: 7000, p_expected_revision: null });
    });

    it('rejects stale versions, changed prices, unknown coverage and invalid values', async () => {
        fixture.latest = { revision: 3, lead_id: 'lead-a', service_id: 's1', coverage_kind: 'particular', plan_name: null, amount_cents: 15000 };
        expect((await recordAppointmentPrice(appointmentId, 'particular', 15000, null, null, 's1', 'lead-a')).success).toBe(false);
        expect((await recordAppointmentPrice(appointmentId, 'particular', 14000, null, 3, 's1', 'lead-a')).success).toBe(false);
        expect((await recordAppointmentPrice(appointmentId, 'plan:p2', 8000, null, 3, 's1', 'lead-a')).success).toBe(false);
        expect((await recordAppointmentPrice(appointmentId, 'particular', 15000.5, null, 3, 's1', 'lead-a')).success).toBe(false);
        expect((await recordAppointmentPrice(appointmentId, 'particular', 15000, null, 0, 's1', 'lead-a')).success).toBe(false);
        expect((await recordAppointmentPrice(appointmentId, 'particular', 15000, null, 3, 'other', 'lead-a')).success).toBe(false);
        expect((await recordAppointmentPrice(appointmentId, 'particular', 15000, null, 3, 's1', 'other')).success).toBe(false);
        expect(fixture.rpcCalls).toHaveLength(0);
        fixture.fail = 'rpc';
        expect(await recordAppointmentPrice(appointmentId, 'particular', 15000, null, 3, 's1', 'lead-a')).toMatchObject({ success: false, error: expect.stringContaining('mudou') });
        fixture.fail = 'rpc-settings';
        expect(await recordAppointmentPrice(appointmentId, 'particular', 15000, null, 3, 's1', 'lead-a')).toMatchObject({ success: false, error: expect.stringContaining('mudou') });
    });

    it('does not display a value from a previous patient or service as if it belonged to the current consultation', async () => {
        fixture.latest = { revision: 3, lead_id: 'another-patient', service_id: 's1', coverage_kind: 'plan', plan_name: 'Plano A', amount_cents: 9000 };
        expect(await getAppointmentPrice(appointmentId)).toMatchObject({ success: true, value: { saved: null, needsReview: true, latestRevision: 3 } });
        fixture.latest = { ...fixture.latest, lead_id: 'lead-a', service_id: 'other-service' };
        expect(await getAppointmentPrice(appointmentId)).toMatchObject({ success: true, value: { saved: null, needsReview: true } });
    });

    it('does not record missing, foreign, simulated, cancelled or unconfirmed consultations', async () => {
        fixture.organizationId = 'org-b';
        expect((await getAppointmentPrice(appointmentId)).success).toBe(false);
        fixture.organizationId = 'org-a';
        for (const change of [{ provider: 'simulated' }, { provider: 'clinica_total' }, { status: 'cancelled' }, { attendance: null }, { lead_id: null }]) {
            const original = fixture.appointment;
            fixture.appointment = { ...fixture.appointment, ...change };
            expect((await recordAppointmentPrice(appointmentId, 'particular', 15000, null, null, 's1', 'lead-a')).success).toBe(false);
            fixture.appointment = original;
        }
        fixture.authorized = false;
        expect((await getAppointmentPrice(appointmentId)).success).toBe(false);
        expect((await recordAppointmentPrice(appointmentId, 'particular', 15000, null, null, 's1', 'lead-a')).success).toBe(false);
        expect(fixture.rpcCalls).toHaveLength(0);
    });

    it('fails closed if configuration or existing history cannot be read', async () => {
        for (const table of ['appointments', 'app_settings', 'appointment_price_snapshots']) {
            fixture.fail = table;
            expect((await getAppointmentPrice(appointmentId)).success).toBe(false);
        }
        fixture.fail = '';
        fixture.scheduling = { services: [{ id: 's1', name: 'Consulta', price: 150, pricePeriod: 'month' }] };
        expect(await getAppointmentPrice(appointmentId)).toMatchObject({ success: true, value: { options: [] } });
        expect((await recordAppointmentPrice(appointmentId, 'particular', 15000, null, null, 's1', 'lead-a')).success).toBe(false);
    });

    it('exports only the patient in the current organization and fails instead of hiding a read error', async () => {
        expect(await AppointmentPriceService.exportForLead('org-a', 'lead-a')).toEqual([{ amount_cents: 9000 }]);
        expect(await AppointmentPriceService.exportForLead('org-b', 'lead-a')).toEqual([]);
        expect(await AppointmentPriceService.exportForLead('org-a', 'other-lead')).toEqual([]);
        fixture.fail = 'appointment_price_snapshots';
        await expect(AppointmentPriceService.exportForLead('org-a', 'lead-a')).rejects.toThrow('PRICE_EXPORT_FAILED');
    });
});
