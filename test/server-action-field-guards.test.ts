import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Server actions receive objects from the browser. These tests send fields the
 * screens never send (role, status, organization) and check they never reach
 * the database, and that goals and commissions need the managers' permission.
 */
const mocked = vi.hoisted(() => ({
    requirePermission: vi.fn(),
    requireSessionContext: vi.fn(),
    updates: [] as Array<{ table: string; payload: unknown }>,
}));

function fakeClient() {
    const chain = (table: string) => {
        const query: Record<string, unknown> = {};
        const self = () => query;
        Object.assign(query, {
            update: (payload: unknown) => { mocked.updates.push({ table, payload }); return query; },
            insert: (payload: unknown) => { mocked.updates.push({ table, payload }); return query; },
            delete: self, select: self, eq: self, order: self, single: self,
            then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
        });
        return query;
    };
    return { from: chain };
}

vi.mock('@/lib/server-authorization', () => ({ requirePermission: mocked.requirePermission }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: mocked.requireSessionContext }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fakeClient() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import * as goals from '../src/app/(dashboard)/goals/actions';
import * as commissions from '../src/app/(dashboard)/goals-commissions/actions';
import { pickFields, withoutProtected } from '../src/lib/pick-fields';
import { invitationRole } from '../src/lib/permission-matrix';
import { roleAllowsPermission } from '../src/lib/permission-matrix';

const CONTEXT = { userId: '11111111-1111-4111-8111-111111111111', organizationId: '22222222-2222-4222-8222-222222222222' };

beforeEach(() => {
    mocked.updates.length = 0;
    mocked.requirePermission.mockReset().mockResolvedValue(CONTEXT);
    mocked.requireSessionContext.mockReset().mockResolvedValue(CONTEXT);
});

describe('goals and commissions', () => {
    it('never lets a goal update change role, status or organization', async () => {
        for (const actions of [goals, commissions]) {
            mocked.updates.length = 0;
            await actions.updateUserGoals(CONTEXT.userId, {
                monthly_goal: 10, role: 'admin', status: 'active', organization_id: 'x', email: 'a@b.c',
            } as never);
            expect(mocked.requirePermission).toHaveBeenCalledWith('goals:manage');
            expect(mocked.updates).toEqual([{ table: 'profiles', payload: { monthly_goal: 10 } }]);
        }
    });

    it('refuses goals and commissions to people without the permission', async () => {
        mocked.requirePermission.mockRejectedValue(new Error('Forbidden'));
        await expect(goals.updateUserGoals(CONTEXT.userId, { monthly_goal: 1 } as never)).rejects.toThrow('Forbidden');
        await expect(commissions.updateDealCommissionStatus('d', { commission_status: 'paid' })).rejects.toThrow('Forbidden');
        await expect(goals.updateCampaign('c', { name: 'x' })).rejects.toThrow('Forbidden');
        expect(mocked.updates).toEqual([]);
    });

    it('writes only commission fields on a deal and only campaign fields on a campaign', async () => {
        await commissions.updateDealCommissionStatus('d', { commission_status: 'paid', value: 1e9, owner_id: 'x', organization_id: 'y' });
        await goals.updateCampaign('c', { name: 'Black', organization_id: 'y', id: 'z' } as never);
        expect(mocked.updates).toEqual([
            { table: 'deals', payload: { commission_status: 'paid' } },
            { table: 'campaigns', payload: { name: 'Black' } },
        ]);
    });

    it('gives the goals permission to administrators and managers only', () => {
        expect(roleAllowsPermission('admin', 'goals:manage')).toBe(true);
        expect(roleAllowsPermission('manager', 'goals:manage')).toBe(true);
        expect(roleAllowsPermission('vendedor', 'goals:manage')).toBe(false);
        expect(roleAllowsPermission('support', 'goals:manage')).toBe(false);
    });
});

describe('field guards', () => {
    it('picks only listed fields the caller sent', () => {
        expect(pickFields({ a: 1, b: 2, role: 'admin' }, ['a', 'c'] as const)).toEqual({ a: 1 });
        expect(pickFields(null, ['a'] as const)).toEqual({});
        expect(pickFields([1], ['0'] as const)).toEqual({});
    });

    it('drops identity and tenant columns', () => {
        expect(withoutProtected({ id: 1, organization_id: 2, created_at: 3, name: 'x', execution_count: 9 }, ['execution_count']))
            .toEqual({ name: 'x' });
    });

    it('stores the seller role of an invitation as the permission matrix names it', () => {
        expect(invitationRole('sales')).toBe('vendedor');
        expect(invitationRole('manager')).toBe('manager');
        expect(invitationRole('owner')).toBeNull();
        expect(invitationRole(undefined)).toBeNull();
    });
});
