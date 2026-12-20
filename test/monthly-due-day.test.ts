import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MONTHLY_DUE_DAY, isMonthlyDueDay } from '../src/config/payment';

const fixture = vi.hoisted(() => ({
    organizationId: 'org-a', authorized: true, role: 'admin', failRead: false, failLeadRead: false, failWrite: false, emptyWrite: false,
    leads: new Set<string>(), rows: new Map<string, number | null>(), writes: 0,
}));
vi.mock('@/lib/server-authorization', () => ({
    requirePermission: vi.fn(async (permission: string) => {
        if (!fixture.authorized || !['leads:edit', 'billing:confirm'].includes(permission) || (permission === 'billing:confirm' && fixture.role !== 'admin' && fixture.role !== 'finance')) throw new Error('Forbidden');
        return { organizationId: fixture.organizationId, userId: 'synthetic-user' };
    }),
}));
vi.mock('@/services/PaymentPolicyService', () => ({ PaymentPolicyService: { patient: vi.fn(async () => ({ active: false, policies: [], policyId: null })) } }));
vi.mock('@/lib/supabase/admin', () => ({
    createAdminClient: () => ({ rpc: async (_name: string, args: { p_org: string; p_lead: string; p_day: number | null }) => {
        const key = `${args.p_org}:${args.p_lead}`;
        if (fixture.failLeadRead || fixture.failWrite || fixture.emptyWrite || !fixture.leads.has(key)) return { error: new Error('database') };
        fixture.rows.set(key, args.p_day); fixture.writes++; return { error: null };
    }, from: (table: string) => {
        if (table !== 'leads' && table !== 'patient_monthly_due_preferences') throw new Error('Unexpected table');
        let update: { organization_id: string; lead_id: string; monthly_due_day: number | null } | undefined;
        const filters: Record<string, string> = {};
        const query = {
            select: () => query,
            upsert: (value: { organization_id: string; lead_id: string; monthly_due_day: number | null }) => { update = value; return query; },
            eq: (field: string, value: string) => { filters[field] = value; return query; },
            maybeSingle: async () => {
                const key = update ? `${update.organization_id}:${update.lead_id}` : `${filters.organization_id}:${table === 'leads' ? filters.id : filters.lead_id}`;
                if (table === 'leads') {
                    if (fixture.failLeadRead) return { data: null, error: new Error('database') };
                    return { data: fixture.leads.has(key) ? { id: filters.id } : null, error: null };
                }
                if (update ? fixture.failWrite : fixture.failRead) return { data: null, error: new Error('database') };
                if (update) {
                    if (fixture.emptyWrite) return { data: null, error: null };
                    if (!fixture.leads.has(key)) return { data: null, error: new Error('foreign key') };
                    fixture.rows.set(key, update.monthly_due_day); fixture.writes++; return { data: { lead_id: update.lead_id }, error: null };
                }
                return { data: fixture.rows.has(key) ? { monthly_due_day: fixture.rows.get(key) } : null, error: null };
            },
        };
        return query;
    } }),
}));

import { getMonthlyDueDay, saveMonthlyDueDay } from '../src/app/(dashboard)/leads/payment-preference-actions';

const patientA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const patientB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const patientC = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

beforeEach(() => {
    fixture.organizationId = 'org-a'; fixture.authorized = true; fixture.role = 'admin'; fixture.failRead = false; fixture.failLeadRead = false; fixture.failWrite = false; fixture.emptyWrite = false; fixture.writes = 0;
    fixture.leads = new Set([`org-a:${patientA}`, `org-a:${patientB}`, `org-b:${patientC}`]);
    fixture.rows = new Map([[`org-b:${patientC}`, 23]]);
});

describe('patient monthly due day', () => {
    it('distinguishes absence from invalid input', () => {
        expect(DEFAULT_MONTHLY_DUE_DAY).toBe(5);
        for (const value of [null, 1, 5, 29, 30, 31]) expect(isMonthlyDueDay(value)).toBe(true);
        for (const value of [undefined, '', '5', 0, 32, 1.5, NaN, {}, true]) expect(isMonthlyDueDay(value)).toBe(false);
    });

    it('persists and clears a preference without changing another patient or organization', async () => {
        expect(await getMonthlyDueDay(patientA)).toEqual({ success: true, value: null, canEdit: true, defaultDay: 5 });
        for (const day of [1, 29, 30, 31]) {
            expect(await saveMonthlyDueDay(patientA, day)).toEqual({ success: true });
            expect(await getMonthlyDueDay(patientA)).toEqual({ success: true, value: day, canEdit: true, defaultDay: 5 });
        }
        expect(await getMonthlyDueDay(patientB)).toEqual({ success: true, value: null, canEdit: true, defaultDay: 5 });
        expect(fixture.rows.get(`org-b:${patientC}`)).toBe(23);
        expect(await saveMonthlyDueDay(patientA, null)).toEqual({ success: true });
        expect(await getMonthlyDueDay(patientA)).toEqual({ success: true, value: null, canEdit: true, defaultDay: 5 });
    });

    it('rejects invalid input and access without writing', async () => {
        for (const value of [0, 32, 2.5, '12', undefined]) expect((await saveMonthlyDueDay(patientA, value)).success).toBe(false);
        expect((await saveMonthlyDueDay('bad-id', 5)).success).toBe(false);
        fixture.authorized = false;
        expect((await getMonthlyDueDay(patientA)).success).toBe(false);
        expect((await saveMonthlyDueDay(patientA, 5)).success).toBe(false);
        expect(fixture.writes).toBe(0);
    });

    it('reports read and write failures and missing cross-organization rows', async () => {
        fixture.failRead = true;
        expect((await getMonthlyDueDay(patientA)).success).toBe(false);
        fixture.failLeadRead = true;
        expect((await getMonthlyDueDay(patientA)).success).toBe(false);
        expect((await saveMonthlyDueDay(patientA, 4)).success).toBe(false);
        fixture.failLeadRead = false;
        fixture.failRead = false; fixture.failWrite = true;
        expect((await saveMonthlyDueDay(patientA, 4)).success).toBe(false);
        expect(fixture.rows.has(`org-a:${patientA}`)).toBe(false);
        fixture.failWrite = false; fixture.emptyWrite = true;
        expect((await saveMonthlyDueDay(patientA, 4)).success).toBe(false);
        fixture.emptyWrite = false; fixture.organizationId = 'org-c';
        expect((await getMonthlyDueDay(patientA)).success).toBe(false);
        expect((await saveMonthlyDueDay(patientA, 4)).success).toBe(false);
        fixture.organizationId = 'org-a';
        expect((await getMonthlyDueDay(patientC)).success).toBe(false);
        expect((await saveMonthlyDueDay(patientC, 4)).success).toBe(false);
        fixture.organizationId = 'org-b';
        expect((await getMonthlyDueDay(patientC))).toEqual({ success: true, value: 23, canEdit: true, defaultDay: 5 });
        expect(fixture.writes).toBe(0);
    });

    it('allows finance to change the day and allows manager and seller only to read', async () => {
        fixture.role = 'finance'; expect((await saveMonthlyDueDay(patientA, 12)).success).toBe(true);
        for (const role of ['manager', 'vendedor']) {
            fixture.role = role;
            expect(await getMonthlyDueDay(patientA)).toMatchObject({ success: true, value: 12, canEdit: false });
            expect((await saveMonthlyDueDay(patientA, 18)).success).toBe(false);
        }
        expect(fixture.rows.get(`org-a:${patientA}`)).toBe(12);
    });
});
