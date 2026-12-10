import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { attendsPlan, matchingProfessionals, newProfessional, sanitizeSchedulingSettings, schedulingAgentNote, serviceFacts, servicePriceFor, servicePriceLines } from '../src/config/scheduling';
import { legacyAgentKnowledge, withAgendaKnowledge } from '../src/config/clinic-knowledge';
import { flowPlanId } from '../src/config/service-flow-runtime';
import { buildServiceAgentInstructions, sanitizeServiceAgentSettings } from '../src/config/service-agent';

const read = (path: string) => readFileSync(path, 'utf8');

const settings = sanitizeSchedulingSettings({
    healthPlans: [
        { id: 'pl-a', name: 'Plano A' },
        { id: 'pl-b', name: 'Plano B' },
        { id: 'pl-c', name: 'plano a' },
        { id: 'bad id!', name: 'Inválido' },
        { id: 'pl-d', name: '   ' },
    ],
    services: [
        { id: 's1', name: 'Psicoterapia individual', durationMinutes: 50, price: 150, planPrices: [
            { planId: 'pl-a', price: 90 }, { planId: 'pl-b', price: '' }, { planId: 'pl-a', price: 10 }, { planId: 'pl-x', price: 5 }, { planId: 'pl-b', price: 1 },
        ] },
        { id: 's2', name: 'Avaliação neuropsicológica', durationMinutes: 50, price: 1800, pricePeriod: 'month', planPrices: [{ planId: 'pl-b', price: -3 }] },
        { id: 's3', name: 'Triagem', durationMinutes: 50 },
    ],
});

describe('Planos de saúde e valor por plano em cada serviço', () => {
    it('keeps named, unique plans and only the plans of the list on each service', () => {
        expect(settings.healthPlans).toEqual([{ id: 'pl-a', name: 'Plano A' }, { id: 'pl-b', name: 'Plano B' }]);
        expect(settings.services[0].planPrices).toEqual([{ planId: 'pl-a', price: 90 }, { planId: 'pl-b', price: null }]);
        expect(settings.services[1].planPrices).toEqual([{ planId: 'pl-b', price: null }]);
        expect(settings.services[2].planPrices).toEqual([]);
        expect(sanitizeSchedulingSettings({}).healthPlans).toEqual([]);
    });

    it('gives the value of a service for particular and for each plan', () => {
        const [psico, neuro, triagem] = settings.services;
        expect(servicePriceFor(psico, null)).toBe(150);
        expect(servicePriceFor(psico, 'pl-a')).toBe(90);
        expect(servicePriceFor(psico, 'pl-b')).toBeNull();
        expect(servicePriceFor(triagem, 'pl-a')).toBeUndefined();
        expect(servicePriceLines(psico, settings.healthPlans).map((line) => [line.label, line.value.replace(/\s/g, ' ')])).toEqual([
            ['Particular', 'R$ 150,00 por sessão'],
            ['Plano A', 'R$ 90,00 por sessão'],
            ['Plano B', 'valor a confirmar com a equipe'],
        ]);
        expect(servicePriceLines(neuro, settings.healthPlans).map((line) => line.label)).toEqual(['Particular', 'Plano B']);
        expect(servicePriceLines(triagem, settings.healthPlans)).toEqual([]);
        expect(serviceFacts(psico, settings.services, settings.healthPlans).replace(/\s/g, ' '))
            .toBe('50 min; Particular: R$ 150,00 por sessão; Plano A: R$ 90,00 por sessão; Plano B: valor a confirmar com a equipe');
    });

    it('tells the assistant the plans and the values by plan; older plan names only in the assistant still count', () => {
        const agent = sanitizeServiceAgentSettings({ insurance: ['plano a', 'Plano Antigo'], pricePolicy: 'inform' });
        const merged = withAgendaKnowledge(agent, settings);
        expect(merged.insurance).toEqual(['Plano A', 'Plano B', 'Plano Antigo']);
        expect(merged.services.find((service) => service.name === 'Psicoterapia individual')?.details).toContain('Plano A: R$');
        expect(legacyAgentKnowledge(agent, settings).insurance).toEqual(['Plano Antigo']);
        const instructions = buildServiceAgentInstructions(merged, 'Clínica');
        expect(instructions).toContain('Convênios aceitos: Plano A, Plano B, Plano Antigo.');
        expect(instructions).toContain('Se o plano dela não aparece no serviço, não diga valor nem se cobre');
    });

    it('edits plans only in Configurações → Agenda and keeps the old assistant list from coming back', () => {
        const editor = read('src/components/settings/SchedulingSettings.tsx');
        expect(editor).toContain("plans: 'Planos de saúde'");
        expect(editor).toContain('Valor particular (R$)');
        const agentScreen = read('src/components/settings/ServiceAgentSettings.tsx');
        expect(agentScreen).toContain('/settings?tab=scheduling&area=plans');
        expect(agentScreen).not.toContain('id="agent-insurance"');
        const save = read('src/app/(dashboard)/settings/scheduling-actions.ts');
        expect(save).toContain('SettingsService.clearAssistantInsurance(organizationId, value.healthPlans.map((plan) => plan.name))');
        expect(read('src/components/inbox/SchedulingSheet.tsx')).toContain('data-qa-region="scheduling-prices"');
    });

    it('professionals attend every plan by default, also plans added later', () => {
        const base = { healthPlans: [{ id: 'pl-a', name: 'Plano A' }, { id: 'pl-b', name: 'Plano B' }], services: [{ id: 's1', name: 'Psicoterapia', durationMinutes: 50 }] };
        const agenda = sanitizeSchedulingSettings({ ...base, professionals: [
            { id: 'p1', name: 'Ana', serviceIds: ['s1'] },
            { id: 'p2', name: 'Bia', serviceIds: ['s1'], healthPlanIds: ['pl-a', 'pl-b', 'gone'] },
            { id: 'p3', name: 'Caio', serviceIds: ['s1'], healthPlanIds: ['pl-a'] },
        ] });
        expect(agenda.professionals.map((item) => item.healthPlanIds)).toEqual([null, null, ['pl-a']]);
        expect(newProfessional('p9', 'Nova', []).healthPlanIds).toBeNull();
        expect(attendsPlan(agenda.professionals[0], 'pl-new')).toBe(true);
        expect(attendsPlan(agenda.professionals[2], 'pl-b')).toBe(false);
        expect(matchingProfessionals(agenda, { serviceId: 's1', planId: 'pl-b' }).map((item) => item.name)).toEqual(['Ana', 'Bia']);
        expect(matchingProfessionals(agenda, { serviceId: 's1' })).toHaveLength(3);
        expect(schedulingAgentNote(agenda)).toContain('Caio (atende: Psicoterapia; planos: Plano A)');
        expect(schedulingAgentNote(agenda)).toContain('Ana (atende: Psicoterapia)');
        const state = { answers: { plano: { title: 'Qual plano', fieldLabel: 'Plano', outcome: 'accepted', outcomeLabel: 'Plano aceito', value: 'plano b', at: '' } } };
        expect(flowPlanId(state, agenda.healthPlans)).toBe('pl-b');
        expect(flowPlanId({ answers: {} }, agenda.healthPlans)).toBeNull();
        expect(read('src/components/settings/ProfessionalRecords.tsx')).toContain('data-qa-region="professional-plans"');
    });
});
