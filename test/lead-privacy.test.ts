import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (file: string) => readFileSync(file, 'utf8');

describe('lead data requests (LGPD)', () => {
    const service = read('src/services/LeadService.ts');
    const actions = read('src/app/(dashboard)/leads/actions.ts');
    const audit = read('src/lib/admin-audit.ts');
    const drawer = read('src/components/leads/LeadDrawer.tsx');
    const slice = (start: string, end: string) => service.slice(service.indexOf(start), service.indexOf(end));

    it('lets only admins and managers export or erase, always audited', () => {
        expect(audit).toContain("'leads.data_export': 'leads:delete'");
        expect(audit).toContain("'leads.data_erase': 'leads:delete'");
        expect(actions).toMatch(/exportLeadData\(id: string\)[\s\S]*?isId\(id\)[\s\S]*?requireAuditedAdminAction\('leads\.data_export'\)/);
        expect(actions).toMatch(/eraseLeadData\(id: string\)[\s\S]*?isId\(id\)[\s\S]*?requireAuditedAdminAction\('leads\.data_erase'\)/);
        expect(actions).toMatch(/deleteLead\(id: string\)[\s\S]*?requirePermission\('leads:delete'\)/);
        expect(drawer).toContain("can('leads:delete') && <PrivacySection");
    });

    it('exports only the caller organization and leaves tenant columns out', () => {
        const data = slice('static async exportLeadData', 'static async eraseLeadData');
        expect(data).toContain("organization_id: _tenant, ...record");
        for (const table of ['leads', 'lead_events', 'activities', 'omnichannel_conversations', 'deals', 'proposals', 'omnichannel_messages', 'waitlist_entries']) {
            expect(data).toContain(`from('${table}')`);
        }
        expect(data.match(/\.from\(/g)?.length).toBe(data.match(/\.eq\('organization_id', organizationId\)/g)?.length);
        expect(data).toContain('.range(from, from + page - 1)');
    });

    it('erases conversations, tasks, appointments, the waiting list and the lead of the caller organization only', () => {
        const erase = slice('static async eraseLeadData', 'static async deleteLead');
        expect(erase).toContain('assertLeadInOrganization(organizationId, leadId)');
        expect(erase).toContain("from('waitlist_entries')");
        expect(erase).toContain("from('appointment_series')");
        expect(erase.match(/\.delete\(\)/g)?.length).toBe(7);
        expect(erase.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBe(8);
        expect(erase.indexOf("from('omnichannel_conversations')")).toBeLessThan(erase.indexOf("from('leads')"));
    });

    it('explains what is erased before doing it', () => {
        expect(drawer).toContain('Não dá para desfazer');
        expect(drawer).toContain('Excluir definitivamente');
    });
});
