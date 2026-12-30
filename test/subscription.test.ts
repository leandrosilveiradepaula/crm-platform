import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, installUsageRpc } from './helpers/fake-supabase';

const db = createFakeDb();
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));

import { OrganizationService } from '../src/services/OrganizationService';
import { SubscriptionService, usagePeriod } from '../src/services/SubscriptionService';
import { UsageLimitError } from '../src/config/subscription';

const ORG = '11111111-1111-4111-8111-111111111111';
const NOW = Date.UTC(2027, 0, 10, 12, 0, 0);
const BASIC = { code: 'basico', name: 'Básico', max_users: 2, max_whatsapp_messages: 3, max_ai_calls: 1 };
const future = (days: number) => new Date(NOW + days * 86_400_000).toISOString();

beforeEach(() => {
    OrganizationService.forget(ORG);
    SubscriptionService.forget(ORG);
    db.errors.tables.clear();
    db.errors.rpcs.clear();
    db.tables = { organizations: [{ id: ORG, name: 'Clínica', status: 'active' }], organization_subscriptions: [], profiles: [], invitations: [], organization_usage: [] };
    installUsageRpc(db, () => usagePeriod(new Date(NOW)));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('access of a company', () => {
    it('S-1: a company without a subscription is usable and has no limits', async () => {
        expect(await OrganizationService.access(ORG, NOW)).toBe('ok');
        expect(await SubscriptionService.get(ORG)).toMatchObject({ hasPlan: false, limits: { users: null, whatsappMessages: null, aiCalls: null } });
        await expect(SubscriptionService.consume(ORG, 'whatsapp_messages')).resolves.toBeUndefined();
    });

    it('S-2: a running trial is usable and its plan limits apply', async () => {
        db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'trial', trial_ends_at: future(5), plans: BASIC }];
        expect(await OrganizationService.access(ORG, NOW)).toBe('ok');
        expect(await SubscriptionService.get(ORG)).toMatchObject({ hasPlan: true, planName: 'Básico', status: 'trial', limits: { users: 2, whatsappMessages: 3, aiCalls: 1 } });
    });

    it('S-3: a trial that ended is refused', async () => {
        db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'trial', trial_ends_at: future(-1), plans: BASIC }];
        expect(await OrganizationService.access(ORG, NOW)).toBe('trial_ended');
        expect(await OrganizationService.isBlocked(ORG)).toBe(true);
    });

    it('S-4: a cancelled subscription is refused, and a suspension wins over a plan', async () => {
        db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'canceled', plans: BASIC }];
        expect(await OrganizationService.access(ORG, NOW)).toBe('canceled');
        OrganizationService.forget(ORG);
        db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'active', plans: BASIC }];
        db.tables.organizations[0].status = 'suspended';
        expect(await OrganizationService.access(ORG, NOW)).toBe('suspended');
    });

    it('an active subscription is usable and a storage error refuses instead of opening', async () => {
        db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'active', plans: BASIC }];
        expect(await OrganizationService.access(ORG, NOW)).toBe('ok');
        OrganizationService.forget(ORG);
        db.errors.tables.add('organization_subscriptions');
        await expect(OrganizationService.access(ORG, NOW)).rejects.toThrow('Unauthorized: Organization unavailable');
    });
});

describe('monthly limits', () => {
    beforeEach(() => { db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'active', plans: BASIC }]; });

    it('U-2: counts up to the limit, then refuses with the plan message and counts nothing more', async () => {
        for (let i = 0; i < 3; i++) await SubscriptionService.consume(ORG, 'whatsapp_messages');
        await expect(SubscriptionService.consume(ORG, 'whatsapp_messages')).rejects.toBeInstanceOf(UsageLimitError);
        expect(db.tables.organization_usage[0]).toMatchObject({ metric: 'whatsapp_messages', used: 3 });
        await SubscriptionService.release(ORG, 'whatsapp_messages');
        await expect(SubscriptionService.consume(ORG, 'whatsapp_messages')).resolves.toBeUndefined();
    });

    it('U-3: AI uses are counted apart and `refuse` answers with the message', async () => {
        expect(await SubscriptionService.refuse(ORG, 'ai_calls')).toBeNull();
        expect(await SubscriptionService.refuse(ORG, 'ai_calls')).toMatch(/limite de usos de IA/);
        expect(await SubscriptionService.refuse(ORG, 'whatsapp_messages')).toBeNull();
    });

    it('U-4: a counter outage lets the action through', async () => {
        db.errors.rpcs.add('consume_usage');
        await expect(SubscriptionService.consume(ORG, 'whatsapp_messages')).resolves.toBeUndefined();
        expect(await SubscriptionService.refuse(ORG, 'ai_calls')).toBeNull();
    });

    it('U-5: a new month starts at zero', async () => {
        let month = '2027-01-01';
        installUsageRpc(db, () => month);
        for (let i = 0; i < 3; i++) await SubscriptionService.consume(ORG, 'whatsapp_messages');
        month = '2027-02-01';
        await expect(SubscriptionService.consume(ORG, 'whatsapp_messages')).resolves.toBeUndefined();
        expect(usagePeriod(new Date(Date.UTC(2027, 1, 1, 1, 0, 0)))).toBe('2027-01-01'); // still January in São Paulo
        expect(usagePeriod(new Date(Date.UTC(2027, 1, 1, 3, 0, 0)))).toBe('2027-02-01');
    });

    it('reports the month usage with people and pending invitations', async () => {
        db.tables.profiles = [{ id: 'a', organization_id: ORG, status: 'active' }, { id: 'b', organization_id: ORG, status: 'inactive' }];
        db.tables.invitations = [{ id: 'i', organization_id: ORG, status: 'pending', email: 'x@exemplo.com', expires_at: future(3) }];
        await SubscriptionService.consume(ORG, 'ai_calls');
        expect(await SubscriptionService.usage(ORG, new Date(NOW))).toEqual({ users: 1, pendingInvitations: 1, whatsappMessages: 0, aiCalls: 1 });
    });
});

describe('people limit', () => {
    beforeEach(() => { db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'active', plans: BASIC }]; });

    it('U-1: active people plus pending invitations count; a replaced invitation does not count twice', async () => {
        db.tables.profiles = [{ id: 'a', organization_id: ORG, status: 'active' }];
        db.tables.invitations = [{ id: 'i', organization_id: ORG, status: 'pending', email: 'x@exemplo.com', expires_at: new Date(Date.now() + 3 * 86_400_000).toISOString() }];
        expect(await SubscriptionService.canAddUser(ORG)).toBe(false);
        expect(await SubscriptionService.canAddUser(ORG, { replacingInvitationFor: 'x@exemplo.com' })).toBe(true);
        db.tables.invitations[0].expires_at = new Date(Date.now() - 86_400_000).toISOString();
        expect(await SubscriptionService.canAddUser(ORG)).toBe(true);
    });

    it('a person who already holds an invitation only needs the active people to be under the limit', async () => {
        db.tables.profiles = [{ id: 'a', organization_id: ORG, status: 'active' }, { id: 'b', organization_id: ORG, status: 'active' }];
        expect(await SubscriptionService.canActivateInvitedUser(ORG)).toBe(false);
        db.tables.profiles[1].status = 'inactive';
        expect(await SubscriptionService.canActivateInvitedUser(ORG)).toBe(true);
    });

    it('has no limit without a plan, and fails open when storage is down', async () => {
        db.tables.organization_subscriptions = [];
        SubscriptionService.forget(ORG);
        db.tables.profiles = Array.from({ length: 50 }, (_, i) => ({ id: String(i), organization_id: ORG, status: 'active' }));
        expect(await SubscriptionService.canAddUser(ORG)).toBe(true);
        db.tables.organization_subscriptions = [{ organization_id: ORG, status: 'active', plans: BASIC }];
        SubscriptionService.forget(ORG);
        db.errors.tables.add('profiles');
        expect(await SubscriptionService.canAddUser(ORG)).toBe(true);
    });
});
