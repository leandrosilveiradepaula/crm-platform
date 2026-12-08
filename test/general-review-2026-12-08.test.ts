import { describe, expect, it } from 'vitest';
import {
    agendaServices, agendaUnits, matchesAgendaFilters, settingsServiceOf, settingsUnitOf, unitUncertain, unlinkedProfessionals,
    type AgendaItem,
} from '../src/config/agenda';
import { matchesProfessionalSearch, mergeProfessionals, withInactiveProfessionals } from '../src/config/clinica-total';
import { clinicKnowledgeGaps } from '../src/config/clinic-knowledge';
import { isPublicRoute } from '../src/lib/public-routes';
import { DEFAULT_SCHEDULING_SETTINGS, newProfessional, sanitizeSchedulingSettings, type SchedulingSettings } from '../src/config/scheduling';
import { sanitizeServiceAgentSettings, serviceAgentReadiness } from '../src/config/service-agent';

const services = [
    { id: 's-psico', name: 'Psicoterapia individual', durationMinutes: 50 },
    { id: 's-casal', name: 'Psicoterapia de casal e família', durationMinutes: 50 },
    { id: 's-amb-av', name: 'Avaliação de ambientoterapia', durationMinutes: 50 },
    { id: 's-amb', name: 'Ambientoterapia', durationMinutes: 210 },
];

function settingsWith(): SchedulingSettings {
    // Saved before the list of units existed: the units come from the professionals.
    const { units: _units, restrictedUnits: _restricted, ...rest } = DEFAULT_SCHEDULING_SETTINGS;
    void _units; void _restricted;
    return sanitizeSchedulingSettings({
        ...rest,
        provider: 'clinica_total',
        services,
        professionals: [
            { ...newProfessional('p-1', 'Ana', ['s-psico'], 111), units: ['Zona Norte', 'Pão dos Pobres'] },
            { ...newProfessional('p-2', 'Bia', ['s-psico'], 222), units: ['Zona Sul'] },
            { ...newProfessional('p-3', 'Daniela', [], null), units: ['Zona Sul'] },
        ],
    });
}

const free = (professionalId: string, unit: string | null): AgendaItem => ({
    kind: 'free', start: '2026-12-10T12:00:00.000Z', end: '2026-12-10T12:50:00.000Z', professionalKey: professionalId,
    window: { professionalId, professionalName: professionalId, start: '2026-12-10T12:00:00.000Z', end: '2026-12-10T12:50:00.000Z', unit },
});

describe('agenda: services read from the Clínica Total', () => {
    it('finds the service of the settings a Clínica Total name stands for', () => {
        expect(settingsServiceOf(services, 'PSICOTERAPIA INDIVIDUAL ADULTO')).toBe('Psicoterapia individual');
        expect(settingsServiceOf(services, 'Avaliação de Ambientoterapia')).toBe('Avaliação de ambientoterapia');
        expect(settingsServiceOf(services, 'AVALIACAO AMBIENTOTERAPIA INFANTIL')).toBe('Avaliação de ambientoterapia');
        expect(settingsServiceOf(services, 'AMBIENTOTERAPIA')).toBe('Ambientoterapia');
        expect(settingsServiceOf(services, 'CONSULTA AVULSA')).toBeNull();
    });

    it('does not list the Clínica Total spelling again in the Serviço filter', () => {
        const names = agendaServices({ services }, [{ serviceName: 'PSICOTERAPIA INDIVIDUAL ADULTO' }, { serviceName: 'Consulta' }]);
        expect(names).toEqual(['Ambientoterapia', 'Avaliação de ambientoterapia', 'Consulta', 'Psicoterapia de casal e família', 'Psicoterapia individual']);
    });

    it('keeps a booked time under its service filter', () => {
        const settings = settingsWith();
        const item: AgendaItem = {
            kind: 'appointment', start: '2026-12-10T12:00:00.000Z', end: '2026-12-10T12:50:00.000Z', professionalKey: 'p-1',
            appointment: { id: 'a', serviceName: 'PSICOTERAPIA INDIVIDUAL ADULTO', professionalId: 'p-1', professionalName: 'Ana' } as never,
        };
        expect(matchesAgendaFilters(item, settings, { professional: null, unit: null, service: 'Psicoterapia individual' })).toBe(true);
        expect(matchesAgendaFilters(item, settings, { professional: null, unit: null, service: 'Psicoterapia de casal e família' })).toBe(false);
    });
});

describe('agenda: units', () => {
    it('reads a Clínica Total branch as the unit with the same letters', () => {
        const settings = settingsWith();
        expect(settingsUnitOf(settings, 'ZONASUL')).toBe('Zona Sul');
        expect(settingsUnitOf(settings, 'WINNICOTT')).toBeNull();
        expect(agendaUnits(settings, [{ unit: 'WINNICOTT' }, { unit: 'ZONASUL' }])).toEqual(['Pão dos Pobres', 'Zona Norte', 'Zona Sul']);
    });

    it('filters by the branch when the agenda says it, else by the professional units', () => {
        const settings = settingsWith();
        const zonaSul = { professional: null, unit: 'Zona Sul', service: null };
        expect(matchesAgendaFilters(free('p-1', 'ZONASUL'), settings, zonaSul)).toBe(true);
        expect(matchesAgendaFilters(free('p-1', 'WINNICOTT'), settings, zonaSul)).toBe(false);
        expect(matchesAgendaFilters(free('p-2', 'WINNICOTT'), settings, zonaSul)).toBe(true);
    });

    it('marks as uncertain only the times of a professional in more than one unit without a known unit', () => {
        const settings = settingsWith();
        const norte = { unit: 'Zona Norte' };
        expect(unitUncertain({ professionalKey: 'p-1', unit: 'WINNICOTT' }, settings, norte)).toBe(true);
        expect(unitUncertain({ professionalKey: 'p-1', unit: null }, settings, { unit: null })).toBe(false);
        expect(unitUncertain({ professionalKey: 'p-1', unit: 'ZONASUL' }, settings, norte)).toBe(false);
        expect(unitUncertain({ professionalKey: 'p-2', unit: null }, settings, norte)).toBe(false);
    });

    it('lists the professionals without a link while the Clínica Total is the official agenda', () => {
        const settings = settingsWith();
        expect(unlinkedProfessionals(settings)).toEqual([{ id: 'p-3', name: 'Daniela' }]);
        expect(unlinkedProfessionals({ ...settings, provider: 'crm' })).toEqual([]);
    });
});

describe('Clínica Total: professionals to link', () => {
    it('adds the inactive ones after the active ones and searches by part of the name', () => {
        const list = withInactiveProfessionals(
            [{ code: 1, name: 'ANA SILVA', specialty: '' }],
            [{ code: 1, name: 'ANA SILVA', specialty: '' }, { code: 2, name: 'DANIELA POLVANI SILVA', specialty: 'PSICOLOGIA' }],
        );
        expect(list.map((item) => [item.code, item.active])).toEqual([[1, true], [2, false]]);
        const sorted = withInactiveProfessionals(
            [{ code: 3, name: 'VERA SCHERER', specialty: '' }],
            [{ code: 3, name: 'VERA SCHERER', specialty: '' }, { code: 4, name: 'Adrianna Zucchi', specialty: '' }],
        );
        expect(sorted.map((item) => item.name)).toEqual(['Adrianna Zucchi', 'VERA SCHERER']);
        expect(mergeProfessionals(sorted, [{ code: 5, name: 'Tamiris Flores Bertusso', specialty: '' }, { code: 3, name: 'VERA SCHERER', specialty: '' }]).map((item) => item.code)).toEqual([4, 5, 3]);
        expect(matchesProfessionalSearch(list[1], 'polvani')).toBe(true);
        expect(matchesProfessionalSearch(list[1], 'dani silva')).toBe(true);
        expect(matchesProfessionalSearch(list[0], 'polvani')).toBe(false);
    });
});

describe('what the assistant still needs', () => {
    it('lists services without description, units without address or hours and professionals without services', () => {
        const settings = settingsWith();
        const gaps = clinicKnowledgeGaps(settings);
        expect(gaps.map((gap) => gap.area)).toEqual(['services', 'units', 'units', 'professionals']);
        expect(gaps[3].text).toContain('Daniela');
        const filled = clinicKnowledgeGaps({
            ...settings,
            services: settings.services.map((service) => ({ ...service, details: 'Explicação' })),
            units: settings.units.map((unit) => ({ ...unit, address: 'Rua A, 1', hours: 'Seg a sex, 8h às 20h' })),
            professionals: settings.professionals.map((item) => ({ ...item, serviceIds: ['s-psico'] })),
        });
        expect(filled).toEqual([]);
    });

    it('counts services and units as ready only when described', () => {
        const base = { documents: [], llmReady: false, llmTested: false, channelConnected: false, agentCanBook: false };
        const empty = sanitizeServiceAgentSettings({ services: [{ name: 'Triagem', details: '' }], units: [{ name: 'Zona Sul', address: '', modality: 'in_person', hours: '' }] });
        const items = serviceAgentReadiness({ ...base, settings: empty }).items;
        expect(items.find((item) => item.key === 'services')?.done).toBe(false);
        expect(items.find((item) => item.key === 'units')?.done).toBe(false);
        const ready = sanitizeServiceAgentSettings({ services: [{ name: 'Triagem', details: 'Primeira conversa' }], units: [{ name: 'Zona Sul', address: 'Rua A, 1', modality: 'in_person', hours: '' }] });
        const done = serviceAgentReadiness({ ...base, settings: ready }).items;
        expect(done.find((item) => item.key === 'services')?.done).toBe(true);
        expect(done.find((item) => item.key === 'units')?.done).toBe(true);
    });
});

describe('Painel da TV link', () => {
    it('opens without sign-in only with a full token', () => {
        expect(isPublicRoute(`/tv/${'a1'.repeat(24)}`)).toBe(true);
        expect(isPublicRoute('/tv/abc')).toBe(false);
        expect(isPublicRoute(`/tv/${'A1'.repeat(24)}`)).toBe(false);
        expect(isPublicRoute(`/tv/${'a1'.repeat(24)}/x`)).toBe(false);
        expect(isPublicRoute('/painel')).toBe(false);
    });
});
