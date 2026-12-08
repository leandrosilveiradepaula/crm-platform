import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    agendaColumns, agendaDays, agendaItems, agendaMonthDays, agendaMonthEntries, agendaMonthLabel, agendaMonthStart, agendaServices, agendaUnits, freeKindOf,
    matchesAgendaFilters, matchesAgendaShow, matchesMonthEntry, shiftAgendaMonth,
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
        const view = readFileSync('src/components/agenda/AgendaView.tsx', 'utf8') + readFileSync('src/components/agenda/AgendaFilters.tsx', 'utf8');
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

describe('agenda month', () => {
    it('picks the month, moves between months and builds whole weeks, Monday first', () => {
        expect(agendaMonthStart(now, tz)).toBe('2026-11');
        expect(agendaMonthStart(now, tz, '2027-02')).toBe('2027-02');
        expect(agendaMonthStart(now, tz, '2027-13')).toBe('2026-11');
        expect(agendaMonthStart(now, tz, "2027-01'; drop")).toBe('2026-11');
        expect(shiftAgendaMonth('2026-12', 1)).toBe('2027-01');
        expect(shiftAgendaMonth('2027-01', -1)).toBe('2026-12');
        expect(agendaMonthLabel('2027-01')).toBe('janeiro de 2027');
        const days = agendaMonthDays('2026-12', settings, now);
        expect(days.length % 7).toBe(0);
        expect(days[0].date).toBe('2026-11-30');
        expect(days[days.length - 1].date).toBe('2027-01-03');
        expect(days.filter((day) => day.date.startsWith('2026-12'))).toHaveLength(31);
    });

    it('counts booked and free times per day, with the same filters as the day', () => {
        const days = agendaMonthDays('2026-12', settings, now).slice(0, 7);
        const appointments = [appointment('a', '2026-11-30T11:00:00Z', { unit: 'Centro' }), appointment('c', '2026-12-01T11:00:00Z', { status: 'cancelled' })];
        const entries = agendaMonthEntries(settings, days, appointments, { now, free: null, series: [] });
        const monday = entries.filter((entry) => entry.date === '2026-11-30');
        expect(monday.map((entry) => [entry.professionalKey, entry.kind]).sort()).toEqual([['ana', 'booked'], ['ana', 'every_week'], ['jade', 'every_week']]);
        // Cancelled times are not counted; Monday is the only open day of the settings.
        expect(entries.filter((entry) => entry.date !== '2026-11-30')).toEqual([]);
        expect(monday.filter((entry) => matchesMonthEntry(entry, settings, { professional: null, unit: 'Zona Sul', service: null })).map((entry) => entry.professionalKey)).toEqual(['jade']);
        expect(monday.filter((entry) => matchesMonthEntry(entry, settings, { professional: null, unit: null, service: 'Fonoaudiologia' })).map((entry) => entry.professionalKey)).toEqual(['jade']);
    });

    it('opens the month from the day and week, and a day of the month opens that day', () => {
        const page = readFileSync('src/app/(dashboard)/agenda/page.tsx', 'utf8');
        expect(page).toContain('getAgendaMonth(requestedMonth)');
        const month = readFileSync('src/components/agenda/AgendaMonthView.tsx', 'utf8');
        expect(month).toContain('data-qa-region="agenda-month"');
        expect(month).toContain('matchesMonthEntry(entry, settings, filters)');
        expect(readFileSync('src/components/agenda/AgendaView.tsx', 'utf8')).toContain("href: `/agenda?mes=");
        // Only small entries per day go to the browser, never the whole appointments of the month.
        expect(readFileSync('src/app/(dashboard)/agenda/actions.ts', 'utf8')).toContain('entries: read.appointments ? agendaMonthEntries(');
    });
});
