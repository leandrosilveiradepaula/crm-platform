import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sanitizeSchedulingSettings } from '../src/config/scheduling';
import { legacyAgentKnowledge, withAgendaKnowledge } from '../src/config/clinic-knowledge';
import { sanitizeServiceAgentSettings } from '../src/config/service-agent';

const read = (path: string) => readFileSync(path, 'utf8');

describe('Serviços e unidades num lugar só (Configurações → Agenda)', () => {
    it('builds the list of units from older settings: restricted units and the names marked on professionals', () => {
        const settings = sanitizeSchedulingSettings({
            services: [{ id: 's1', name: 'Psicoterapia', durationMinutes: 50 }],
            professionals: [{ id: 'p1', name: 'Ana', serviceIds: ['s1'], units: ['Zona Norte', 'Pão dos Pobres'] }],
            restrictedUnits: [{ name: 'Pão dos Pobres', rule: 'Só acolhimento institucional' }],
        });
        expect(settings.units.map((unit) => [unit.name, unit.restricted, unit.rule])).toEqual([
            ['Pão dos Pobres', true, 'Só acolhimento institucional'],
            ['Zona Norte', false, ''],
        ]);
        expect(settings.restrictedUnits).toEqual([{ name: 'Pão dos Pobres', rule: 'Só acolhimento institucional' }]);
    });

    it('keeps the restricted units always in step with the list of units', () => {
        const settings = sanitizeSchedulingSettings({
            units: [
                { name: 'Zona Sul', address: 'Rua A, 1', modality: 'both', hours: '8h às 20h', restricted: false, rule: 'ignored' },
                { name: 'Pão dos Pobres', restricted: true, rule: 'Só acolhimento institucional' },
                { name: 'zona sul', address: 'duplicada' },
            ],
            restrictedUnits: [{ name: 'Outra', rule: 'old' }],
        });
        expect(settings.units).toHaveLength(2);
        expect(settings.units[0]).toEqual({ name: 'Zona Sul', address: 'Rua A, 1', modality: 'both', hours: '8h às 20h', restricted: false, rule: '' });
        expect(settings.restrictedUnits).toEqual([{ name: 'Pão dos Pobres', rule: 'Só acolhimento institucional' }]);
    });

    it('gives the assistant the agenda services and the public units, plus what only the assistant had', () => {
        const scheduling = sanitizeSchedulingSettings({
            services: [{ id: 's1', name: 'Psicoterapia individual', durationMinutes: 50, details: 'Adultos e adolescentes' }],
            units: [{ name: 'Zona Sul', address: 'Rua A, 1' }, { name: 'Pão dos Pobres', restricted: true, rule: 'Só acolhimento' }],
        });
        const agent = sanitizeServiceAgentSettings({
            services: [{ name: 'psicoterapia individual', details: 'antigo' }, { name: 'Orientação de pais', details: '' }],
            units: [{ name: 'Online', modality: 'online' }, { name: 'Pão dos Pobres' }],
        });
        const merged = withAgendaKnowledge(agent, scheduling);
        expect(merged.services).toEqual([
            { name: 'Psicoterapia individual', details: 'Adultos e adolescentes' },
            { name: 'Orientação de pais', details: '' },
        ]);
        expect(merged.units.map((unit) => unit.name)).toEqual(['Zona Sul', 'Online']);
        expect(legacyAgentKnowledge(agent, scheduling)).toEqual({
            services: [{ name: 'Orientação de pais', details: '' }],
            units: [{ name: 'Online', address: '', modality: 'online', hours: '' }],
            insurance: [],
        });
    });

    it('reads and saves the assistant without touching the agenda lists', () => {
        const service = read('src/services/SettingsService.ts');
        expect(service).toContain('withAgendaKnowledge(agent, sanitizeSchedulingSettings(scheduling.value))');
        expect(service).toContain('services: stored.services, units: stored.units');
    });

    it('lets only Agente de IA → Diretrizes change whether the assistant books', () => {
        const actions = read('src/app/(dashboard)/settings/scheduling-actions.ts');
        expect(actions).toContain('agentCanBook: current.agentCanBook');
        expect(actions).toContain("requireAuditedAdminAction('scheduling.agent_can_book')");
        expect(read('src/components/settings/SchedulingSettings.tsx')).not.toContain('scheduling-agent-book');
        expect(read('src/components/settings/ServiceAgentSettings.tsx')).toContain('id="agent-can-book"');
    });

    it('edits the reminder in one place only', () => {
        expect(read('src/components/flows/CareFlowsView.tsx')).not.toContain('saveSchedulingSettings');
        expect(read('src/components/settings/SchedulingSettings.tsx')).toContain('id="scheduling-reminder-on"');
    });
});
