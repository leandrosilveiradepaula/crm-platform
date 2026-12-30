import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb } from './helpers/fake-supabase';

const db = createFakeDb();
const session: { isLoggedIn: boolean; userId?: string; issuedAt?: number } = { isLoggedIn: true };
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));
vi.mock('@/lib/session', () => ({ getSession: async () => session, SESSION_TTL_SECONDS: 43200 }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: () => null }), cookies: async () => ({ get: () => undefined }) }));

import { requireSessionContext } from '../src/lib/auth-server';
import { OrganizationService } from '../src/services/OrganizationService';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T0 = Date.UTC(2027, 0, 10, 12, 0, 0);

beforeEach(() => {
    OrganizationService.forget(ORG);
    db.errors.tables.clear();
    db.tables = {
        profiles: [{ id: USER, organization_id: ORG, status: 'active', role: 'admin', session_not_before: null }],
        organizations: [{ id: ORG, name: 'Clínica Exemplo', status: 'active' }],
    };
    Object.assign(session, { isLoggedIn: true, userId: USER, issuedAt: T0 });
});

describe('company status and session cut-off on every privileged request', () => {
    it('O-1: an active company opens', async () => {
        await expect(requireSessionContext()).resolves.toMatchObject({ userId: USER, organizationId: ORG });
    });

    it('O-2: a suspended company opens nothing, even for a person already signed in', async () => {
        db.tables.organizations[0].status = 'suspended';
        await expect(requireSessionContext()).rejects.toThrow(/organization suspended/);
    });

    it('O-2: a company without a row counts as active; a failed read fails closed', async () => {
        db.tables.organizations = [];
        await expect(requireSessionContext()).resolves.toMatchObject({ organizationId: ORG });
        OrganizationService.forget(ORG);
        db.errors.tables.add('organizations');
        await expect(requireSessionContext()).rejects.toThrow(/Unauthorized/);
    });

    it('S-1: a sign-in made before the cut-off is refused, one made after it works', async () => {
        db.tables.profiles[0].session_not_before = new Date(T0 + 1000).toISOString();
        await expect(requireSessionContext()).rejects.toThrow(/Session ended/);
        session.issuedAt = undefined;
        await expect(requireSessionContext()).rejects.toThrow(/Session ended/);
        session.issuedAt = T0 + 1000;
        await expect(requireSessionContext()).resolves.toMatchObject({ userId: USER });
    });

    it('a profile without a cut-off accepts sessions that have no issue time (sign-ins from before)', async () => {
        session.issuedAt = undefined;
        await expect(requireSessionContext()).resolves.toMatchObject({ userId: USER });
    });

    it('remembers the status for a few seconds only', async () => {
        await requireSessionContext();
        db.tables.organizations[0].status = 'suspended';
        await expect(requireSessionContext()).resolves.toBeTruthy();
        OrganizationService.forget(ORG);
        await expect(requireSessionContext()).rejects.toThrow(/suspended/);
    });
});
