import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDays, evaluatePlanRules, type PlanRuleInput } from '@/config/health-plan-rules';
import { sanitizeHealthPlans, sanitizeSchedulingSettings } from '@/config/scheduling';
import { cleanCid } from '@/services/ServiceAgentLlmService';

const read = (path: string) => readFileSync(path, 'utf8');
const facts = { hasCard: true, hasPassword: true, cardValidUntil: null, startedOn: null };
const base = (patch: Partial<PlanRuleInput> = {}): PlanRuleInput => ({
    plan: {}, serviceId: 'sv1', date: '2026-12-10', patient: facts, hasReferral: true, hasToken: true, sessionNumber: 1, particularReason: null, ...patch,
});

describe('health plan rules', () => {
    it('asks only for what the plan requires', () => {
        expect(evaluatePlanRules(base()).pendencies).toEqual([]);
        const plan = { requiresCard: true, requiresPassword: true, requiresToken: true, requiresReferral: true };
        const missing = evaluatePlanRules(base({ plan, patient: { ...facts, hasCard: false, hasPassword: false }, hasReferral: false, hasToken: false }));
        expect(missing.pendencies).toEqual(['card', 'password', 'token', 'referral']);
        expect(evaluatePlanRules(base({ plan })).pendencies).toEqual([]);
    });

    it('flags an expired card even when the plan does not ask for one', () => {
        expect(evaluatePlanRules(base({ patient: { ...facts, cardValidUntil: '2026-12-09' } })).pendencies).toEqual(['card_expired']);
        expect(evaluatePlanRules(base({ patient: { ...facts, cardValidUntil: '2026-12-10' } })).pendencies).toEqual([]);
    });

    it('asks to confirm particular after the monthly limit, and only for the extra sessions', () => {
        const plan = { monthlySessionLimit: 4 };
        expect(evaluatePlanRules(base({ plan, sessionNumber: 4 })).pendencies).toEqual([]);
        expect(evaluatePlanRules(base({ plan, sessionNumber: 5 })).pendencies).toEqual(['monthly_limit']);
        expect(evaluatePlanRules(base({ sessionNumber: 99 })).pendencies).toEqual([]);
    });

    it('applies the waiting period of the service from the plan start date', () => {
        const plan = { waitingPeriods: [{ serviceId: 'psy', days: 180 }] };
        expect(evaluatePlanRules(base({ plan, serviceId: 'sv1' })).pendencies).toEqual([]);
        expect(evaluatePlanRules(base({ plan, serviceId: 'psy' })).pendencies).toEqual(['plan_start']);
        const started = { ...facts, startedOn: '2026-07-01' };
        const inside = evaluatePlanRules(base({ plan, serviceId: 'psy', patient: started, date: '2026-12-27' }));
        expect(inside.pendencies).toEqual(['waiting_period']);
        expect(inside.waitingUntil).toBe('2026-12-28');
        expect(evaluatePlanRules(base({ plan, serviceId: 'psy', patient: started, date: '2026-12-28' })).pendencies).toEqual([]);
    });

    it('leaves the plan for good once the session is confirmed as particular', () => {
        const plan = { requiresToken: true, monthlySessionLimit: 1 };
        const result = evaluatePlanRules(base({ plan, hasToken: false, sessionNumber: 2, particularReason: 'monthly_limit' }));
        expect(result).toMatchObject({ pendencies: [], particular: true });
    });

    it('adds days across month and year ends', () => {
        expect(addDays('2026-12-28', 5)).toBe('2027-01-02');
        expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    });
});

describe('health plan settings', () => {
    it('keeps only valid rules and drops waiting periods of removed services', () => {
        const plans = sanitizeHealthPlans([{
            id: 'pl1', name: 'Plano A', requiresToken: true, requiresCard: 'yes', monthlySessionLimit: 8,
            waitingPeriods: [{ serviceId: 'psy', days: 90 }, { serviceId: 'psy', days: 10 }, { serviceId: 'x', days: 0 }, { serviceId: 'y', days: 1000 }],
        }, { id: 'pl2', name: 'Plano B', monthlySessionLimit: 0 }]);
        expect(plans[0]).toMatchObject({ requiresToken: true, monthlySessionLimit: 8, waitingPeriods: [{ serviceId: 'psy', days: 90 }] });
        expect(plans[0].requiresCard).toBeUndefined();
        expect(plans[1].monthlySessionLimit).toBeUndefined();
        const settings = sanitizeSchedulingSettings({
            services: [{ id: 'psy', name: 'Psiquiatria', durationMinutes: 50 }],
            healthPlans: [{ id: 'pl1', name: 'A', waitingPeriods: [{ serviceId: 'psy', days: 30 }, { serviceId: 'gone', days: 30 }] }],
        });
        expect(settings.healthPlans[0].waitingPeriods).toEqual([{ serviceId: 'psy', days: 30 }]);
    });
});

describe('referral reading', () => {
    it('keeps only well-formed CID-10 codes, at most three', () => {
        expect(cleanCid('f41.1, F32')).toBe('F41.1, F32');
        expect(cleanCid('CID: F41.1 e F33.2 e F90 e F20')).toBe('F41.1, F33.2, F90');
        expect(cleanCid('sem código')).toBeNull();
        expect(cleanCid(42)).toBeNull();
    });
});

describe('health plan data, token and referral safeguards', () => {
    it('is server-only, row-level secured and erased with the patient', () => {
        const sql = read('supabase/migrations/20270124000000_platform_health_plan_rules.sql');
        for (const table of ['patient_health_plans', 'appointment_plan_authorizations', 'patient_referrals']) {
            expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
            expect(sql).toMatch(new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM PUBLIC, anon, authenticated, service_role`));
        }
        expect(sql).toContain("'patient-referrals', 'patient-referrals', false");
        expect(sql).toContain('leads_erase_health_plan_data');
        expect(sql).toContain('DELETE FROM public.patient_referrals');
    });

    it('seals the password, never returns it and audits each reading', () => {
        const service = read('src/services/PatientHealthPlanService.ts');
        expect(service).toContain('sealSecret(input.password)');
        expect(service).not.toMatch(/password: row\.password|password_sealed,\s*\n/);
        const actions = read('src/app/(dashboard)/leads/health-plan-actions.ts');
        expect(actions).toMatch(/revealPatientPlanPassword[\s\S]*?clinical\.health_plan_password\.view[\s\S]*?revealPassword/);
        expect(read('src/config/patient-health-plan.ts')).not.toMatch(/password: string/);
    });

    it('opens referral data only for Recepção, Gerente and Administrador, with an audit record before the file is shown', () => {
        const actions = read('src/app/(dashboard)/leads/health-plan-actions.ts');
        expect(actions.match(/requirePermission\('leads:edit'\)/g)!.length).toBeGreaterThanOrEqual(9);
        expect(actions).not.toContain("requirePermission('billing");
        expect(actions).toMatch(/getPatientReferralUrl[\s\S]*?PatientReferralService\.audit[\s\S]*?signedUrl/);
        expect(actions).toMatch(/suggestPatientReferral[\s\S]*?PatientReferralService\.audit[\s\S]*?\.suggest\(/);
    });

    it('erases the referral files with the patient and exports the data without the files', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        expect(actions).toMatch(/removeFilesForLead\(organizationId, id\);\s*await LeadService\.eraseLeadData/);
        expect(actions).toContain('PatientHealthPlanService.exportForLead');
        expect(actions).toContain('PatientReferralService.exportForLead');
        expect(read('src/services/PatientHealthPlanService.ts')).toMatch(/passwordSaved: plan\.hasPassword/);
    });

    it('saves a message file only from the conversation linked to that patient, checking the real file type', () => {
        const service = read('src/services/PatientReferralService.ts');
        expect(service).toContain("throw new Error('Esta conversa não está ligada a este paciente.')");
        expect(service).toContain('sniffMime(file.bytes)');
        expect(read('src/services/WhatsAppService.ts')).toContain('attachment: {');
    });

    it('lets the therapist see only the CID summary of their own patient, inside the audited history', () => {
        const actions = read('src/app/(dashboard)/minha-agenda/actions.ts');
        expect(actions).toMatch(/clinical\.patient\.view[\s\S]*?latestSummary/);
        expect(actions).not.toContain('signedUrl');
    });
});
