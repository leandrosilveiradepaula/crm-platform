import { describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ role: 'admin', writes: 0 }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: async (permission: string) => {
    const permissions: Record<string, string[]> = { admin: ['billing:confirm', 'leads:edit', 'settings:manage_organization'], finance: ['billing:confirm', 'billing:view'], manager: ['leads:edit'], vendedor: ['leads:edit'] };
    if (!permissions[fixture.role]?.includes(permission)) throw new Error('Forbidden');
    return { organizationId: 'org', userId: 'actor' };
} }));
vi.mock('@/lib/admin-audit', () => ({ requireAuditedAdminAction: async () => {
    if (fixture.role !== 'admin') throw new Error('Forbidden');
    return { organizationId: 'org', userId: 'actor' };
} }));
vi.mock('@/services/PaymentPolicyService', () => ({ PaymentPolicyService: {
    save: async () => { fixture.writes++; }, assign: async () => { fixture.writes++; }, activate: async () => { fixture.writes++; },
} }));
import { assignPaymentPolicy, savePaymentPolicy } from '../src/app/(dashboard)/settings/payment-policy-actions';

describe('payment policy server action authorization', () => {
    it('permits only admin to manage policies and admin or finance to assign', async () => {
        fixture.writes = 0;
        const policy = { id: null, name: 'Mensal', trigger_kind: 'periodic' as const, scope: 'all_open' as const, interval_count: 1, interval_unit: 'months' as const, weekday: null, monthly_day: 5, due_offset_days: 0, active: true };
        for (const role of ['manager', 'vendedor', 'finance']) { fixture.role = role; await expect(savePaymentPolicy(policy)).rejects.toThrow('Forbidden'); }
        for (const role of ['manager', 'vendedor']) { fixture.role = role; await expect(assignPaymentPolicy('patient', 'policy')).rejects.toThrow('Forbidden'); }
        expect(fixture.writes).toBe(0);
        for (const role of ['admin', 'finance']) { fixture.role = role; await assignPaymentPolicy('patient', 'policy'); }
        fixture.role = 'admin'; await savePaymentPolicy(policy);
        expect(fixture.writes).toBe(3);
        await expect(assignPaymentPolicy('patient', '')).rejects.toThrow('Escolha um plano');
        await expect(savePaymentPolicy({ ...policy, monthly_day: null })).rejects.toThrow('dia do mês');
        expect(fixture.writes).toBe(3);
    });
});
