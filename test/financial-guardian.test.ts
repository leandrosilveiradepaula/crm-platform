import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

describe('financial guardian', () => {
    it('bills the guardian with their own number and consent, never falling back to the patient', () => {
        const whatsapp = read('src/services/WhatsAppService.ts');
        // The manual Pix, the automatic Pix and the other billing messages (reminder, statement).
        expect(whatsapp.match(/FinancialGuardianService\.activeFor\(/g)?.length).toBe(3);
        expect(whatsapp).toContain('guardian.optInPhone');
        expect(whatsapp).toContain("code: 'guardian_unavailable'");
        const queue = read('src/services/MonthlyPixWhatsAppService.ts');
        expect(queue).toContain('!guarded.has(row.lead_id)');
    });

    it('is written only by the database functions, exported and shown to billing users only', () => {
        const sql = read('supabase/migrations/20270120000000_platform_financial_guardian.sql');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('GRANT SELECT ON TABLE public.patient_financial_guardians TO service_role');
        expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|ALL)[^;]*patient_financial_guardians/);
        expect(sql).toContain('leads_erase_financial_guardian');
        const actions = read('src/app/(dashboard)/leads/payment-preference-actions.ts');
        expect(actions).toContain("requirePermission('billing:view')");
        expect(read('src/app/(dashboard)/leads/actions.ts')).toContain('FinancialGuardianService.get(organizationId, id)');
        expect(read('src/components/leads/LeadDrawer.tsx')).toContain("can('billing:view') && funnel.contactModel === 'person' && <FinancialGuardian");
    });

    it('joins the guardian\'s chat to the patient instead of creating a patient', () => {
        const whatsapp = read('src/services/WhatsAppService.ts');
        expect(whatsapp).toContain('FinancialGuardianService.patientByPhone(organizationId, inbound.waId)');
        expect(whatsapp.indexOf('LeadService.findByPhone(organizationId, phone)')).toBeLessThan(whatsapp.indexOf('FinancialGuardianService.patientByPhone'));
        expect(whatsapp.indexOf('FinancialGuardianService.patientByPhone')).toBeLessThan(whatsapp.indexOf('LeadService.createIntegrationLead('));
    });

    it('erases only the guardian on request, audited and for admins and managers', () => {
        const sql = read('supabase/migrations/20270122000000_platform_financial_guardian_erasure.sql');
        expect(sql).toContain("role IN ('admin', 'manager')");
        expect(sql).toContain('DELETE FROM public.patient_financial_guardians');
        expect(sql).not.toContain('public.leads');
        expect(read('src/lib/admin-audit.ts')).toContain("'leads.guardian_erase': 'leads:delete'");
        expect(read('src/app/(dashboard)/leads/payment-preference-actions.ts')).toContain("requireAuditedAdminAction('leads.guardian_erase')");
    });
});
