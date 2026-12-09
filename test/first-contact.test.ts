import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { firstContactText, firstNameOf, sanitizeFirstContactSettings } from '../src/config/whatsapp';

const read = (file: string) => readFileSync(file, 'utf8');

describe('first WhatsApp message to a lead registered by hand', () => {
    it('keeps the template settings in safe values', () => {
        expect(sanitizeFirstContactSettings({ templateName: ' Primeiro_Contato ', templateLanguage: 'pt_BR', withName: true, text: 'Olá, {{1}}!' }))
            .toEqual({ templateName: 'primeiro_contato', templateLanguage: 'pt_BR', withName: true, text: 'Olá, {{1}}!' });
        expect(sanitizeFirstContactSettings({ templateName: 'nome inválido!', templateLanguage: 'portuguese', withName: false, text: '  ' }))
            .toEqual({ templateName: null, templateLanguage: 'pt_BR', withName: false, text: null });
        expect(sanitizeFirstContactSettings(null).withName).toBe(true);
    });

    it('shows the approved text with the first name in the conversation', () => {
        const settings = sanitizeFirstContactSettings({ templateName: 'primeiro_contato', text: 'Olá, {{1}}! Podemos ajudar?' });
        expect(firstContactText(settings, 'Ana Maria Souza')).toBe('Olá, Ana! Podemos ajudar?');
        expect(firstContactText({ ...settings, text: null }, 'Ana')).toBe('[Modelo enviado: primeiro_contato]');
        expect(firstNameOf('  ')).toBe('tudo bem');
    });

    it('sends only the approved template, as the team, inside the organization', () => {
        const service = read('src/services/WhatsAppService.ts');
        const start = service.slice(service.indexOf('static async startConversation('), service.indexOf('static async testConnection('));
        expect(start).toContain('WhatsAppService.sendTemplateOn(line, to,');
        expect(start).not.toContain('sendTextOn(');
        expect(start).toContain("handled_by: 'human', assigned_to: userId");
        expect(start).toContain('const externalId = sent.waId || to;');
        expect(start).toContain("if (taken) return { ok: false");
        expect(service).toContain("waId: typeof waId === 'string'");
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        expect(actions).toMatch(/startLeadConversation[\s\S]*?requirePermission\('leads:edit'\)[\s\S]*?WhatsAppService\.startConversation\(organizationId/);
        const channels = read('src/app/(dashboard)/settings/channel-actions.ts');
        expect(channels).toMatch(/saveFirstContactSettings[\s\S]*?requireAuditedAdminAction\('channels\.whatsapp\.manage'\)/);
        expect(read('src/components/leads/LeadDrawer.tsx')).toContain('startLeadConversation(lead.id)');
    });
});

describe('booking from the lead sheet', () => {
    it('accepts a lead of the organization, with or without a conversation', () => {
        const actions = read('src/app/(dashboard)/atendimento/scheduling-actions.ts');
        expect(actions).toMatch(/requirePermission\('leads:edit'\)/);
        expect(actions).toContain('SchedulingService.leadContext(organizationId, target.leadId)');
        const scheduling = read('src/services/SchedulingService.ts');
        const lead = scheduling.slice(scheduling.indexOf('static async leadContext('), scheduling.indexOf('static blockedReason('));
        expect(lead).toContain(".eq('id', leadId).eq('organization_id', organizationId)");
        expect(lead).toContain(".eq('organization_id', organizationId).eq('lead_id', leadId)");
        expect(read('src/components/leads/LeadDrawer.tsx')).toContain("target={conversationId ? { conversationId } : { leadId: lead.id }}");
    });

    it('keeps simulated agendas away from real people', () => {
        const scheduling = read('src/services/SchedulingService.ts');
        expect(scheduling).toMatch(/providerFor\(settings\)\?\.simulated && !conversation\.isSimulated/);
        expect(scheduling).toMatch(/if \(provider\.simulated && !simulatedConversation\)/);
    });
});

describe('daily "no answer" rule', () => {
    it('is scheduled on the host once a day', () => {
        const vercel = JSON.parse(read('vercel.json')) as { crons?: { path: string; schedule: string }[] };
        expect(vercel.crons).toContainEqual({ path: '/api/cron/lead-inactivity', schedule: '0 11 * * *' });
    });
});
