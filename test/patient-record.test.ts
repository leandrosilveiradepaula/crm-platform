import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ finance: true, auditFails: false, audits: [] as Array<Record<string, unknown>>, financeReads: 0 }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: vi.fn(async () => ({ userId: 'user-a', organizationId: 'org-a' })) }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: vi.fn(async (permission: string) => {
    if (permission === 'billing:view' && !fixture.finance) throw new Error('Forbidden');
    return { userId: 'user-a', organizationId: 'org-a' };
}) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (table: string) => {
    if (table !== 'audit_logs') throw new Error('Unexpected table');
    return { insert: async (row: Record<string, unknown>) => { if (fixture.auditFails) return { error: new Error('db') }; fixture.audits.push(row); return { error: null }; } };
} }) }));
vi.mock('@/services/PatientRecordService', () => ({ PatientRecordService: {
    agenda: vi.fn(async () => [{ id: 'a1' }]),
    finance: vi.fn(async () => { fixture.financeReads++; return { ledger: [], totals: {}, openCharges: [], credit: { availableCents: 0, inReviewCount: 0 } }; }),
} }));

import { getPatientRecord } from '../src/app/(dashboard)/leads/patient-record-actions';

const LEAD = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
beforeEach(() => { fixture.finance = true; fixture.auditFails = false; fixture.audits = []; fixture.financeReads = 0; });

describe('patient record', () => {
    it('shows the agenda to everyone and the financial side only with billing:view, auditing each reading', async () => {
        const reception = await (async () => { fixture.finance = false; return getPatientRecord(LEAD); })();
        expect(reception).toMatchObject({ ok: true, record: { agenda: [{ id: 'a1' }], finance: null } });
        expect(fixture.financeReads).toBe(0);
        fixture.finance = true;
        const manager = await getPatientRecord(LEAD);
        expect(manager).toMatchObject({ ok: true });
        expect(fixture.financeReads).toBe(1);
        expect(fixture.audits.map((row) => row.action)).toEqual(['clinical.patient.view', 'clinical.patient.view']);
        expect(String(fixture.audits[1].details)).toContain('financeiro');
    });

    it('shows nothing when the audit record cannot be written or the patient id is invalid', async () => {
        fixture.auditFails = true;
        expect(await getPatientRecord(LEAD)).toEqual({ ok: false, error: 'Não foi possível carregar a ficha do paciente.' });
        expect(await getPatientRecord('x')).toMatchObject({ ok: false });
    });
});
