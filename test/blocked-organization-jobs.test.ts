import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb } from './helpers/fake-supabase';

const db = createFakeDb();
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }));

import { OrganizationService } from '../src/services/OrganizationService';
import { LeadInactivityService } from '../src/services/LeadInactivityService';
import { AgendaAlertService } from '../src/services/AgendaAlertService';

const NOW = Date.UTC(2027, 0, 20, 12, 0, 0);
const ACTIVE = 'aaaaaaaa-0000-4000-8000-000000000001';
const SUSPENDED = 'aaaaaaaa-0000-4000-8000-000000000002';
const CANCELED = 'aaaaaaaa-0000-4000-8000-000000000003';
const TRIAL_ENDED = 'aaaaaaaa-0000-4000-8000-000000000004';
const TRIAL_OPEN = 'aaaaaaaa-0000-4000-8000-000000000005';

beforeEach(() => {
    db.errors.tables.clear();
    db.tables = {
        organizations: [
            { id: ACTIVE, status: 'active' }, { id: SUSPENDED, status: 'suspended' }, { id: CANCELED, status: 'active' },
            { id: TRIAL_ENDED, status: 'active' }, { id: TRIAL_OPEN, status: 'active' },
        ],
        organization_subscriptions: [
            { organization_id: ACTIVE, status: 'active', trial_ends_at: null },
            { organization_id: CANCELED, status: 'canceled', trial_ends_at: null },
            { organization_id: TRIAL_ENDED, status: 'trial', trial_ends_at: new Date(NOW - 1000).toISOString() },
            { organization_id: TRIAL_OPEN, status: 'trial', trial_ends_at: new Date(NOW + 86_400_000).toISOString() },
        ],
        push_subscriptions: [ACTIVE, SUSPENDED, CANCELED, TRIAL_ENDED, TRIAL_OPEN].map((organization_id) => ({ organization_id })),
        app_settings: [ACTIVE, SUSPENDED, CANCELED].map((organization_id) => ({ organization_id, key: 'lead_funnel', value: { preset: 'psychology_clinic', inactivityDays: 7 } })),
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('scheduled jobs skip a company without access', () => {
    it('lists the suspended, canceled and past-trial companies, and only those', async () => {
        expect([...(await OrganizationService.blockedIds(NOW))].sort()).toEqual([SUSPENDED, CANCELED, TRIAL_ENDED].sort());
    });

    it('fails closed when the state cannot be read', async () => {
        db.errors.tables.add('organizations');
        await expect(OrganizationService.blockedIds(NOW)).rejects.toThrow('Organization unavailable');
    });

    it('the phone alerts run only for companies that may be used', async () => {
        const check = vi.spyOn(AgendaAlertService, 'check').mockResolvedValue({ sent: 0, reminders: 0, summaries: 0 } as never);
        const result = await AgendaAlertService.runAll({ now: NOW });
        expect(check.mock.calls.map((call) => call[0]).sort()).toEqual([ACTIVE, TRIAL_OPEN].sort());
        expect(result.organizations).toBe(2);
    });

    it('the "no answer" rule is not applied to a suspended or canceled company', async () => {
        const run = vi.spyOn(LeadInactivityService, 'run').mockResolvedValue({ moved: 0 } as never);
        const result = await LeadInactivityService.runAll(NOW);
        expect(run.mock.calls.map((call) => call[0])).toEqual([ACTIVE]);
        expect(result.organizations).toBe(1);
    });
});

describe('every job that goes through all companies asks who is blocked', () => {
    it.each([
        'SchedulingService', 'PaymentReminderService', 'ProfessionalProfileService', 'AgendaAlertService', 'AlertCenterService',
        'LeadInactivityService', 'PatientSurveyService', 'MonthlyBillingPreviewService', 'MonthlyPixWhatsAppService', 'ProfessionalPayoutService',
    ])('%s', (name) => {
        expect(readFileSync(`src/services/${name}.ts`, 'utf8')).toContain('OrganizationService.blockedIds(');
    });

    it('the e-mail sync counts each AI signature reading against the plan', () => {
        expect(readFileSync('src/app/api/email/sync/route.ts', 'utf8')).toContain("SubscriptionService.refuse(orgId, 'ai_calls')");
    });
});
