import { describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: () => ({ range: async () => ({ data: fixture.rows, error: null }) }) }) }));
import { PaymentPolicyService } from '../src/services/PaymentPolicyService';
import type { MonthlyBillingPreview } from '../src/services/MonthlyBillingPreviewService';

describe('missing policy finance balances', () => {
    it('uses the existing balance rules and suppresses a total if a price is unverifiable', async () => {
        const patient = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const row = { appointment_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', lead_id: patient, starts_at: '2026-06-01T12:00:00Z',
            service_id: 'therapy', service_name: 'Consulta', professional_name: 'Profissional', provider: 'crm', appointment_status: 'confirmed',
            attendance: 'attended', payment_status: 'pending', cancel_charged: false, change_kind: null,
            price_service_id: 'therapy', price_lead_id: patient, amount_cents: 12500, coverage_kind: 'particular' };
        fixture.rows = [{ lead_id: patient, patient_name: 'Paciente', previous_method: 'Outro', appointments: [row], total_count: 1 }];
        const preview = { startsOn: '2026-01-01', preparedAt: '2026-12-01T00:00:00Z', timeZone: 'America/Sao_Paulo' } as MonthlyBillingPreview;
        const ready = await PaymentPolicyService.missing('org', 1, preview);
        expect(ready.patients[0]).toMatchObject({ openCount: 1, totalCents: 12500 });
        fixture.rows = [{ lead_id: patient, patient_name: 'Paciente', previous_method: 'Outro', appointments: [{ ...row, amount_cents: null }], total_count: 1 }];
        const missing = await PaymentPolicyService.missing('org', 1, preview);
        expect(missing.patients[0]).toMatchObject({ openCount: 1, totalCents: null });
        expect((await PaymentPolicyService.missing('org', 1, null)).patients[0].totalCents).toBeNull();
    });
});
