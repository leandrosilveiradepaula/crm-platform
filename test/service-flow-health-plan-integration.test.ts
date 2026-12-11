import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_SCHEDULING_TOOLS, sanitizeSchedulingSettings } from '../src/config/scheduling';
import { sanitizeServiceAgentSettings } from '../src/config/service-agent';
import { defaultServiceFlows } from '../src/config/service-flows';
import { startServiceFlowState } from '../src/config/service-flow-runtime';

const mocked = vi.hoisted(() => ({ state: null as unknown }));
vi.mock('../src/lib/supabase/admin', () => ({
    createAdminClient: () => ({
        from: () => ({
            select: () => ({ eq() { return this; }, maybeSingle: async () => ({ data: { flow_state: mocked.state }, error: null }) }),
        }),
    }),
}));

import { ServiceFlowService } from '../src/services/ServiceFlowService';
import { SettingsService } from '../src/services/SettingsService';

afterEach(() => vi.restoreAllMocks());

describe('Planos no fluxo de atendimento', () => {
    const setup = (stepId: string, allowed: string[] | null = null) => {
        const settings = defaultServiceFlows();
        settings.flows[0].enabled = true;
        const plan = settings.flows[0].steps.find((step) => step.id === 'plano')!;
        plan.outcomes.find((outcome) => outcome.key === 'accepted')!.next = 'profissional';
        const state = startServiceFlowState('new_contact', settings);
        mocked.state = { ...state, stepId, professionalIds: allowed };
        vi.spyOn(SettingsService, 'getServiceFlowsSettings').mockResolvedValue(settings);
        const save = vi.spyOn(ServiceFlowService, 'writeState').mockResolvedValue(true);
        const scheduling = sanitizeSchedulingSettings({
            healthPlans: [{ id: 'pl-a', name: 'Plano A' }, { id: 'pl-b', name: 'Plano B' }],
            services: [{ id: 's1', name: 'Consulta', durationMinutes: 50 }],
            professionals: [
                { id: 'p1', name: 'Ana', serviceIds: ['s1'], healthPlanIds: ['pl-a'] },
                { id: 'p2', name: 'Bia', serviceIds: ['s1'], healthPlanIds: ['pl-b'] },
            ],
        });
        const run = vi.fn().mockResolvedValue({ text: 'unrestricted' });
        return { scheduling, save, tools: { definitions: [], run } };
    };

    it('uses the plan recorded earlier in the same turn to choose professionals', async () => {
        const { scheduling, save, tools } = setup('plano');
        const agent = sanitizeServiceAgentSettings({ insurance: ['Plano A', 'Plano B'] });
        const flow = await ServiceFlowService.prepare('org', { id: 'conversation', leadId: null }, { agent, scheduling, schedulingTools: tools });
        expect(flow).not.toBeNull();
        await flow!.tools.run('registrar_etapa', { plano: 'Plano A' });
        await flow!.tools.run('registrar_etapa', { idade: 30, servico_id: 's1' });
        expect(save).toHaveBeenLastCalledWith('org', 'conversation', expect.objectContaining({ professionalIds: ['p1'] }));
    });

    it('does not fall back to unrestricted search when no professional matches', async () => {
        const { scheduling, tools } = setup('agendar', []);
        const flow = await ServiceFlowService.prepare('org', { id: 'conversation', leadId: null }, { agent: sanitizeServiceAgentSettings({}), scheduling, schedulingTools: tools });
        const result = await flow!.tools.run(AGENT_SCHEDULING_TOOLS.search, { servico_id: 's1' });
        expect(result.isError).toBe(true);
        expect(tools.run).not.toHaveBeenCalled();
    });

    it('blocks booking a previously seen slot of an excluded professional', async () => {
        const { scheduling, tools } = setup('agendar', ['p1']);
        const flow = await ServiceFlowService.prepare('org', { id: 'conversation', leadId: null }, { agent: sanitizeServiceAgentSettings({}), scheduling, schedulingTools: tools });
        const result = await flow!.tools.run(AGENT_SCHEDULING_TOOLS.book, { servico_id: 's1', ref: 'p2@2026-12-12T12:00:00.000Z' });
        expect(result.isError).toBe(true);
        expect(tools.run).not.toHaveBeenCalled();
    });

    it('rechecks the plan when it was recorded after the professional was selected', async () => {
        const { scheduling, tools } = setup('agendar', ['p1']);
        const state = mocked.state as { answers: Record<string, unknown> };
        state.answers = { plano: { title: 'Plano', fieldLabel: 'Plano', outcome: 'accepted', outcomeLabel: 'Plano aceito', value: 'Plano B', planId: 'pl-b', at: '2026-12-11T12:00:00Z' } };
        const flow = await ServiceFlowService.prepare('org', { id: 'conversation', leadId: null }, { agent: sanitizeServiceAgentSettings({}), scheduling, schedulingTools: tools });
        const result = await flow!.tools.run(AGENT_SCHEDULING_TOOLS.book, { servico_id: 's1', ref: 'p1@2026-12-12T12:00:00.000Z' });
        expect(result.isError).toBe(true);
        expect(tools.run).not.toHaveBeenCalled();
    });
});
