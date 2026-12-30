import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ role: 'admin', inserts: [] as Record<string, unknown>[], insertError: false, markPaid: 0 }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: async (permission: string) => {
    const allowed: Record<string, string[]> = {
        admin: ['billing:view', 'billing:confirm'], finance: ['billing:view', 'billing:confirm'],
        manager: ['billing:view'], vendedor: [], support: [], therapist: [],
    };
    if (!allowed[fixture.role]?.includes(permission)) throw new Error('Forbidden');
    return { organizationId: 'org', userId: 'actor' };
} }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (table: string) => ({
    insert: async (row: Record<string, unknown>) => {
        if (table === 'audit_logs') fixture.inserts.push(row);
        return { error: fixture.insertError ? { message: 'x' } : null };
    },
}) }) }));
vi.mock('@/services/ProfessionalPayoutService', () => ({ ProfessionalPayoutService: {
    saveSettings: async () => undefined,
    resendAlert: async () => 'sent',
    markPaid: async () => { fixture.markPaid++; },
    decideGlosa: async () => undefined,
    clearGlosa: async () => undefined,
    invoiceUrl: async () => 'https://example.test/x',
} }));
vi.mock('@/services/PlanReceivableService', () => ({ PlanReceivableService: {
    settle: async () => undefined, clear: async () => undefined, createBatch: async () => undefined, deleteBatch: async () => undefined,
} }));

import { FINANCIAL_AUDIT_FAILED, recordFinancialAudit, requireFinancialAudit } from '../src/lib/financial-audit';
import { clearPayoutGlosa, decidePayoutGlosa, markPayoutPaid, resendPayoutAlert, savePayoutSettings } from '../src/app/(dashboard)/financeiro/repasses/actions';
import { clearPlanSession, settlePlanSession } from '../src/app/(dashboard)/financeiro/convenios/actions';

beforeEach(() => { fixture.role = 'admin'; fixture.inserts = []; fixture.insertError = false; fixture.markPaid = 0; });

describe('financial audit log', () => {
    it('writes the actor and an id, never free text', async () => {
        await recordFinancialAudit({ organizationId: 'org', userId: 'actor' }, 'payout.mark_paid', 'x'.repeat(200));
        expect(fixture.inserts).toHaveLength(1);
        expect(fixture.inserts[0]).toMatchObject({ user_name: 'actor', organization_id: 'org', action: 'finance.payout.mark_paid', category: 'financial' });
        expect(String(fixture.inserts[0].details).length).toBeLessThanOrEqual(70);
    });

    it('does not turn a failed log write into a failed message or import', async () => {
        fixture.insertError = true;
        await expect(recordFinancialAudit({ organizationId: 'org', userId: 'actor' }, 'ofx.import')).resolves.toBeUndefined();
    });

    it('stops a money action when the log cannot be written', async () => {
        fixture.insertError = true;
        await expect(requireFinancialAudit({ organizationId: 'org', userId: 'actor' }, 'payout.mark_paid', 'id')).rejects.toThrow(FINANCIAL_AUDIT_FAILED);
        expect(await markPayoutPaid('id', '')).toEqual({ success: false, error: FINANCIAL_AUDIT_FAILED });
        expect(fixture.markPaid).toBe(0);
        expect(await settlePlanSession('id', {})).toEqual({ success: false, error: FINANCIAL_AUDIT_FAILED });
        expect(await decidePayoutGlosa('id', 'deduct')).toEqual({ success: false, error: FINANCIAL_AUDIT_FAILED });
    });
});

describe('payout and plan actions', () => {
    it('refuse every role without billing:confirm and log the others', async () => {
        for (const role of ['manager', 'vendedor', 'support', 'therapist']) {
            fixture.role = role;
            expect((await markPayoutPaid('id', '')).success).toBe(false);
            expect((await savePayoutSettings({})).success).toBe(false);
            expect((await resendPayoutAlert('id')).success).toBe(false);
            expect((await settlePlanSession('id', {})).success).toBe(false);
            expect((await clearPlanSession('id')).success).toBe(false);
            expect((await decidePayoutGlosa('id', 'deduct')).success).toBe(false);
            expect((await clearPayoutGlosa('id')).success).toBe(false);
        }
        expect(fixture.markPaid).toBe(0);
        expect(fixture.inserts).toHaveLength(0);
        for (const role of ['admin', 'finance']) {
            fixture.role = role;
            expect((await markPayoutPaid('id', '')).success).toBe(true);
            expect((await savePayoutSettings({})).success).toBe(true);
            expect((await resendPayoutAlert('id')).success).toBe(true);
            expect((await settlePlanSession('id', {})).success).toBe(true);
            expect((await clearPlanSession('id')).success).toBe(true);
            expect((await decidePayoutGlosa('id', 'deduct')).success).toBe(true);
            expect((await clearPayoutGlosa('id')).success).toBe(true);
        }
        expect(fixture.inserts.map((row) => row.action)).toEqual(Array(2).fill(
            ['finance.payout.mark_paid', 'finance.payout.settings_save', 'finance.payout.alert_resend', 'finance.plan.settle', 'finance.plan.clear', 'finance.payout.glosa_decide', 'finance.payout.glosa_clear']).flat());
    });

    it('lets the manager open the invoice (view only)', async () => {
        fixture.role = 'manager';
        const { openPayoutInvoice } = await import('../src/app/(dashboard)/financeiro/repasses/actions');
        expect((await openPayoutInvoice('id')).success).toBe(true);
        fixture.role = 'vendedor';
        expect((await openPayoutInvoice('id')).success).toBe(false);
    });
});

describe('financeiro server files', () => {
    const root = join(process.cwd(), 'src/app/(dashboard)/financeiro');
    const dirs = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

    it('gate every exported action with a billing permission', () => {
        for (const dir of dirs) {
            const file = join(root, dir, 'actions.ts');
            if (!existsSync(file)) continue;
            const source = readFileSync(file, 'utf8');
            const bodies = source.split(/export async function /).slice(1);
            expect(bodies.length, dir).toBeGreaterThan(0);
            for (const body of bodies) {
                expect(body, `${dir}: ${body.slice(0, 40)}`).toMatch(/requirePermission\('billing:(view|confirm)'\)/);
            }
        }
    });

    it('gate every page with a billing permission', () => {
        for (const dir of dirs) {
            const file = join(root, dir, 'page.tsx');
            if (!existsSync(file)) continue;
            const source = readFileSync(file, 'utf8');
            expect(source, dir).toMatch(/requirePermission\('billing:(view|confirm)'\)|from '\.\/actions'/);
        }
    });

    it('log every money-moving action', () => {
        for (const dir of ['saldos', 'conciliacao', 'repasses', 'convenios', 'revisao', 'comprovantes']) {
            const source = readFileSync(join(root, dir, 'actions.ts'), 'utf8');
            expect(source, dir).toMatch(/(recordFinancialAudit|requireFinancialAudit|financialAuditBlock)\(/);
        }
    });
});
