import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    rpc: [] as { name: string; args: Record<string, unknown> }[],
    rpcError: null as { message: string } | null,
    tables: {} as Record<string, unknown[]>,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => { db.rpc.push({ name, args }); return { data: true, error: db.rpcError }; },
    from: (table: string) => {
        const builder: Record<string, unknown> = {
            select: () => builder, eq: () => builder, in: () => builder, order: () => builder, limit: () => builder,
            then: (resolve: (value: unknown) => unknown) => resolve({ data: db.tables[table] ?? [], error: null }),
            maybeSingle: async () => ({ data: (db.tables[table] ?? [])[0] ?? null, error: null }),
        };
        return builder;
    },
}) }));
vi.mock('@/services/SchedulingService', () => ({ SchedulingService: { settings: async () => ({ professionals: [], services: [] }) } }));
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {} }));
vi.mock('@/services/EvolutionService', () => ({ EvolutionService: {} }));

import { ProfessionalPayoutService } from '../src/services/ProfessionalPayoutService';
import { payoutAlertText } from '../src/config/professional-payouts';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '33333333-3333-4333-8333-333333333333';
const APPT = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
    db.rpc = []; db.rpcError = null;
    db.tables = {
        app_settings: [{ value: { enabled: true, defaultPercent: 60 } }],
        appointment_plan_settlements: [{ appointment_id: APPT, reason: 'Sem autorização' }],
        appointments: [{ id: APPT, lead_id: null, professional_id: 'p1', professional_name: 'Ana', service_id: 's1', service_name: 'Sessão', starts_at: '2026-12-10T12:00:00Z', modality: 'in_person', place: null }],
        appointment_price_snapshots: [{ appointment_id: APPT, clinic_session_price_cents: 9000 }],
        payout_glosa_decisions: [],
    };
});

describe('payout alert with a glosa deduction', () => {
    it('tells the professional about the deduction', () => {
        const text = payoutAlertText({ professionalName: 'Ana Souza', periodStart: '2026-12-01', sessions: 4, amountCents: 40000, deductionCents: 5400 });
        expect(text).toContain('desconto de');
        expect(text).toContain('54,00');
        expect(payoutAlertText({ professionalName: 'Ana', periodStart: '2026-12-01', sessions: 4, amountCents: 40000 })).not.toContain('desconto');
    });
});

describe('glosa decision', () => {
    it('lists a refused session with what the professional received for it', async () => {
        const [item] = await ProfessionalPayoutService.glosas(ORG);
        expect(item).toMatchObject({ appointmentId: APPT, professionalId: 'p1', reason: 'Sem autorização', payoutCents: 5400, decision: null });
    });

    it('computes the deduction on the server, never from the screen', async () => {
        await ProfessionalPayoutService.decideGlosa(ORG, USER, APPT, 'deduct', ' Plano recusou ');
        expect(db.rpc).toEqual([{ name: 'decide_payout_glosa', args: { p_org: ORG, p_appointment: APPT, p_actor: USER, p_decision: 'deduct', p_deduct_cents: 5400, p_note: 'Plano recusou' } }]);
    });

    it('lets the clinic absorb it without a value', async () => {
        await ProfessionalPayoutService.decideGlosa(ORG, USER, APPT, 'clinic_absorbs', undefined);
        expect(db.rpc[0].args).toMatchObject({ p_decision: 'clinic_absorbs', p_deduct_cents: 0, p_note: null });
    });

    it('refuses what is not a decision, a session outside the list or one without a value', async () => {
        await expect(ProfessionalPayoutService.decideGlosa(ORG, USER, 'bad', 'deduct', '')).rejects.toThrow('Consulta inválida.');
        await expect(ProfessionalPayoutService.decideGlosa(ORG, USER, APPT, 'other', '')).rejects.toThrow('Escolha uma decisão.');
        db.tables.appointment_plan_settlements = [];
        await expect(ProfessionalPayoutService.decideGlosa(ORG, USER, APPT, 'deduct', '')).rejects.toThrow('não está na lista');
        db.tables.appointment_plan_settlements = [{ appointment_id: APPT, reason: 'x' }];
        db.tables.appointment_price_snapshots = [{ appointment_id: APPT, clinic_session_price_cents: null }];
        await expect(ProfessionalPayoutService.decideGlosa(ORG, USER, APPT, 'deduct', '')).rejects.toThrow('não gerou valor');
        expect(db.rpc).toHaveLength(0);
    });

    it('explains a decision that was already deducted', async () => {
        db.rpcError = { message: 'PAYOUT_GLOSA_ALREADY_APPLIED' };
        await expect(ProfessionalPayoutService.decideGlosa(ORG, USER, APPT, 'clinic_absorbs', '')).rejects.toThrow('já foi aplicado');
    });
});
