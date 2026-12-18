import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pendingNoShows, type TodayAppointment } from '../src/config/today';
import { computeCareByChannel, leadChannelOf } from '../src/config/lead-journey-report';
import { resolveLeadFunnel } from '../src/config/lead-funnel';

const read = (file: string) => readFileSync(file, 'utf8');

const appointment = (id: string, leadId: string | null, start: string, extra: Partial<TodayAppointment> = {}): TodayAppointment => ({
    id, start, end: start, serviceName: 'Avaliação', professionalName: 'Dra. Ana', professionalId: 'ana', serviceId: 'aval',
    status: 'confirmed', isSimulated: true, bookedBy: 'user', reminder: null, contactConfirmed: false, attendance: null,
    leadId, leadName: leadId ? `Pessoa ${leadId}` : null, ...extra,
} as TodayAppointment);

describe('Resume a conversation after 24 hours', () => {
    const service = read('src/services/WhatsAppService.ts');
    const resume = service.slice(service.indexOf('static async resumeConversation('), service.indexOf('static async startConversation('));

    it('sends only the approved template outside the window and the team takes over', () => {
        expect(resume).toContain('if (isInsideCustomerWindow(conversation.last_inbound_at)) return { ok: false');
        expect(resume).toContain("if (line?.kind === 'evolution' ? !settings.text : !settings.templateName) return { ok: false");
        // Cloud API: the approved template; Evolution (no templates) sends the template's text.
        expect(resume).toContain('WhatsAppService.sendTemplateOn(line, conversation.external_id');
        expect(resume).not.toContain('sendTextOn(');
        // Simulated conversations never leave the CRM.
        expect(resume).toContain('if (conversation.is_simulated) sent = await simulatedProvider.sendText(');
        expect(resume).toContain(".update({ handled_by: 'human', status: 'active' })");
        expect(resume).toContain(".is('assigned_to', null)");
        expect(resume.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBeGreaterThanOrEqual(3);
        expect(resume).toContain("automation: 'resume'");
    });

    it('is offered in the composer when the window is closed', () => {
        const actions = read('src/app/(dashboard)/atendimento/actions.ts');
        expect(actions).toMatch(/resumeInboxConversation[\s\S]*?requirePermission\('leads:edit'\)[\s\S]*?WhatsAppService\.resumeConversation\(organizationId, conversationId, userId\)/);
        const ui = read('src/components/inbox/ServiceInbox.tsx');
        expect(ui).toContain('Retomar com o modelo aprovado');
        expect(ui).toContain('resumeInboxConversation(conversation.id)');
    });
});

describe('People who missed and were not booked again', () => {
    it('keeps the latest miss per person without a later appointment', () => {
        const list = pendingNoShows([
            appointment('a1', 'ana', '2026-11-20T13:00:00Z', { attendance: 'no_show' }),
            appointment('a2', 'ana', '2026-11-25T13:00:00Z', { attendance: 'no_show' }),
            appointment('b1', 'bia', '2026-11-21T13:00:00Z', { attendance: 'no_show' }),
            appointment('b2', 'bia', '2026-12-03T13:00:00Z'),
            appointment('c1', 'caio', '2026-11-22T13:00:00Z', { attendance: 'no_show' }),
            appointment('c2', 'caio', '2026-12-04T13:00:00Z', { status: 'cancelled' }),
            appointment('d1', 'davi', '2026-11-23T13:00:00Z', { attendance: 'attended' }),
            appointment('e1', null, '2026-11-24T13:00:00Z', { attendance: 'no_show' }),
        ]);
        expect(list.map((item) => [item.leadId, item.appointmentId])).toEqual([['ana', 'a2'], ['caio', 'c1']]);
        expect(list[0]).toMatchObject({ leadName: 'Pessoa ana', serviceName: 'Avaliação', professionalName: 'Dra. Ana' });
    });

    it('drops people who left the journey', () => {
        const items = [appointment('a1', 'ana', '2026-11-20T13:00:00Z', { attendance: 'no_show' })];
        expect(pendingNoShows(items, () => 'lost')).toEqual([]);
        expect(pendingNoShows(items, () => 'closed')).toEqual([]);
        expect(pendingNoShows(items, () => 'open')).toHaveLength(1);
    });

    it('shows on Hoje with Remarcar', () => {
        const actions = read('src/app/(dashboard)/hoje/actions.ts');
        expect(actions).toContain('pendingNoShows(recent');
        expect(actions).toContain("requirePermission('leads:edit')");
        const view = read('src/components/today/TodayView.tsx');
        expect(view).toContain('Faltaram e ainda não remarcaram');
        expect(view).toContain('target={{ leadId: rebooking.leadId }}');
    });
});

describe('Care indicators by channel', () => {
    const funnel = resolveLeadFunnel({ preset: 'psychology_clinic' });
    const lead = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
        id, status, source: null, owner_id: null, lost_reason: null, created_at: '2026-11-01T00:00:00Z', utm_source: null, utm_medium: null, ...extra,
    });

    it('names the channel from the WhatsApp intake marks', () => {
        expect(leadChannelOf({ source: 'Instagram', utm_source: 'instagram', utm_medium: 'click_to_whatsapp' }).label).toBe('Anúncio (Instagram)');
        expect(leadChannelOf({ source: 'Facebook', utm_source: 'facebook', utm_medium: 'post_to_whatsapp' }).label).toBe('Anúncio (Facebook)');
        expect(leadChannelOf({ source: 'Instagram', utm_source: 'instagram', utm_medium: 'profile_to_whatsapp' }).label).toBe('Perfil do Instagram');
        expect(leadChannelOf({ source: 'WhatsApp', utm_source: 'whatsapp', utm_medium: null }).label).toBe('WhatsApp direto');
        expect(leadChannelOf({ source: 'Indicação' }).label).toBe('Cadastro manual: Indicação');
        expect(leadChannelOf({ source: null }).label).toBe('Cadastro manual');
    });

    it('counts booked, came, missed, no answer and final stage per channel', () => {
        const ad = { utm_source: 'instagram', utm_medium: 'click_to_whatsapp' };
        const rows = computeCareByChannel(funnel, [
            lead('1', 'Avaliação agendada', ad),
            lead('2', 'Convertido', ad),
            lead('3', 'Perdido', { ...ad, lost_reason: 'Sem resposta' }),
            lead('4', 'Novo', { source: 'Indicação' }),
        ], [
            { lead_id: '1', attendance: 'no_show' },
            { lead_id: '2', attendance: 'attended' },
            { lead_id: '9', attendance: 'attended' },
        ]);
        expect(rows).toEqual([
            { key: 'ad:Instagram', label: 'Anúncio (Instagram)', leads: 3, booked: 2, attended: 1, noShow: 1, noAnswer: 1, won: 1 },
            { key: 'manual:indicação', label: 'Cadastro manual: Indicação', leads: 1, booked: 0, attended: 0, noShow: 0, noAnswer: 0, won: 0 },
        ]);
    });

    it('appears in Indicadores only with an agenda', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        expect(actions).toContain("if (scheduling && scheduling.provider !== 'none')");
        expect(actions).toContain('computeCareByChannel(funnel, leads, visits)');
        expect(read('src/components/leads/LeadJourneyReport.tsx')).toContain('Do primeiro contato à consulta, por canal');
        const service = read('src/services/SchedulingService.ts');
        const attendance = service.slice(service.indexOf('static async attendanceOf'));
        expect(attendance).toContain(".eq('organization_id', organizationId).in('lead_id'");
    });
});

describe('Interest, unit and payment method from the conversation', () => {
    it('saves only these fields of a lead of the organization', () => {
        const actions = read('src/app/(dashboard)/atendimento/actions.ts');
        const update = actions.slice(actions.indexOf('export async function updateInboxLeadDetails'));
        expect(update).toContain("requirePermission('leads:edit')");
        expect(update).toContain('LeadService.getLeadProfile(organizationId, leadId)');
        expect(update).toContain('.slice(0, 120)');
        expect(update).toContain("Object.prototype.hasOwnProperty.call(details, key)");
        expect(update).toContain("if (has('interest')) updates.interest");
        expect(update).toContain("if (has('unit')) updates.unit");
        expect(update).toContain('PaymentService.setLeadMethod(organizationId, leadId, details.payment_method, userId)');
        expect(update).not.toContain('status');
        const panel = read('src/components/inbox/ContactPanel.tsx');
        expect(panel).toContain("updateInboxLeadDetails(leadId, { [field === 'paymentMethod' ? 'payment_method' : field]: value })");
        expect(panel).toContain('function EditableFact');
        expect(actions).toContain('unitOptions: leadInterestOptions(agent?.units ?? [])');
    });
});
