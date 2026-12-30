import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sessionNumbers } from '@/config/health-plan-rules';
import { receivableStatus, totalsByPlan, type PlanReceivableRow } from '@/config/plan-receivables';
import { sanitizeHealthPlans } from '@/config/scheduling';
import { BILLING_PATHS } from '@/config/workspace';

const read = (path: string) => readFileSync(path, 'utf8');
const row = (patch: Partial<PlanReceivableRow>): PlanReceivableRow => ({
    appointmentId: 'a', patientId: 'p', patientName: 'Paciente', date: '2026-12-01', serviceName: 'Consulta', planId: 'pl1', planName: 'Plano A',
    expectedCents: 9000, receivedCents: null, status: 'open', reason: null, settledOn: null, tokenMissing: false, ...patch,
});

describe('plan receivables', () => {
    it('derives the situation of a performed plan session', () => {
        const base = { settlement: null, expectedCents: 9000, date: '2026-12-01', today: '2026-12-20', deadlineDays: null };
        expect(receivableStatus(base)).toBe('open');
        expect(receivableStatus({ ...base, deadlineDays: 30 })).toBe('open');
        expect(receivableStatus({ ...base, deadlineDays: 15 })).toBe('overdue');
        expect(receivableStatus({ ...base, deadlineDays: 19 })).toBe('open');
        expect(receivableStatus({ ...base, expectedCents: null })).toBe('unpriced');
        expect(receivableStatus({ ...base, deadlineDays: 5, settlement: { status: 'paid' } })).toBe('paid');
        expect(receivableStatus({ ...base, settlement: { status: 'denied' } })).toBe('denied');
    });

    it('totals each plan: expected, received, open, overdue, refused and unpriced', () => {
        const totals = totalsByPlan([
            row({ appointmentId: '1', status: 'paid', receivedCents: 8500 }),
            row({ appointmentId: '2', status: 'open' }),
            row({ appointmentId: '3', status: 'overdue' }),
            row({ appointmentId: '4', status: 'denied' }),
            row({ appointmentId: '5', status: 'unpriced', expectedCents: null }),
            row({ appointmentId: '6', planId: 'pl2', planName: 'Plano B', expectedCents: 5000 }),
        ]);
        expect(totals).toEqual([
            { planId: 'pl1', planName: 'Plano A', sessions: 5, expectedCents: 36000, receivedCents: 8500, openCents: 9000, overdueCents: 9000, deniedCents: 9000, unpriced: 1 },
            { planId: 'pl2', planName: 'Plano B', sessions: 1, expectedCents: 5000, receivedCents: 0, openCents: 5000, overdueCents: 0, deniedCents: 0, unpriced: 0 },
        ]);
    });

    it('keeps the payment deadline of a plan within bounds', () => {
        expect(sanitizeHealthPlans([{ id: 'a', name: 'A', paymentDeadlineDays: 45 }])[0].paymentDeadlineDays).toBe(45);
        expect(sanitizeHealthPlans([{ id: 'a', name: 'A', paymentDeadlineDays: 0 }])[0].paymentDeadlineDays).toBeUndefined();
        expect(sanitizeHealthPlans([{ id: 'a', name: 'A', paymentDeadlineDays: 400 }])[0].paymentDeadlineDays).toBeUndefined();
    });

    it('numbers the monthly sessions by time, leaving particular ones out of the count', () => {
        const numbers = sessionNumbers([
            { id: 'c', startsAt: '2026-12-15T10:00:00Z' }, { id: 'a', startsAt: '2026-12-01T10:00:00Z' },
            { id: 'p', startsAt: '2026-12-05T10:00:00Z' }, { id: 'b', startsAt: '2026-12-08T10:00:00Z' },
        ], new Set(['p']));
        expect([numbers.get('a'), numbers.get('b'), numbers.get('c'), numbers.get('p')]).toEqual([1, 2, 3, 4]);
    });
});

describe('plan receivables safeguards', () => {
    it('is read by billing viewers and written only by those who confirm, through database functions', () => {
        const page = read('src/app/(dashboard)/financeiro/convenios/page.tsx');
        expect(page).toContain("requirePermission('billing:view')");
        const actions = read('src/app/(dashboard)/financeiro/convenios/actions.ts');
        expect(actions.match(/requirePermission\('billing:confirm'\)/g)).toHaveLength(4);
        const sql = read('supabase/migrations/20270125000000_platform_plan_settlements.sql');
        expect(sql).toContain('GRANT SELECT ON TABLE public.appointment_plan_settlements TO service_role');
        expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*appointment_plan_settlements/);
        expect(sql).toContain('payment_policy_authorize(p_org, p_actor, false)');
        expect(sql).toContain("PLAN_SETTLEMENT_NOT_PLAN_SESSION");
    });

    it('lists the pendencies for those who edit patients and is reachable in the finance navigation', () => {
        expect(read('src/app/(dashboard)/agenda/appointment-plan-actions.ts')).toMatch(/getPlanPendencies[\s\S]*?requirePermission\('leads:edit'\)/);
        expect(BILLING_PATHS).toContain('/financeiro/convenios');
        expect(read('src/config/workspace.ts')).toContain("href: '/financeiro/convenios'");
    });
});
