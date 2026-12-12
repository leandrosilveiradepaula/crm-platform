import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { attendsPlan, matchingProfessionals, newProfessional, sanitizeSchedulingSettings, schedulingAgentNote, serviceFacts, servicePriceFor, servicePriceLines, toggleProfessionalPlan } from '../src/config/scheduling';
import { legacyAgentKnowledge, withAgendaKnowledge } from '../src/config/clinic-knowledge';
import { advanceServiceFlow, flowHasUnresolvedPlan, flowPlanId, resolveServiceFlowAnswer, sanitizeServiceFlowState, startServiceFlowState } from '../src/config/service-flow-runtime';
import { defaultServiceFlows } from '../src/config/service-flows';
import { EMPTY_PROFESSIONAL_RECORD, unregisteredProfessionalPlans, type ProfessionalProfile } from '../src/config/professional-profile';
import { buildServiceAgentInstructions, sanitizeServiceAgentSettings } from '../src/config/service-agent';

const read = (path: string) => readFileSync(path, 'utf8');

const settings = sanitizeSchedulingSettings({
    healthPlans: [
        { id: 'pl-a', name: 'Plano A', copayInPix: true },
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
        expect(settings.healthPlans).toEqual([{ id: 'pl-a', name: 'Plano A', copayInPix: true }, { id: 'pl-b', name: 'Plano B', copayInPix: false }]);
        expect(settings.services[0].planPrices).toEqual([{ planId: 'pl-a', copayPerSession: 90, clinicSessionPrice: null }, { planId: 'pl-b', copayPerSession: null, clinicSessionPrice: null }]);
        expect(settings.services[1].planPrices).toEqual([{ planId: 'pl-b', copayPerSession: null, clinicSessionPrice: null }]);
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
            ['Plano A', 'coparticipação de R$ 90,00 por sessão'],
            ['Plano B', 'coparticipação não cobrada pela clínica via Pix'],
        ]);
        expect(servicePriceLines(neuro, settings.healthPlans).map((line) => line.label)).toEqual(['Particular', 'Plano B']);
        expect(servicePriceLines(triagem, settings.healthPlans)).toEqual([]);
        expect(serviceFacts(psico, settings.services, settings.healthPlans).replace(/\s/g, ' '))
            .toBe('50 min; Particular: R$ 150,00 por sessão; Plano A: coparticipação de R$ 90,00 por sessão; Plano B: coparticipação não cobrada pela clínica via Pix');
    });

    it('tells the assistant the plans and the values by plan; older plan names only in the assistant still count', () => {
        const agent = sanitizeServiceAgentSettings({ insurance: ['plano a', 'Plano Antigo'], pricePolicy: 'inform' });
        const merged = withAgendaKnowledge(agent, settings);
        expect(merged.insurance).toEqual(['Plano A', 'Plano B', 'Plano Antigo']);
        expect(merged.services.find((service) => service.name === 'Psicoterapia individual')?.details).toContain('Plano A: coparticipação de R$');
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
        expect(agenda.professionals.map((item) => item.healthPlanIds)).toEqual([null, ['pl-a', 'pl-b'], ['pl-a']]);
        expect(newProfessional('p9', 'Nova', []).healthPlanIds).toBeNull();
        expect(attendsPlan(agenda.professionals[0], 'pl-new')).toBe(true);
        expect(attendsPlan(agenda.professionals[2], 'pl-b')).toBe(false);
        expect(attendsPlan(agenda.professionals[1], 'pl-new')).toBe(false);
        expect(matchingProfessionals(agenda, { serviceId: 's1', planId: 'pl-b' }).map((item) => item.name)).toEqual(['Ana', 'Bia']);
        expect(matchingProfessionals(agenda, { serviceId: 's1' })).toHaveLength(3);
        expect(schedulingAgentNote(agenda)).toContain('Caio (atende: Psicoterapia; planos: Plano A)');
        expect(schedulingAgentNote(agenda)).toContain('Ana (atende: Psicoterapia)');
        const state = { answers: { plano: { title: 'Qual plano', fieldLabel: 'Plano', outcome: 'accepted', outcomeLabel: 'Plano aceito', value: 'plano b', at: '' } } };
        const flow = defaultServiceFlows().flows[0];
        expect(flowPlanId(state, agenda.healthPlans, flow)).toBe('pl-b');
        expect(flowPlanId({ answers: {} }, agenda.healthPlans, flow)).toBeNull();
        expect(read('src/components/settings/ProfessionalRecords.tsx')).toContain('data-qa-region="professional-plans"');
    });

    it('preserves an explicit restriction after removing all excluded plans', () => {
        const base = { healthPlans: [{ id: 'pl-a', name: 'Plano A' }], professionals: [{ id: 'p1', name: 'Ana', healthPlanIds: ['pl-a'] }] };
        const reduced = sanitizeSchedulingSettings(base);
        expect(reduced.professionals[0].healthPlanIds).toEqual(['pl-a']);
        expect(attendsPlan(reduced.professionals[0], 'pl-new')).toBe(false);
        const empty = sanitizeSchedulingSettings({ ...base, healthPlans: [], professionals: [{ id: 'p1', name: 'Ana', healthPlanIds: [] }] });
        expect(empty.professionals[0].healthPlanIds).toEqual([]);
        expect(attendsPlan(empty.professionals[0], 'pl-new')).toBe(false);
    });

    it('saves an unchecked plan and restores all-future-plan default when checked again', () => {
        const planIds = ['pl-a', 'pl-b'];
        const base = { healthPlans: [{ id: 'pl-a', name: 'A' }, { id: 'pl-b', name: 'B' }], professionals: [{ id: 'p1', name: 'Ana' }] };
        const unchecked = toggleProfessionalPlan({ healthPlanIds: null }, planIds, 'pl-b', false);
        const saved = sanitizeSchedulingSettings({ ...base, professionals: [{ id: 'p1', name: 'Ana', healthPlanIds: unchecked }] });
        expect(saved.professionals[0].healthPlanIds).toEqual(['pl-a']);
        const checked = toggleProfessionalPlan(saved.professionals[0], planIds, 'pl-b', true);
        const savedAgain = sanitizeSchedulingSettings({ ...base, professionals: [{ id: 'p1', name: 'Ana', healthPlanIds: checked }] });
        expect(savedAgain.professionals[0].healthPlanIds).toBeNull();
        expect(attendsPlan(savedAgain.professionals[0], 'pl-new')).toBe(true);
    });

    it('keeps a plan identity across renames and ignores unrelated accepted choices', () => {
        const settings = defaultServiceFlows();
        const flow = settings.flows[0];
        const insurance = flow.steps.find((step) => step.kind === 'insurance')!;
        const context = { insurance: ['Plano A'], services: [], units: [], scheduling: { services: [], professionals: [], healthPlans: [{ id: 'pl-a', name: 'Plano A' }] }, canBook: true };
        const state = startServiceFlowState('new_contact', { ...settings, flows: [{ ...flow, enabled: true }] });
        const resolution = resolveServiceFlowAnswer(insurance, { plano: 'Plano A' }, context);
        if (!resolution.ok) throw new Error(resolution.message);
        const saved = advanceServiceFlow(flow, insurance, state, resolution, context, '2026-12-11T10:00:00Z').state;
        const restored = sanitizeServiceFlowState({ ...saved, answers: { ...saved.answers, pagamento: { title: 'Outro', fieldLabel: 'Outro', outcome: 'accepted', outcomeLabel: '', value: 'Outra resposta', at: '2026-12-11T10:01:00Z' } } });
        expect(flowPlanId(restored, [{ id: 'pl-a', name: 'Plano renomeado' }], flow)).toBe('pl-a');
        expect(flowHasUnresolvedPlan(restored, [], flow)).toBe(true);
        expect(flowHasUnresolvedPlan(restored, [{ id: 'pl-a', name: 'Plano renomeado' }], flow)).toBe(false);
        const legacy = { answers: { plano: { title: 'Plano', fieldLabel: 'Plano', outcome: 'accepted', outcomeLabel: '', value: 'Nome antigo', at: '2026-12-11T10:00:00Z' } } };
        expect(flowHasUnresolvedPlan(legacy, [{ id: 'pl-a', name: 'Plano A' }], flow)).toBe(true);
        const secondPlan = { ...flow.steps.find((step) => step.kind === 'insurance')!, id: 'novo-plano' };
        const twoPlans = { steps: [...flow.steps, secondPlan] };
        const rejectedLater = { answers: { ...legacy.answers, 'novo-plano': { ...legacy.answers.plano, outcome: 'not_accepted', at: '2026-12-11T10:01:00Z' } } };
        expect(flowPlanId(rejectedLater, [{ id: 'pl-a', name: 'Nome antigo' }], twoPlans)).toBeNull();
        expect(flowHasUnresolvedPlan(rejectedLater, [{ id: 'pl-a', name: 'Nome antigo' }], twoPlans)).toBe(false);
    });

    it('keeps imported plan coverage unknown until it is reviewed', () => {
        const imported = sanitizeSchedulingSettings({ healthPlans: [{ id: 'pl-a', name: 'Plano A', coveragePending: true }], services: [{ id: 's1', name: 'Consulta', durationMinutes: 50 }] });
        expect(imported.healthPlans[0].coveragePending).toBe(true);
        expect(imported.healthPlans[0].copayInPix).toBe(false);
        expect(servicePriceLines(imported.services[0], imported.healthPlans)).toEqual([{ label: 'Plano A', value: 'cobertura e valor a confirmar com a equipe', planId: 'pl-a' }]);
    });

    it('finds old professional plans without duplicates or modifying the source', () => {
        const profile = { professionalId: 'p1', record: { ...EMPTY_PROFESSIONAL_RECORD, insurances: ['Unimed', ' Plano B '] }, clinicaTotal: null, updatedAt: null } satisfies ProfessionalProfile;
        expect(unregisteredProfessionalPlans([profile], [{ name: 'UNIMED' }])).toEqual(['Plano B']);
        expect(profile.record.insurances).toEqual(['Unimed', ' Plano B ']);
    });
});
