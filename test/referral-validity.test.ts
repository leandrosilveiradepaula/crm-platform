import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>,
    updates: [] as Record<string, unknown>[],
    eq: [] as { table: string; column: string; value: unknown }[],
}));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    storage: { from: () => ({}) },
    from: (table: string) => {
        let patch: Record<string, unknown> | null = null;
        const query = {
            select: () => query, order: () => query, gte: () => query, lt: () => query, limit: () => query, in: () => query, not: () => query,
            update: (value: Record<string, unknown>) => { patch = value; return query; },
            eq: (column: string, value: unknown) => { fixture.eq.push({ table, column, value }); return query; },
            maybeSingle: async () => ({ data: (fixture.tables[table] ?? [])[0] ?? null, error: null }),
            then: (done: (value: { data: unknown; error: null }) => unknown) => {
                if (patch) fixture.updates.push(patch);
                return Promise.resolve({ data: fixture.tables[table] ?? [], error: null }).then(done);
            },
        };
        return query;
    },
}) }));
vi.mock('@/services/EvolutionService', () => ({ EvolutionService: {} }));
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {} }));
vi.mock('@/services/ServiceAgentLlmService', () => ({ ServiceAgentLlmService: {}, cleanCid: (value: string) => value.toUpperCase() }));

import { PLAN_PENDENCY_LABELS, currentReferral, evaluatePlanRules, referralCountsFrom, referralUsedUp, type PlanRuleInput, type ReferralFact } from '../src/config/health-plan-rules';
import { PatientReferralService } from '../src/services/PatientReferralService';

const ORG = 'org-a';
const ID = '00000000-0000-4000-8000-0000000000b1';
const facts = { hasCard: true, hasPassword: true, cardValidUntil: null, startedOn: null };
const referral = (patch: Partial<ReferralFact> = {}): ReferralFact => ({ issuedOn: '2027-01-10', validUntil: null, sessionsAuthorized: null, receivedOn: '2027-01-12', ...patch });
const rules = (patch: Partial<PlanRuleInput> = {}): PlanRuleInput => ({
    plan: { requiresReferral: true }, serviceId: 'sv1', date: '2027-03-01', patient: facts, hasReferral: true, hasToken: true, sessionNumber: 1, particularReason: null, ...patch,
});

beforeEach(() => { fixture.tables = {}; fixture.updates = []; fixture.eq = []; });

describe('which referral is in force', () => {
    it('a referral that states no validity never expires', () => {
        expect(currentReferral([referral()], '2030-01-01')).toMatchObject({ expired: false, current: { issuedOn: '2027-01-10' } });
    });

    it('the last covered day still counts, the next one does not', () => {
        const items = [referral({ validUntil: '2027-03-31' })];
        expect(currentReferral(items, '2027-03-31').expired).toBe(false);
        expect(currentReferral(items, '2027-04-01')).toEqual({ current: null, expired: true });
    });

    it('with no referral on file nothing is expired (it is missing, a different pendency)', () => {
        expect(currentReferral([], '2027-03-01')).toEqual({ current: null, expired: false });
    });

    it('a new referral replaces an expired one, and the most recent valid one governs', () => {
        const old = referral({ issuedOn: '2027-01-10', validUntil: '2027-02-10' });
        const fresh = referral({ issuedOn: '2027-02-20', sessionsAuthorized: 10 });
        const newer = referral({ issuedOn: '2027-02-25', validUntil: '2027-12-31', sessionsAuthorized: 5 });
        expect(currentReferral([old, fresh], '2027-03-01').current).toBe(fresh);
        expect(currentReferral([old, fresh, newer], '2027-03-01').current).toBe(newer);
        expect(currentReferral([old], '2027-03-01').expired).toBe(true);
    });

    it('counts sessions from the date on the referral, else from the day it was received', () => {
        expect(referralCountsFrom(referral())).toBe('2027-01-10');
        expect(referralCountsFrom(referral({ issuedOn: null }))).toBe('2027-01-12');
    });

    it('is used up only past the authorized quantity, never when none is stated', () => {
        const ten = referral({ sessionsAuthorized: 10 });
        expect(referralUsedUp(ten, 10)).toBe(false);
        expect(referralUsedUp(ten, 11)).toBe(true);
        expect(referralUsedUp(referral(), 999)).toBe(false);
    });
});

describe('plan rules with the referral', () => {
    it('asks for a new referral when it expired or was used up, only for plans that require one', () => {
        expect(evaluatePlanRules(rules({ referralExpired: true })).pendencies).toEqual(['referral_expired']);
        expect(evaluatePlanRules(rules({ referralUsedUp: true })).pendencies).toEqual(['referral_sessions']);
        expect(evaluatePlanRules(rules({ plan: {}, referralExpired: true, referralUsedUp: true })).pendencies).toEqual([]);
    });

    it('a missing referral is reported as missing, not as expired', () => {
        expect(evaluatePlanRules(rules({ hasReferral: false, referralExpired: true })).pendencies).toEqual(['referral']);
    });

    it('a session confirmed as particular leaves the plan, so the referral is not asked', () => {
        expect(evaluatePlanRules(rules({ referralExpired: true, particularReason: 'monthly_limit' })).pendencies).toEqual([]);
    });

    it('both new pendencies have a text for the Recepção, and none is a particular decision', () => {
        expect(PLAN_PENDENCY_LABELS.referral_expired).toMatch(/vencido/);
        expect(PLAN_PENDENCY_LABELS.referral_sessions).toMatch(/sessões autorizadas/);
    });
});

describe('saving the validity and the quantity', () => {
    const save = (input: Record<string, unknown>) => {
        fixture.tables.patient_referrals = [{ signature_confirmed: false }];
        return PatientReferralService.update(ORG, 'user-1', ID, { cid: '', doctorName: '', issuedOn: '2027-01-10', signatureConfirmed: false, ...input } as never);
    };

    it('stores both, scoped to the company, or empties them', async () => {
        await save({ validUntil: '2027-04-10', sessionsAuthorized: 12 });
        expect(fixture.updates.at(-1)).toMatchObject({ issued_on: '2027-01-10', valid_until: '2027-04-10', sessions_authorized: 12 });
        expect(fixture.eq).toContainEqual({ table: 'patient_referrals', column: 'organization_id', value: ORG });
        await save({});
        expect(fixture.updates.at(-1)).toMatchObject({ valid_until: null, sessions_authorized: null });
    });

    it('refuses an invalid date, a validity before the referral date and a quantity out of range', async () => {
        await expect(save({ validUntil: '2027-02-30' })).rejects.toThrow('Confira a validade');
        await expect(save({ validUntil: '2027-01-09' })).rejects.toThrow('não pode ser anterior');
        for (const bad of [0, 501, 2.5, -1, 'x']) await expect(save({ sessionsAuthorized: bad })).rejects.toThrow('de 1 a 500');
        expect(fixture.updates).toEqual([]);
    });

    it('reads the checked referrals of a company only, as facts for the rules', async () => {
        fixture.tables.patient_referrals = [{ lead_id: 'l1', issued_on: '2027-01-10', valid_until: '2027-04-10', sessions_authorized: 8, created_at: '2027-01-12T10:00:00Z' }];
        expect(await PatientReferralService.confirmedFacts(ORG, 'l1')).toEqual([{ issuedOn: '2027-01-10', validUntil: '2027-04-10', sessionsAuthorized: 8, receivedOn: '2027-01-12' }]);
        const byLead = await PatientReferralService.confirmedFactsForLeads(ORG, ['l1']);
        expect(byLead.get('l1')).toHaveLength(1);
        expect(fixture.eq.filter((item) => item.column === 'organization_id' && item.value === ORG)).toHaveLength(2);
        expect(fixture.eq).toContainEqual({ table: 'patient_referrals', column: 'signature_confirmed', value: true });
    });
});
