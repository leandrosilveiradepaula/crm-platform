import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    organizationId: 'org-a', authorized: true, failRead: false, failLeadRead: false,
    leads: new Set<string>(), preferences: new Map<string, number | null>(), reads: 0,
}));

vi.mock('@/lib/admin-audit', () => ({ requireAuditedAdminAction: vi.fn(async (action: string) => {
    if (action !== 'leads.data_export' || !fixture.authorized) throw new Error('Forbidden');
    return { organizationId: fixture.organizationId };
}) }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: vi.fn() }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/services/LeadService', () => ({ LeadService: { exportLeadData: vi.fn(async () => ({ lead: { name: 'Paciente sintético' } })) } }));
vi.mock('@/services/SessionNoteService', () => ({ SessionNoteService: { exportForLead: vi.fn(async () => null) } }));
vi.mock('@/services/PatientSurveyService', () => ({ PatientSurveyService: { forLead: vi.fn(async () => null) } }));
vi.mock('@/services/AppointmentPriceService', () => ({ AppointmentPriceService: { exportForLead: vi.fn(async () => []) } }));
vi.mock('@/services/PatientRecordService', () => ({ PatientRecordService: { exportFinancial: vi.fn(async () => ({})) } }));
vi.mock('@/services/FinancialGuardianService', () => ({ FinancialGuardianService: { get: vi.fn(async () => ({ enabled: false })) } }));
vi.mock('@/services/PatientHealthPlanService', () => ({ PatientHealthPlanService: { exportForLead: vi.fn(async () => null) } }));
vi.mock('@/services/PatientReferralService', () => ({ PatientReferralService: { exportForLead: vi.fn(async () => []), removeFilesForLead: vi.fn(async () => undefined) } }));
vi.mock('@/services/PatientMinorService', () => ({ PatientMinorService: { exportForLead: vi.fn(async () => null), eraseForLead: vi.fn(async () => undefined) } }));
vi.mock('@/services/SettingsService', () => ({ SettingsService: {} }));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: {} }));
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {} }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (table: string) => {
    const filters: Record<string, string> = {};
    const query = {
        select: () => query,
        eq: (field: string, value: string) => { filters[field] = value; return query; },
        maybeSingle: async () => {
            fixture.reads++;
            const key = `${filters.organization_id}:${table === 'leads' ? filters.id : filters.lead_id}`;
            if (table === 'leads') return fixture.failLeadRead ? { data: null, error: new Error('database') }
                : { data: fixture.leads.has(key) ? { id: filters.id } : null, error: null };
            if (table !== 'patient_monthly_due_preferences') throw new Error('Unexpected table');
            if (fixture.failRead) return { data: null, error: new Error('database') };
            return { data: fixture.preferences.has(key) ? { monthly_due_day: fixture.preferences.get(key) } : null, error: null };
        },
    };
    return query;
} }) }));

import { exportLeadData } from '../src/app/(dashboard)/leads/actions';

const patientA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const patientB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

beforeEach(() => {
    fixture.organizationId = 'org-a'; fixture.authorized = true; fixture.failRead = false; fixture.failLeadRead = false; fixture.reads = 0;
    fixture.leads = new Set([`org-a:${patientA}`, `org-b:${patientB}`]);
    fixture.preferences = new Map([[`org-a:${patientA}`, 17], [`org-b:${patientB}`, 31]]);
});

describe('export of patient monthly preference', () => {
    it('includes the saved preference and represents absence as null', async () => {
        expect((await exportLeadData(patientA)).monthlyDueDayPreference).toBe(17);
        fixture.preferences.delete(`org-a:${patientA}`);
        expect((await exportLeadData(patientA)).monthlyDueDayPreference).toBeNull();
    });

    it('denies other organizations and unauthorized exports', async () => {
        await expect(exportLeadData(patientB)).rejects.toThrow();
        fixture.authorized = false;
        fixture.reads = 0;
        await expect(exportLeadData(patientA)).rejects.toThrow('Forbidden');
        expect(fixture.reads).toBe(0);
    });

    it('fails the export if preference or lead reads fail', async () => {
        fixture.failRead = true;
        await expect(exportLeadData(patientA)).rejects.toThrow('Não foi possível carregar o dia de vencimento.');
        fixture.failRead = false; fixture.failLeadRead = true;
        await expect(exportLeadData(patientA)).rejects.toThrow('Não foi possível carregar o dia de vencimento.');
    });
});
