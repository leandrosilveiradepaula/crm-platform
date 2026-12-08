import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    agendaColumns, agendaDays, agendaItems, agendaServices, agendaUnits, freeKindOf, matchesAgendaFilters, matchesAgendaShow,
    type AgendaAppointment, type AgendaItem,
} from '../src/config/agenda';
import { DEFAULT_SCHEDULING_SETTINGS, newProfessional, type SchedulingSettings, type WeeklySeries } from '../src/config/scheduling';

const tz = 'America/Sao_Paulo';
const settings: SchedulingSettings = {
    ...DEFAULT_SCHEDULING_SETTINGS,
    provider: 'crm',
    timeZone: tz,
    services: [{ id: 'psico', name: 'Psicoterapia Individual', durationMinutes: 50 }, { id: 'fono', name: 'Fonoaudiologia', durationMinutes: 50 }],
    professionals: [
        { ...newProfessional('ana', 'Ana Sílvia', ['psico']), units: ['Centro'] },
        { ...newProfessional('jade', 'Jade', ['psico', 'fono']), units: ['Zona Sul', 'Centro'] },
    ],
    hours: [[], [{ start: '08:00', end: '10:00' }], [], [], [], [], []],
};
const now = Date.parse('2026-11-30T09:00:00Z'); // Monday 06:00 in São Paulo
const appointment = (id: string, start: string, extra: Partial<AgendaAppointment> = {}): AgendaAppointment => ({
    id, start, end: new Date(Date.parse(start) + 50 * 60_000).toISOString(), serviceName: 'Psicoterapia Individual', professionalName: 'Ana Sílvia',
    professionalId: 'ana', status: 'confirmed', isSimulated: false, bookedBy: 'user', reminder: null, contactConfirmed: false, attendance: null,
    leadId: 'lead-' + id, leadName: 'Pessoa ' + id, ...extra,
});
const monday = agendaDays('2026-11-30', settings, now)[0];

describe('agenda filters', () => {
    it('lists units and services from the settings and from the appointments, without repeats', () => {
        const appointments = [appointment('a', '2026-11-30T11:00:00Z', { unit: 'centro', serviceName: 'Psicodiagnóstico' })];
        expect(agendaUnits(settings, appointments)).toEqual(['Centro', 'Zona Sul']);
        expect(agendaServices(settings, appointments)).toEqual(['Fonoaudiologia', 'Psicodiagnóstico', 'Psicoterapia Individual']);
    });

    it('filters appointments and free time by professional, unit and service', () => {
        const appointments = [
            appointment('a', '2026-11-30T11:00:00Z'),
            appointment('b', '2026-11-30T11:00:00Z', { professionalId: 'jade', professionalName: 'Jade', unit: 'Zona Sul', serviceName: 'Fonoaudiologia' }),
        ];
        const items = agendaItems(settings, monday, appointments, { now, showFree: true });
        const ids = (filters: Parameters<typeof matchesAgendaFilters>[2]) => items.filter((item) => matchesAgendaFilters(item, settings, filters))
            .map((item) => item.kind === 'appointment' ? item.appointment.id : `free:${item.professionalKey}`);
        expect(ids({ professional: 'jade', unit: null, service: null })).toEqual(['b', 'free:jade']);
        // Ana has no unit on the appointment: her own unit counts. Jade's appointment says Zona Sul, her free time counts Centro.
        expect(ids({ professional: null, unit: 'Centro', service: null })).toEqual(['a', 'free:ana', 'free:jade']);
        expect(ids({ professional: null, unit: 'zona sul', service: null })).toEqual(['b', 'free:jade']);
        // Free time stays when the professional attends that service.
        expect(ids({ professional: null, unit: null, service: 'Fonoaudiologia' })).toEqual(['b', 'free:jade']);
    });

    it('separates free time only on this date from free every week, and groups a day by professional', () => {
        const items = agendaItems(settings, monday, [], { now, showFree: true });
        const series: WeeklySeries[] = [{ id: 's1', leadId: 'l', professionalId: 'ana', weekday: 1, startTime: '08:00', durationMinutes: 50, startsOn: '2026-11-01', endsOn: null } as unknown as WeeklySeries];
        const kindOf = (item: Extract<AgendaItem, { kind: 'free' }>) => freeKindOf(item, series, tz, false);
        const free = items.filter((item): item is Extract<AgendaItem, { kind: 'free' }> => item.kind === 'free');
        expect(free.map((item) => [item.professionalKey, kindOf(item)])).toEqual([['ana', 'single_date'], ['jade', 'every_week']]);
        expect(items.filter((item) => matchesAgendaShow(item, 'single_date', kindOf)).map((item) => item.professionalKey)).toEqual(['ana']);
        expect(items.filter((item) => matchesAgendaShow(item, 'booked', kindOf))).toEqual([]);
        // The Clínica Total tells the kind itself.
        expect(freeKindOf({ ...free[0], window: { ...free[0].window, kind: 'every_week' } }, series, tz, true)).toBe('every_week');
        const columns = agendaColumns(items, [{ key: 'jade', name: 'Jade' }, { key: 'ana', name: 'Ana Sílvia' }, { key: 'x', name: 'Sem nada' }]);
        expect(columns.map((column) => column.key)).toEqual(['jade', 'ana']);
    });

    it('replaces the 40 professional chips with a searchable field, a day view per professional and highlighted free time', () => {
        const view = readFileSync('src/components/agenda/AgendaView.tsx', 'utf8');
        expect(view).not.toContain('aria-label="Profissionais" className="flex flex-wrap');
        expect(view).toContain('role="combobox"');
        expect(view).toContain('data-qa-region="agenda-day"');
        expect(view).toContain('label="Unidade"');
        expect(view).toContain('label="Serviço"');
        expect(view).toContain("SLOT_KIND_LABELS.single_date} <Count");
        // Works with both official agendas: the CRM's and the Clínica Total read-only one.
        expect(view).toContain("const external = week.source === 'clinica_total';");
    });
});
