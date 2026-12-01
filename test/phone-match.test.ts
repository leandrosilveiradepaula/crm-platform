import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { phoneMatchKey, phoneSearchFragment, samePhone } from '../src/lib/phone-match';
import { phoneFromWaId, whatsappLeadOrigin } from '../src/config/whatsapp';

const read = (file: string) => readFileSync(file, 'utf8');

describe('phone matching between WhatsApp and the team', () => {
    it('matches the same Brazilian number in any format', () => {
        const typed = '(11) 98888-7777';
        for (const other of ['11988887777', '+55 11 98888-7777', '5511988887777', '011 98888 7777', '(11) 8888-7777']) {
            expect(samePhone(typed, other)).toBe(true);
        }
    });

    it('matches WhatsApp ids that come without the mobile 9', () => {
        expect(samePhone('(21) 99876-5432', phoneFromWaId('552198765432'))).toBe(true);
        expect(samePhone('(21) 99876-5432', phoneFromWaId('5521998765432'))).toBe(true);
    });

    it('keeps different numbers and area codes apart', () => {
        expect(samePhone('(11) 98888-7777', '(21) 98888-7777')).toBe(false);
        expect(samePhone('(11) 98888-7777', '(11) 98888-7776')).toBe(false);
        expect(samePhone('', '')).toBe(false);
        expect(samePhone('123', '123')).toBe(false);
        expect(phoneMatchKey(null)).toBeNull();
        expect(phoneMatchKey('+44 20 7946 0958')).toBe('intl:442079460958');
    });

    it('searches by the last four digits, present in every stored format', () => {
        expect(phoneSearchFragment('+55 (11) 98888-7777')).toBe('7777');
        expect(phoneSearchFragment('12')).toBeNull();
    });
});

describe('origin of leads that arrive on WhatsApp', () => {
    it('reads Instagram from the prefilled text of the profile link', () => {
        expect(whatsappLeadOrigin(null, 'Olá! Vim pelo Instagram')).toMatchObject({ source: 'Instagram', utm_source: 'instagram', utm_medium: 'profile_to_whatsapp' });
        expect(whatsappLeadOrigin(null, 'vi vocês no insta')).toMatchObject({ source: 'Instagram' });
        expect(whatsappLeadOrigin(null, 'Oi, quero marcar uma consulta')).toMatchObject({ source: 'WhatsApp', utm_medium: null });
        expect(whatsappLeadOrigin(null, 'instalação')).toMatchObject({ source: 'WhatsApp' });
    });

    it('keeps the ad data ahead of the text', () => {
        const ad = { sourceUrl: 'https://www.instagram.com/p/x/', sourceId: '9', sourceType: 'ad', headline: 'Campanha', body: null, ctwaClid: null };
        expect(whatsappLeadOrigin(ad, 'vim pelo instagram')).toMatchObject({ source: 'Instagram', utm_medium: 'click_to_whatsapp', utm_campaign: 'Campanha' });
    });
});

describe('one person, one lead', () => {
    const service = read('src/services/WhatsAppService.ts');
    const leadFor = service.slice(service.indexOf('private static async leadFor('), service.indexOf('private static async markAnswered('));

    it('links a first WhatsApp message to the lead the team registered, never for simulations', () => {
        expect(leadFor).toMatch(/if \(!simulated\) \{[\s\S]*LeadService\.findByPhone\(organizationId, phone\)/);
        expect(leadFor.indexOf('findByPhone')).toBeLessThan(leadFor.indexOf('createIntegrationLead'));
        expect(leadFor).toContain(".or('source.is.null,source.eq.')");
        expect(service).toContain('leadFor(organizationId, inbound, `whatsapp:${externalId}`, simulated)');
        expect(service).toContain('A conversa foi ligada ao lead existente.');
    });

    it('moves a new lead to the contact step on the first reply only from the first step', () => {
        const mark = service.slice(service.indexOf('private static async markAnswered('), service.indexOf('static async receive('));
        expect(mark).toContain(".eq('status', LEAD_STATUS_NEW)");
        expect(mark).toContain("kind: 'stage', fromStatus: LEAD_STATUS_NEW, toStatus: LEAD_STATUS_CONTACTED");
        expect(service).toMatch(/storeOutbound\(organizationId, conversationId, 'human'[\s\S]{0,200}markAnswered/);
        const automated = service.slice(service.indexOf('static async sendAutomated('), service.indexOf('private static async handToTeam('));
        expect(automated).not.toContain('markAnswered');
    });

    it('warns, without blocking, when the team types a phone already in use', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        const lead = read('src/services/LeadService.ts');
        const form = read('src/components/leads/LeadFormModal.tsx');
        expect(actions).toMatch(/findLeadsWithPhone[\s\S]*?requireSessionContext\(\)[\s\S]*?LeadService\.findByPhone\(organizationId/);
        expect(lead).toMatch(/findByPhone[\s\S]*?\.eq\('organization_id', organizationId\)\.ilike\('phone'/);
        expect(form).toContain('if (await phoneAlreadyUsed()) return;');
        expect(form).toContain('phone === confirmedPhone');
    });

    it('opens the inbox conversation from the lead sheet when there is one', () => {
        const drawer = read('src/components/leads/LeadDrawer.tsx');
        expect(drawer).toContain('/atendimento?conversa=${conversationId}');
        expect(read('src/app/(dashboard)/leads/actions.ts')).toMatch(/getLeadConversationId[\s\S]*?requirePermission\('leads:edit'\)/);
    });

    it('brings back to the first column a lead that had left the journey and writes again', () => {
        const reopen = service.slice(service.indexOf('private static async reopenOnReturn('), service.indexOf('static async receive('));
        expect(reopen).toContain("if (kind !== 'lost' && kind !== 'closed') return;");
        expect(reopen).toContain('const target = funnel.stages[0].key;');
        expect(reopen).toContain(".eq('status', status).select('id')");
        expect(reopen).toContain("actorType: 'system'");
        const receive = service.slice(service.indexOf('static async receive('), service.indexOf('static async applyStatus('));
        expect(receive.indexOf('reopenOnReturn')).toBeGreaterThan(receive.indexOf("message.error.code === '23505'"));
    });
});
