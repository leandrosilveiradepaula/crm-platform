import { describe, expect, it } from 'vitest';
import { availableSlots, newProfessional, sanitizeSchedulingSettings, schedulingAgentNote, serviceFacts } from '../src/config/scheduling';
import { withAgendaKnowledge } from '../src/config/clinic-knowledge';
import { resolveServiceFlowAnswer } from '../src/config/service-flow-runtime';
import type { ServiceFlowStep } from '../src/config/service-flows';

const settings = sanitizeSchedulingSettings({
    provider: 'crm',
    services: [
        { id: 'aval', name: 'Avaliação de ambientoterapia', durationMinutes: 50 },
        {
            id: 'amb', name: 'Ambientoterapia', durationMinutes: 210, format: 'group', capacity: 9, staffPerSession: 2, price: 1800, pricePeriod: 'month', requiresServiceId: 'aval',
            sessionHours: [[], [{ start: '14:00', end: '17:30' }], [], [], [], [], []],
        },
        { id: 'psi', name: 'Psicoterapia', durationMinutes: 50, capacity: 5, requiresServiceId: 'psi', price: -3 },
    ],
    professionals: [newProfessional('vic', 'Vicente', ['aval', 'amb']), newProfessional('bru', 'Bruna', ['aval', 'psi', 'amb']), newProfessional('ana', 'Ana', ['psi'])],
    hours: [[], [{ start: '08:00', end: '18:00' }], [], [], [], [], []],
    minNoticeHours: 0,
});

describe('Group services (e.g. ambientoterapia)', () => {
    it('keeps format, capacity, staff, monthly price, the service that comes first and the turns', () => {
        const amb = settings.services[1];
        expect(amb).toMatchObject({ format: 'group', capacity: 9, staffPerSession: 2, price: 1800, pricePeriod: 'month', requiresServiceId: 'aval', durationMinutes: 210 });
        expect(amb.sessionHours?.[1]).toEqual([{ start: '14:00', end: '17:30' }]);
        // Individual: no group fields; a service cannot require itself; a negative price is dropped.
        expect(settings.services[2]).toMatchObject({ format: 'individual', capacity: null, staffPerSession: 1, requiresServiceId: null, price: null });
        expect(sanitizeSchedulingSettings({ services: [{ id: 'x', name: 'X', durationMinutes: 50 }] }).services[0]).toMatchObject({ format: 'individual', price: null, requiresServiceId: null });
        expect(sanitizeSchedulingSettings({ services: [{ id: 'x', name: 'X', durationMinutes: 50, requiresServiceId: 'gone' }] }).services[0].requiresServiceId).toBeNull();
    });

    it('describes it in one line for the team and the assistant', () => {
        const line = serviceFacts(settings.services[1], settings.services);
        expect(line).toContain('dura um turno (210 min)');
        expect(line).toContain('em grupo, até 9 pacientes por sessão, 2 profissionais por sessão');
        expect(line).toMatch(/R\$\s?1\.800,00 por mês/);
        expect(line).toContain('antes, é preciso fazer Avaliação de ambientoterapia');
        expect(schedulingAgentNote(settings)).toContain('Serviço em grupo não tem horário livre para marcar');
        const agent = withAgendaKnowledge({ services: [], units: [] }, settings);
        expect(agent.services.find((item) => item.name === 'Ambientoterapia')?.details).toContain('em grupo');
        expect(agent.services.find((item) => item.name === 'Psicoterapia')?.details).toBe('');
    });

    it('is never offered as a free slot; the evaluation is', () => {
        const now = Date.parse('2026-12-14T03:00:00Z');
        expect(availableSlots(settings, { serviceId: 'amb', now })).toEqual([]);
        expect(availableSlots(settings, { serviceId: 'aval', now }).length).toBeGreaterThan(0);
    });
});

describe('A service that needs another first', () => {
    it('picks the professionals of the evaluation when the group is asked', () => {
        const step = { id: 'profissional', kind: 'professional', title: 'Profissional', fieldLabel: 'Profissional', questions: [], outcomes: [] } as unknown as ServiceFlowStep;
        const result = resolveServiceFlowAnswer(step, { idade: 10, servico_id: 'amb' }, { insurance: [], services: [], units: [], scheduling: settings, canBook: true });
        expect(result).toMatchObject({ ok: true, outcome: 'chosen', professionalIds: ['vic', 'bru'], serviceId: 'aval' });
        expect(result.ok && result.value).toContain('Avaliação de ambientoterapia (antes de Ambientoterapia)');
    });
});
