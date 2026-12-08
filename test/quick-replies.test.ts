import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { filterQuickReplies, insertQuickReply, quickRepliesFrom } from '../src/config/quick-replies';
import { leadInterestOptions } from '../src/config/lead-journey';
import { buildServiceAgentInstructions, sanitizeServiceAgentSettings } from '../src/config/service-agent';

const read = (file: string) => readFileSync(file, 'utf8');

const settings = {
    faq: [
        { question: 'Atende convênio?', answer: 'Sim, alguns. Veja a lista de convênios.' },
        { question: '', answer: 'sem pergunta' },
        { question: 'Sem resposta', answer: '  ' },
    ],
    units: [
        { name: 'Centro', address: 'Rua A, 100', modality: 'in_person' as const, hours: 'Seg a sex, 8h às 18h' },
        { name: 'Sem endereço', address: '', modality: 'online' as const, hours: '' },
    ],
    insurance: ['Unimed', 'Bradesco', ' SulAmérica '],
    services: [{ name: 'Avaliação inicial', details: 'R$ 200, 50 minutos' }, { name: 'Sessão', details: '' }],
    teamHours: 'Seg a sex, 8h às 18h',
};

describe('Quick replies', () => {
    it('come from the assistant configuration, skipping incomplete items', () => {
        const replies = quickRepliesFrom(settings);
        expect(replies.map((reply) => reply.id)).toEqual(['faq-0', 'unit-0', 'insurance', 'services', 'hours']);
        expect(replies[0]).toMatchObject({ title: 'Atende convênio?', text: 'Sim, alguns. Veja a lista de convênios.', group: 'Resposta pronta' });
        expect(replies[1].text).toBe('Centro: Rua A, 100. Seg a sex, 8h às 18h.');
        expect(replies[2].text).toBe('Atendemos Unimed, Bradesco e SulAmérica.');
        expect(replies[3].text).toBe('Nossos serviços:\n• Avaliação inicial: R$ 200, 50 minutos\n• Sessão');
        expect(replies[4].text).toBe('Nosso horário de atendimento: Seg a sex, 8h às 18h.');
        expect(quickRepliesFrom({ faq: [], units: [], insurance: [], services: [], teamHours: '' })).toEqual([]);
    });

    it('search ignores case and accents and needs every word', () => {
        const replies = quickRepliesFrom(settings);
        expect(filterQuickReplies(replies, 'ENDERECO').map((reply) => reply.id)).toEqual(['unit-0']);
        expect(filterQuickReplies(replies, 'convenio').map((reply) => reply.id)).toEqual(['faq-0', 'insurance']);
        expect(filterQuickReplies(replies, 'avaliação 200').map((reply) => reply.id)).toEqual(['services']);
        expect(filterQuickReplies(replies, '   ')).toHaveLength(replies.length);
    });

    it('go into the message box for review, after what is already typed', () => {
        expect(insertQuickReply('', 'Texto')).toBe('Texto');
        expect(insertQuickReply('Olá, Ana!  \n', 'Texto')).toBe('Olá, Ana!\n\nTexto');
    });

    it('are loaded by the inbox with its permission and shown in the reply composer', () => {
        const actions = read('src/app/(dashboard)/atendimento/actions.ts');
        const get = actions.slice(actions.indexOf('export async function getQuickReplies'));
        expect(get).toContain("requirePermission('leads:edit')");
        expect(get).toContain('SettingsService.getServiceAgentSettings(organizationId)');
        expect(get).toContain('quickRepliesFrom(settings)');
        const inbox = read('src/components/inbox/ServiceInbox.tsx');
        expect(inbox).toContain("{mode === 'reply' && (");
        expect(inbox).toContain('<QuickReplyPicker');
        expect(inbox).toContain('disabled={!insideWindow || closed}');
        expect(inbox).toContain('insertQuickReply(current, text)');
        const picker = read('src/components/inbox/QuickReplyPicker.tsx');
        expect(picker).toContain('Respostas prontas');
        expect(picker).toContain('/assistente?area=knowledge');
    });

    it('are the same answers the assistant is told to follow', () => {
        const config = sanitizeServiceAgentSettings({ faq: [{ question: 'Atende convênio?', answer: 'Sim, alguns.' }] });
        const instructions = buildServiceAgentInstructions(config, 'Clínica');
        expect(instructions).toContain('as mesmas que a equipe usa');
        expect(instructions).toContain('Assunto: Atende convênio?');
        expect(instructions).toContain('Resposta: Sim, alguns.');
        expect(read('src/components/settings/ServiceAgentSettings.tsx')).toContain('O assistente de IA também usa esta resposta');
    });

    it('can be only for the team: the assistant leaves those out, the composer keeps them', () => {
        const config = sanitizeServiceAgentSettings({
            pricePolicy: 'handoff',
            faq: [
                { question: 'Saudação', answer: 'Olá, seja bem-vindo(a)!', assistant: false },
                { question: 'Endereços', answer: 'Zona Norte: Rua A, 1.' },
            ],
        });
        expect(config.faq.map((item) => item.assistant)).toEqual([false, true]);
        const instructions = buildServiceAgentInstructions(config, 'Clínica');
        expect(instructions).not.toContain('Saudação');
        expect(instructions).toContain('Assunto: Endereços');
        expect(instructions).toContain('mesmo que apareçam nas respostas abaixo');
        expect(quickRepliesFrom(config).map((reply) => reply.title)).toEqual(['Saudação', 'Endereços']);
    });

    it('hold long texts like the ones brought from another inbox', () => {
        const long = 'a'.repeat(2400);
        const config = sanitizeServiceAgentSettings({ faq: Array.from({ length: 40 }, (_, i) => ({ question: `Modelo ${i}`, answer: long })) });
        expect(config.faq).toHaveLength(40);
        expect(config.faq[0].answer).toHaveLength(2400);
    });
});

describe('Lead interest', () => {
    it('lists the services of the agenda and the assistant without repeats', () => {
        expect(leadInterestOptions(
            [{ name: 'Avaliação inicial' }, { name: 'Psicoterapia' }],
            [{ name: 'avaliação inicial' }, { name: ' Orientação de pais ' }, { name: '' }],
        )).toEqual(['Avaliação inicial', 'Psicoterapia', 'Orientação de pais']);
        expect(leadInterestOptions([], [])).toEqual([]);
    });

    it('is offered in the lead form, falling back to the product lines', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        const get = actions.slice(actions.indexOf('export async function getLeadInterestOptions'), actions.indexOf('export async function getLeads'));
        expect(get).toContain('requireSessionContext()');
        expect(get).toContain('leadInterestOptions(scheduling?.services ?? [], agent?.services ?? [])');
        const form = read('src/components/leads/LeadFormModal.tsx');
        expect(form).toContain('...(services.length ? services : [vocabulary.lineHardware');
        expect(form).toContain('...(formData.interest ? [formData.interest] : [])');
        expect(read('src/app/(dashboard)/leads/page.tsx')).toContain('interestOptions={interestOptions}');
    });

    it('is filled with the booked service when empty', () => {
        const service = read('src/services/SchedulingService.ts');
        const book = service.slice(service.indexOf('static async book'), service.indexOf('private static async moveLead'));
        expect(book).toContain(".update({ interest: slot.serviceName })");
        expect(book).toContain(".eq('id', input.leadId).eq('organization_id', organizationId).or('interest.is.null,interest.eq.')");
    });
});
