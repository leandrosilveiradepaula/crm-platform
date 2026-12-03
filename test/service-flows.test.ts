import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    defaultServiceFlows, sanitizeServiceFlowsSettings, serviceFlowAudienceFor, serviceFlowRouteFor, serviceFlowIssues, serviceFlowStepOrder, type ServiceFlowCheckContext,
} from '../src/config/service-flows';
import { matchingProfessionals, professionalAgeLabel, sanitizeSchedulingSettings } from '../src/config/scheduling';

const context = (over: Partial<ServiceFlowCheckContext> = {}): ServiceFlowCheckContext => ({
    stageKeys: ['Novo', 'Em Contato', 'Triagem', 'Avaliação agendada', 'Convertido', 'Encerrado', 'Reativação autorizada', 'Perdido'],
    insurance: ['Unimed'], services: ['Psicoterapia'], units: ['Centro', 'Norte', 'Sul'],
    professionals: [{ name: 'Ana', units: ['Centro'], ageMin: 3, ageMax: 12 }], agentCanBook: true, ...over,
});

describe('Fluxos de atendimento', () => {
    it('starts with the ready-made flows turned off, one per audience', () => {
        const settings = sanitizeServiceFlowsSettings(null);
        expect(settings.flows.map((flow) => [flow.audience, flow.enabled])).toEqual([['new_contact', false], ['patient', false]]);
        const first = settings.flows[0];
        // The clinic's order: service, payment (private or plan), data, triage, professional, booking.
        expect(first.steps.map((step) => step.kind)).toEqual(['service', 'choice', 'insurance', 'choice', 'form', 'triage', 'professional', 'booking']);
        // Following the "Particular" answer skips the plan questions.
        expect(serviceFlowStepOrder(first).slice(0, 3).map((step) => step.id)).toEqual(['servico', 'pagamento', 'cadastro']);
        expect(serviceFlowIssues(first, context())).toEqual([]);
    });

    it('keeps what was saved and survives a round trip', () => {
        const saved = defaultServiceFlows();
        saved.flows[0].enabled = true;
        saved.flows[0].steps[5].questions = ['Qual a idade?', 'Qual unidade?'];
        const again = sanitizeServiceFlowsSettings(JSON.parse(JSON.stringify(saved)));
        expect(again).toEqual(saved);
    });

    it('drops broken input: unknown kinds, paths to missing steps, loops to itself and system outcomes sent by the client', () => {
        const settings = sanitizeServiceFlowsSettings({
            flows: [{
                audience: 'new_contact', enabled: true, name: '  Primeiro  ',
                steps: [
                    { id: 'a', kind: 'choice', title: 'A', outcomes: [{ label: 'Sim', next: 'zzz' }, { label: 'Sim', next: 'a' }, { label: '' }] },
                    { id: 'b', kind: 'insurance', title: 'B', outcomes: [{ key: 'hack', label: 'X' }, { key: 'accepted', label: 'Aceito', next: 'a', actions: [{ type: 'drop_table' }, { type: 'end' }, { type: 'end' }] }] },
                    { id: 'c', kind: 'script', title: 'C' },
                    { id: 'B', kind: 'info', title: 'Duplicate id after lowercase' },
                ],
            }],
        });
        const flow = settings.flows[0];
        expect(flow.name).toBe('Primeiro');
        expect(flow.steps.map((step) => step.id)).toEqual(['a', 'b']);
        expect(flow.steps[0].outcomes.map((outcome) => [outcome.key, outcome.next])).toEqual([['sim', null], ['sim-1', null]]);
        expect(flow.steps[1].outcomes.map((outcome) => outcome.key)).toEqual(['accepted', 'not_accepted']);
        expect(flow.steps[1].outcomes[0].actions).toEqual([{ type: 'end' }]);
        // The patient flow was missing: the template fills it.
        expect(settings.flows[1].audience).toBe('patient');
        // A flow without steps cannot be on.
        expect(sanitizeServiceFlowsSettings({ flows: [{ audience: 'patient', enabled: true, steps: [] }] }).flows[1].enabled).toBe(false);
    });

    it('says in plain words what is missing before the flow can run', () => {
        const first = defaultServiceFlows().flows[0];
        const messages = serviceFlowIssues(first, context({ insurance: [], agentCanBook: false, professionals: [{ name: 'Bia', units: ['Leste'], ageMin: null, ageMax: null }], stageKeys: ['Novo'] }))
            .map((issue) => issue.message).join('\n');
        expect(messages).toMatch(/convênios aceitos/);
        expect(messages).toMatch(/libere a agenda/);
        expect(messages).toMatch(/Bia sem faixa de idade/);
        expect(messages).toMatch(/unidade que não existe mais em Bia \(Leste\)/);
        expect(messages).toMatch(/etapa da jornada não existe mais/);
    });

    it('tells a new contact from a patient', () => {
        expect(serviceFlowAudienceFor({ phase: 'arrival', kind: 'open', hasAppointment: false })).toBe('new_contact');
        expect(serviceFlowAudienceFor({ phase: null, kind: null, hasAppointment: false })).toBe('new_contact');
        expect(serviceFlowAudienceFor({ phase: 'arrival', kind: 'open', hasAppointment: true })).toBe('patient');
        expect(serviceFlowAudienceFor({ phase: 'care', kind: 'won', hasAppointment: false })).toBe('patient');
        expect(serviceFlowAudienceFor({ phase: 'after', kind: 'closed', hasAppointment: false })).toBe('patient');
        // Someone of the team never falls into a customer flow, even with a record.
        expect(serviceFlowRouteFor({ isTeam: true, phase: 'care', kind: 'won', hasAppointment: true })).toBe('team');
        expect(serviceFlowRouteFor({ isTeam: false, phase: null, kind: null, hasAppointment: false })).toBe('new_contact');
    });

    it('saves through an audited administrative action', () => {
        const actions = readFileSync('src/app/(dashboard)/settings/actions.ts', 'utf8');
        expect(actions).toContain("requireAuditedAdminAction('service_flows.save')");
        expect(readFileSync('src/lib/admin-audit.ts', 'utf8')).toContain("'service_flows.save': 'settings:manage_organization'");
    });
});

describe('Profissional da triagem', () => {
    const settings = sanitizeSchedulingSettings({
        provider: 'simulated',
        services: [{ id: 's-psico', name: 'Psicoterapia', durationMinutes: 50 }, { id: 's-neuro', name: 'Avaliação neuropsicológica', durationMinutes: 60 }],
        professionals: [
            { id: 'p-ana', name: 'Ana', serviceIds: ['s-psico'], units: ['Centro'], ageMin: 3, ageMax: 12 },
            { id: 'p-bruno', name: 'Bruno', serviceIds: ['s-psico', 's-neuro'], units: ['Norte', 'Centro'], ageMin: 18, ageMax: null },
            { id: 'p-carla', name: 'Carla', serviceIds: ['s-psico'], units: [], ageMin: 40, ageMax: 13 },
        ],
    });

    it('keeps units and age range, fixing a reversed range', () => {
        expect(settings.professionals.map((item) => [item.name, item.units, item.ageMin, item.ageMax])).toEqual([
            ['Ana', ['Centro'], 3, 12], ['Bruno', ['Norte', 'Centro'], 18, null], ['Carla', [], 13, 40],
        ]);
        expect(professionalAgeLabel(settings.professionals[0])).toBe('3 a 12 anos');
        expect(professionalAgeLabel(settings.professionals[1])).toBe('A partir de 18 anos');
        expect(professionalAgeLabel({ ageMin: null, ageMax: null })).toBe('Todas as idades');
        // Old records without these fields still load.
        const withPhone = sanitizeSchedulingSettings({ services: [{ id: 's-a', name: 'A' }], professionals: [{ id: 'p-a', name: 'A', serviceIds: ['s-a'], phone: ' (11) 98888-7777 <b>' }] });
        expect(withPhone.professionals[0].phone).toBe('(11) 98888-7777');
        const old = sanitizeSchedulingSettings({ services: [{ id: 's-a', name: 'A' }], professionals: [{ id: 'p-a', name: 'A', serviceIds: ['s-a'] }] });
        expect(old.professionals[0]).toMatchObject({ phone: '', units: [], ageMin: null, ageMax: null });
    });

    it('only lets through professionals where service, unit and age all match', () => {
        const names = (need: Parameters<typeof matchingProfessionals>[1]) => matchingProfessionals(settings, need).map((item) => item.name);
        // A 7-year-old child only goes to who attends children.
        expect(names({ serviceId: 's-psico', unit: 'Centro', age: 7 })).toEqual(['Ana']);
        expect(names({ serviceId: 's-psico', unit: 'centro', age: 30 })).toEqual(['Bruno', 'Carla']);
        expect(names({ serviceId: 's-neuro', unit: 'Centro', age: 7 })).toEqual([]);
        expect(names({ serviceId: 's-psico', unit: 'Sul', age: 15 })).toEqual(['Carla']);
    });
});
