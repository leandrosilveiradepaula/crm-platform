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
        expect(messages).toMatch(/planos aceitos em Configurações → Agenda → Planos de saúde/);
        expect(messages).toMatch(/Marcar consultas sozinho/);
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

import {
    advanceServiceFlow, currentServiceFlowStep, resolveServiceFlowAnswer, sanitizeServiceFlowState, serviceFlowInstructions, serviceFlowTool, startServiceFlowState,
    type ServiceFlowRunContext,
} from '../src/config/service-flow-runtime';

describe('Fluxo numa conversa', () => {
    const settings = defaultServiceFlows();
    settings.flows[0].enabled = true;
    const agenda = sanitizeSchedulingSettings({
        provider: 'simulated',
        services: [{ id: 's-psico', name: 'Psicoterapia', durationMinutes: 50 }],
        professionals: [
            { id: 'p-ana', name: 'Ana', serviceIds: ['s-psico'], units: ['Centro'], ageMin: 3, ageMax: 12 },
            { id: 'p-bruno', name: 'Bruno', serviceIds: ['s-psico'], units: ['Centro'], ageMin: 18, ageMax: null },
        ],
    });
    const context: ServiceFlowRunContext = {
        insurance: ['Unimed', 'Bradesco Saúde'], services: ['Psicoterapia'], units: ['Centro', 'Norte'], scheduling: agenda, canBook: true,
    };
    const walk = (state: ReturnType<typeof startServiceFlowState>, input: unknown) => {
        const now = currentServiceFlowStep(settings, state)!;
        const resolution = resolveServiceFlowAnswer(now.step, input, context);
        if (!resolution.ok) throw new Error(resolution.message);
        return advanceServiceFlow(now.flow, now.step, state, resolution, context, '2026-12-03T12:00:00.000Z');
    };

    it('starts only flows that are on; the team never gets one', () => {
        expect(startServiceFlowState('new_contact', settings).stepId).toBe('servico');
        expect(startServiceFlowState('patient', settings).status).toBe('done');
        expect(startServiceFlowState('team', settings)).toMatchObject({ route: 'team', status: 'done', flowId: null });
    });

    it('walks a new contact from service to booking, with the system deciding plan and professional', () => {
        let state = startServiceFlowState('new_contact', settings);
        let step = walk(state, { servico: 'Psicoterapia', detalhe: 'para o filho de 7 anos' });
        expect(step.reply).toMatch(/Próxima etapa: Particular ou plano/);
        state = step.state;
        step = walk(state, { resposta: 'plano' });
        state = step.state;
        // "unimed" typed loosely still matches the accepted plan.
        step = walk(state, { plano: 'unimed nacional' });
        expect(step.state.answers.plano).toMatchObject({ outcome: 'accepted', value: 'Unimed' });
        state = step.state;
        expect(() => walk(state, { dados: { campo_1: 'Maria Teste' } })).toThrow(/Ainda faltam: Data de nascimento, E-mail/);
        step = walk(state, { dados: { campo_1: 'Maria Teste', campo_2: '01/01/1990', campo_3: 'Maria@Exemplo.com' } });
        expect(step.state.answers.cadastro.value).toBe('Nome completo: Maria Teste; Data de nascimento: 01/01/1990; E-mail: Maria@Exemplo.com');
        expect(step.actions).toEqual([{ type: 'move_stage', stage: 'Triagem' }]);
        state = step.state;
        const triage = settings.flows[0].steps.find((item) => item.id === 'triagem')!;
        expect(() => walk(state, { respostas: [{ pergunta: 'x', resposta: 'y' }] })).toThrow(/Faltam respostas/);
        step = walk(state, { respostas: triage.questions.map((pergunta) => ({ pergunta, resposta: 'ok' })) });
        state = step.state;
        expect(serviceFlowInstructions(settings.flows[0], settings.flows[0].steps[6], state, context)).toMatch(/Já registrado nesta conversa[\s\S]*Plano: Unimed/);
        // A 7-year-old child only gets who attends children.
        step = walk(state, { idade: 7, unidade: 'Centro', servico_id: 's-psico' });
        expect(step.state.professionalIds).toEqual(['p-ana']);
        expect(step.state.stepId).toBe('agendar');
        expect(serviceFlowInstructions(settings.flows[0], settings.flows[0].steps[7], step.state, context)).toMatch(/só destes profissionais: Ana\./);
    });

    it('hands over when nobody fits, and when booking is reached without the agenda', () => {
        const atProfessional = { ...startServiceFlowState('new_contact', settings), stepId: 'profissional' };
        const none = walk(atProfessional, { idade: 15, unidade: 'Norte', servico_id: 's-psico' });
        expect(none.state.answers.profissional.outcome).toBe('none');
        expect(none.actions.some((action) => action.type === 'handoff')).toBe(true);
        expect(none.state.status).toBe('done');

        const now = currentServiceFlowStep(settings, atProfessional)!;
        const resolution = resolveServiceFlowAnswer(now.step, { idade: 30, unidade: 'Centro', servico_id: 's-psico' }, context);
        const noAgenda = advanceServiceFlow(now.flow, now.step, atProfessional, resolution as never, { ...context, canBook: false });
        expect(noAgenda.actions).toEqual([{ type: 'handoff', note: expect.stringMatching(/agenda não está liberada/) }]);
        expect(noAgenda.state.status).toBe('done');
    });

    it('ends the flow when the plan is not accepted and the person declines private care', () => {
        let state = { ...startServiceFlowState('new_contact', settings), stepId: 'plano' };
        let step = walk(state, { plano: 'Plano Inexistente' });
        expect(step.state.stepId).toBe('seguir-particular');
        expect(step.reply).toMatch(/não atende por esse plano/);
        state = step.state;
        step = walk(state, { resposta: 'nao' });
        expect(step.actions).toEqual([{ type: 'move_stage', stage: 'Perdido' }, { type: 'end' }]);
        expect(step.state.status).toBe('done');
    });

    it('gives the model a tool that only takes the answers of the current step', () => {
        const flow = settings.flows[0];
        const choice = serviceFlowTool(flow.steps[1], context);
        expect(choice.input_schema.properties.resposta).toMatchObject({ enum: ['particular', 'plano'] });
        const professional = serviceFlowTool(flow.steps[6], context);
        expect(professional.input_schema.required).toEqual(['idade', 'unidade', 'servico_id']);
        // Every property name a provider sees is plain ASCII.
        const keys = JSON.stringify(flow.steps.map((step) => serviceFlowTool(step, context).input_schema)).match(/"([^"]+)":\{"type"/g) ?? [];
        for (const key of keys) expect(key).toMatch(/^"[a-zA-Z0-9_.-]{1,64}":/);
        expect(sanitizeServiceFlowState({ route: 'hacker' })).toBeNull();
        expect(sanitizeServiceFlowState({ route: 'team' })).toMatchObject({ route: 'team', status: 'done' });
    });
});
