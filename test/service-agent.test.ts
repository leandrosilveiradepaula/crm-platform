import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    SERVICE_AGENT_LIMITS,
    buildServiceAgentInstructions,
    defaultServiceAgentSettings,
    sanitizeServiceAgentSettings,
    serviceAgentFixedRules,
} from '../src/config/service-agent';

const read = (f: string) => readFileSync(f, 'utf8');

describe('service agent configuration', () => {
    it('starts empty and neutral; health rules follow the organization default', () => {
        const generic = sanitizeServiceAgentSettings(null);
        expect(generic).toEqual(defaultServiceAgentSettings(false));
        expect(generic.services).toEqual([]);
        expect(sanitizeServiceAgentSettings(null, true).healthMode).toBe(true);
        expect(sanitizeServiceAgentSettings({ healthMode: false }, true).healthMode).toBe(false);
    });

    it('bounds and cleans whatever comes from the client', () => {
        const value = sanitizeServiceAgentSettings({
            assistantName: '   ',
            tone: 'sarcastic',
            pricePolicy: 'always',
            services: [{ name: '  Psicoterapia  ', details: 'x'.repeat(1000) }, { name: '', details: 'sem nome' }, 'lixo'],
            units: [{ name: 'Centro', modality: 'teleport' }],
            insurance: ['Plano A', 'plano a', '', 42],
            faq: [{ question: 'Atende sábado?', answer: '' }, { question: 'Tem estacionamento?', answer: 'Sim.' }],
            handoffTopics: [],
            injected: 'ignored',
        });
        expect(value.assistantName).toBe('Assistente virtual');
        expect(value.tone).toBe('professional');
        expect(value.pricePolicy).toBe('handoff');
        expect(value.services).toEqual([{ name: 'Psicoterapia', details: 'x'.repeat(SERVICE_AGENT_LIMITS.details) }]);
        expect(value.units[0].modality).toBe('in_person');
        expect(value.insurance).toEqual(['Plano A']);
        expect(value.faq).toEqual([{ question: 'Tem estacionamento?', answer: 'Sim.', assistant: true }]);
        expect(value.handoffTopics).toEqual([]);
        expect(value).not.toHaveProperty('injected');
        const many = sanitizeServiceAgentSettings({ services: Array.from({ length: 50 }, (_, i) => ({ name: `S${i}` })) });
        expect(many.services).toHaveLength(SERVICE_AGENT_LIMITS.services);
    });

    it('sends the privacy notice, bounded, only when the organization writes one', () => {
        const base = sanitizeServiceAgentSettings({ healthMode: true });
        expect(base.privacyNotice).toBe('');
        expect(buildServiceAgentInstructions(base)).not.toContain('Aviso de privacidade');
        const withNotice = sanitizeServiceAgentSettings({ privacyNotice: '  Seus dados ficam protegidos.  ' + 'x'.repeat(2000) });
        expect(withNotice.privacyNotice.length).toBe(SERVICE_AGENT_LIMITS.privacyNotice);
        const notice = sanitizeServiceAgentSettings({ privacyNotice: 'Seus dados ficam protegidos.' });
        expect(buildServiceAgentInstructions(notice)).toContain('na primeira resposta de cada conversa, inclua este aviso com estas palavras: "Seus dados ficam protegidos."');
    });

    it('always applies the fixed rules; health organizations get the crisis protocol', () => {
        expect(serviceAgentFixedRules({ healthMode: false }).join(' ')).toContain('assistente virtual');
        expect(serviceAgentFixedRules({ healthMode: false }).join(' ')).not.toContain('CVV');
        const health = serviceAgentFixedRules({ healthMode: true }).join(' ');
        expect(health).toContain('CVV (188');
        expect(health).toContain('Não faz atendimento, triagem clínica, diagnóstico');
    });

    it('builds the instructions only from the configuration and the fixed rules', () => {
        const text = buildServiceAgentInstructions(sanitizeServiceAgentSettings({
            assistantName: 'Lia', tone: 'welcoming', pricePolicy: 'inform', healthMode: true,
            services: [{ name: 'Avaliação', details: '50 minutos' }],
            units: [{ name: 'Zona Sul', modality: 'both', hours: 'seg a sex, 8h às 20h' }],
            insurance: ['Plano A'], faq: [{ question: 'Atende on-line?', answer: 'Sim.' }],
        }), 'Organização Exemplo');
        expect(text).toContain('Você é Lia, o assistente virtual de atendimento de Organização Exemplo.');
        expect(text).toContain('- Avaliação: 50 minutos');
        expect(text).toContain('- Zona Sul (Presencial e on-line; seg a sex, 8h às 20h)');
        expect(text).toContain('Convênios aceitos: Plano A.');
        expect(text).toContain('Valores: informe apenas os valores descritos nos serviços e nas respostas validadas abaixo.');
        expect(text).toContain('CVV (188');
        expect(text.toLowerCase()).not.toMatch(/winnicott|infodive/);
    });

    it('saves only through an audited admin action and per organization', () => {
        expect(read('src/lib/admin-audit.ts')).toContain("'service_agent.save': 'settings:manage_organization'");
        const actions = read('src/app/(dashboard)/settings/actions.ts');
        expect(actions).toContain("requireAuditedAdminAction('service_agent.save')");
        expect(actions).toMatch(/getServiceAgentSettings\(\) \{\n\s+const \{ organizationId \} = await requirePermission\('settings:manage_organization'\)/);
        const service = read('src/services/SettingsService.ts');
        expect(service).toContain('const value = { ...sanitizeServiceAgentSettings(settings), services: stored.services, units: stored.units, insurance: stored.insurance };');
        expect(service).toContain('key: SERVICE_AGENT_SETTINGS_KEY');
    });

    it('is honest that the assistant is not connected yet', () => {
        const ui = read('src/components/settings/ServiceAgentSettings.tsx');
        expect(ui).toContain('O assistente ainda não está conectado.');
        // The assistant has one place: the old Configurações → Assistente link opens Agente de IA.
        expect(read('src/app/(dashboard)/settings/client-page.tsx')).not.toContain('<TabsTrigger value="assistant">');
        expect(read('src/app/(dashboard)/settings/page.tsx')).toContain("if (tab === 'assistant') redirect('/assistente');");
    });
});

describe('assistant in an ongoing conversation', () => {
    it('introduces itself only once and hands over without offering to', async () => {
        const { whatsappAgentNote, isOngoingAgentConversation, AGENT_ONGOING_NOTE } = await import('../src/config/whatsapp');
        expect(serviceAgentFixedRules({ healthMode: false }).join(' ')).toContain('não se apresenta de novo');
        expect(serviceAgentFixedRules({ healthMode: false }).join(' ')).toContain('nunca inventa dados');
        expect(isOngoingAgentConversation([{ role: 'user' }])).toBe(false);
        expect(isOngoingAgentConversation([{ role: 'user' }, { role: 'assistant' }, { role: 'user' }])).toBe(true);
        expect(whatsappAgentNote(null)).not.toContain(AGENT_ONGOING_NOTE);
        expect(whatsappAgentNote(null, { ongoing: true })).toContain('não se apresente de novo');
        expect(whatsappAgentNote(null)).toContain('Não pergunte se o contato quer ser encaminhado');
    });
});
