import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    agendaDays, agendaItems, agendaWeekLabel, agendaWeekRange, agendaWeekStart, freeWindows, parseAgendaDate, shiftAgendaWeek, visibleAgendaDays,
    type AgendaAppointment,
} from '../src/config/agenda';
import { DEFAULT_SCHEDULING_SETTINGS, type SchedulingSettings } from '../src/config/scheduling';

const tz = 'America/Sao_Paulo';
const settings: SchedulingSettings = {
    ...DEFAULT_SCHEDULING_SETTINGS,
    provider: 'simulated',
    timeZone: tz,
    services: [{ id: 'aval', name: 'Avaliação', durationMinutes: 50 }, { id: 'sessao', name: 'Sessão', durationMinutes: 50 }],
    professionals: [{ id: 'ana', name: 'Dra. Ana', serviceIds: ['aval', 'sessao'] }, { id: 'bruno', name: 'Dr. Bruno', serviceIds: ['sessao'] }],
    hours: [[], [{ start: '08:00', end: '12:00' }], [{ start: '08:00', end: '12:00' }], [], [], [], []],
};
// Monday 30 Nov 2026, 07:00 in São Paulo.
const now = Date.parse('2026-11-30T10:00:00Z');

const appointment = (id: string, start: string, end: string, extra: Partial<AgendaAppointment> = {}): AgendaAppointment => ({
    id, start, end, serviceName: 'Sessão', professionalName: 'Dra. Ana', professionalId: 'ana', status: 'confirmed',
    isSimulated: true, bookedBy: 'user', reminder: null, contactConfirmed: false, leadId: 'lead-' + id, leadName: 'Pessoa ' + id, ...extra,
});

describe('agenda week', () => {
    it('starts on Monday, accepts any date of the week and ignores invalid ones', () => {
        expect(agendaWeekStart(now, tz)).toBe('2026-11-30');
        expect(agendaWeekStart(now, tz, '2026-12-03')).toBe('2026-11-30');
        expect(agendaWeekStart(now, tz, '2026-12-06')).toBe('2026-11-30');
        expect(agendaWeekStart(now, tz, '2026-02-30')).toBe('2026-11-30');
        expect(agendaWeekStart(now, tz, "2026-12-01'; drop")).toBe('2026-11-30');
        expect(parseAgendaDate('2026-12-01')).toEqual({ year: 2026, month: 12, day: 1 });
        expect(shiftAgendaWeek('2026-11-30', 1)).toBe('2026-12-07');
        expect(shiftAgendaWeek('2026-11-30', -1)).toBe('2026-11-23');
    });

    it('builds seven local days with the instants of the time zone', () => {
        const days = agendaDays('2026-11-30', settings, now);
        expect(days.map((day) => day.date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
        expect(new Date(days[0].from).toISOString()).toBe('2026-11-30T03:00:00.000Z');
        expect(days[0].isToday).toBe(true);
        expect(days.filter((day) => day.open).map((day) => day.date)).toEqual(['2026-11-30', '2026-12-01']);
        expect(agendaWeekRange(days)).toEqual({ from: '2026-11-30T03:00:00.000Z', to: '2026-12-07T03:00:00.000Z' });
        expect(agendaWeekLabel(days)).toMatch(/^30 de nov\.? a 6 de dez\.?$/);
    });

    it('shows a closed day only when something is booked on it', () => {
        const days = agendaDays('2026-11-30', settings, now);
        const thursday = appointment('t', '2026-12-03T13:00:00Z', '2026-12-03T13:50:00Z');
        expect(visibleAgendaDays(days, [thursday]).map((day) => day.date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-03']);
        expect(visibleAgendaDays(days, [{ ...thursday, status: 'cancelled' }]).map((day) => day.date)).toEqual(['2026-11-30', '2026-12-01']);
    });

    it('includes a closed local day when the external agenda supplies an available time', () => {
        const days = agendaDays('2026-11-30', settings, now);
        const free = [{ start: '2026-12-05T13:00:00Z' }];
        expect(visibleAgendaDays(days, [], free).map((day) => day.date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-05']);
        expect(visibleAgendaDays(days, [], null).map((day) => day.date)).toEqual(['2026-11-30', '2026-12-01']);
        expect(visibleAgendaDays(days, [], [{ start: 'not-a-date' }]).map((day) => day.date)).toEqual(['2026-11-30', '2026-12-01']);
    });
});

describe('agenda free windows', () => {
    const tuesday = agendaDays('2026-11-30', settings, now)[1];

    it('joins free time per professional and cuts around booked appointments', () => {
        // Ana booked 09:00–09:50 local; 08:00–09:00 and 09:50–12:00 stay free.
        const booked = [appointment('a', '2026-12-01T12:00:00Z', '2026-12-01T12:50:00Z')];
        const windows = freeWindows(settings, tuesday, booked, now);
        expect(windows.filter((item) => item.professionalId === 'ana').map((item) => [item.start, item.end])).toEqual([
            ['2026-12-01T11:00:00.000Z', '2026-12-01T12:00:00.000Z'],
            ['2026-12-01T12:50:00.000Z', '2026-12-01T15:00:00.000Z'],
        ]);
        expect(windows.filter((item) => item.professionalId === 'bruno').map((item) => [item.start, item.end])).toEqual([
            ['2026-12-01T11:00:00.000Z', '2026-12-01T15:00:00.000Z'],
        ]);
    });

    it('drops gaps shorter than the shortest service and time already past', () => {
        const booked = [
            appointment('a', '2026-12-01T11:30:00Z', '2026-12-01T12:20:00Z'),
            appointment('b', '2026-12-01T12:40:00Z', '2026-12-01T15:00:00Z'),
        ];
        const at = Date.parse('2026-12-01T11:10:00Z');
        expect(freeWindows(settings, tuesday, booked, at).filter((item) => item.professionalId === 'ana')).toEqual([]);
    });

    it('lists appointments and free windows in order, filtered by professional', () => {
        const booked = [appointment('a', '2026-12-01T12:00:00Z', '2026-12-01T12:50:00Z'), appointment('x', '2026-12-01T13:00:00Z', '2026-12-01T13:50:00Z', { status: 'cancelled' })];
        const all = agendaItems(settings, tuesday, booked, { now, showFree: true });
        expect(all.map((item) => item.kind)).toEqual(['free', 'free', 'appointment', 'free']);
        const onlyBruno = agendaItems(settings, tuesday, booked, { now, showFree: true, professionals: new Set(['bruno']) });
        expect(onlyBruno.every((item) => item.professionalKey === 'bruno')).toBe(true);
        expect(agendaItems(settings, tuesday, booked, { now, showFree: false }).map((item) => item.kind)).toEqual(['appointment']);
    });

    it('matches older records without an id by the professional name', () => {
        const legacy = appointment('l', '2026-12-01T12:00:00Z', '2026-12-01T12:50:00Z', { professionalId: null });
        expect(agendaItems(settings, tuesday, [legacy], { now, showFree: false, professionals: new Set(['ana']) })).toHaveLength(1);
    });
});

describe('agenda wiring', () => {
    const actions = readFileSync('src/app/(dashboard)/agenda/actions.ts', 'utf8');
    it('reads the week with leads:edit, inside the caller organization', () => {
        expect(actions).toMatch(/requirePermission\('leads:edit'\)/);
        expect(actions).toContain('SchedulingService.agendaBetween(organizationId, settings, range.from, range.to');
    });
});
