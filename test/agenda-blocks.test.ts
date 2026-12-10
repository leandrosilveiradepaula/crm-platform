import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agendaDays, agendaItems, freeWindows } from '../src/config/agenda';
import {
    blockPeriodLabel, blocksAsBusy, cleanConflicts, conflictsOf, isBlocked, parseBlockInput, withoutBlocked,
} from '../src/config/agenda-blocks';
import { DEFAULT_BLOCK_REASONS, DEFAULT_SCHEDULING_SETTINGS, availableSlots, sanitizeBlockReasons, sanitizeSchedulingSettings, type SchedulingSettings } from '../src/config/scheduling';

const tz = 'America/Sao_Paulo';
const settings = {
    ...DEFAULT_SCHEDULING_SETTINGS,
    provider: 'crm',
    timeZone: tz,
    minNoticeHours: 0,
    services: [{ id: 'sessao', name: 'Sessão', durationMinutes: 50 }],
    professionals: [{ id: 'ana', name: 'Dra. Ana', serviceIds: ['sessao'] }, { id: 'bruno', name: 'Dr. Bruno', serviceIds: ['sessao'] }],
    hours: [[], [{ start: '08:00', end: '12:00' }], [{ start: '08:00', end: '12:00' }], [], [], [], []],
} as unknown as SchedulingSettings;
const full = sanitizeSchedulingSettings(settings);
// Monday 30 Nov 2026, 07:00 in São Paulo.
const now = Date.parse('2026-11-30T10:00:00Z');
const read = (path: string) => readFileSync(path, 'utf8');

describe('closing time: reasons', () => {
    it('has default reasons, editable, trimmed and unique', () => {
        expect(sanitizeSchedulingSettings(null).blockReasons).toEqual([...DEFAULT_BLOCK_REASONS]);
        expect(sanitizeBlockReasons(['  Férias ', 'férias', '', 42, 'Congresso'])).toEqual(['Férias', 'Congresso']);
        expect(sanitizeBlockReasons([])).toEqual([]);
        expect(sanitizeBlockReasons(Array.from({ length: 30 }, (_, i) => `M${i}`))).toHaveLength(20);
    });
});

describe('closing time: what the professional types', () => {
    const base = { timeZone: tz, reasons: ['Férias', 'Motivo pessoal'], now };

    it('turns some hours of one day into instants of the clinic time zone', () => {
        const parsed = parseBlockInput({ fromDate: '2026-12-01', toDate: '2026-12-01', allDay: false, fromTime: '09:00', toTime: '11:00', reason: 'Motivo pessoal', note: ' consulta médica ' }, base);
        expect(parsed).toEqual({ ok: true, start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T14:00:00.000Z', allDay: false, reason: 'Motivo pessoal', note: 'consulta médica' });
    });

    it('closes whole days up to midnight after the last one', () => {
        const parsed = parseBlockInput({ fromDate: '2026-12-24', toDate: '2027-01-02', allDay: true }, base);
        expect(parsed).toMatchObject({ ok: true, start: '2026-12-24T03:00:00.000Z', end: '2027-01-03T03:00:00.000Z', reason: null, note: null });
        if (parsed.ok) expect(blockPeriodLabel({ ...parsed }, tz)).toBe('24/12 a 02/01, dias inteiros');
    });

    it('refuses a reason out of the list, a past period, an end before the start and over a year', () => {
        expect(parseBlockInput({ fromDate: '2026-12-01', toDate: '2026-12-01', allDay: true, reason: 'Inventado' }, base)).toEqual({ ok: false, message: 'Escolha um motivo da lista.' });
        expect(parseBlockInput({ fromDate: '2026-11-20', toDate: '2026-11-21', allDay: true }, base)).toEqual({ ok: false, message: 'Esse período já passou.' });
        expect(parseBlockInput({ fromDate: '2026-12-01', toDate: '2026-12-01', allDay: false, fromTime: '11:00', toTime: '09:00' }, base).ok).toBe(false);
        expect(parseBlockInput({ fromDate: '2026-12-02', toDate: '2026-12-01', allDay: true }, base).ok).toBe(false);
        expect(parseBlockInput({ fromDate: '2026-12-01', toDate: '2028-12-01', allDay: true }, base).ok).toBe(false);
        expect(parseBlockInput({ fromDate: '2026-02-30', toDate: '2026-03-01', allDay: true }, base).ok).toBe(false);
        expect(parseBlockInput({ fromDate: '2026-12-01', toDate: '2026-12-01', allDay: false, fromTime: '9h', toTime: '10:00' }, base).ok).toBe(false);
    });

    it('labels one day plainly', () => {
        expect(blockPeriodLabel({ start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T14:00:00.000Z', allDay: false }, tz)).toBe('ter 01/12, 09:00 às 11:00');
        expect(blockPeriodLabel({ start: '2026-12-01T03:00:00.000Z', end: '2026-12-02T03:00:00.000Z', allDay: true }, tz)).toBe('ter 01/12, dia inteiro');
    });
});

describe('closing time: never offered as free', () => {
    const block = { professionalId: 'ana', start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T14:00:00.000Z' };

    it('the slots the team and the assistant offer skip the closed hours, only of that professional', () => {
        const before = availableSlots(full, { serviceId: 'sessao', now, limit: 200 });
        const after = availableSlots(full, { serviceId: 'sessao', now, limit: 200, busy: blocksAsBusy([block]) });
        const touches = (slot: { professionalId: string; start: string; end: string }) => isBlocked([block], slot);
        expect(before.some(touches)).toBe(true);
        expect(after.some(touches)).toBe(false);
        expect(after.filter((slot) => slot.professionalId === 'bruno')).toEqual(before.filter((slot) => slot.professionalId === 'bruno'));
    });

    it('the free windows of the CRM agenda leave the closed hours out', () => {
        const tuesday = agendaDays('2026-11-30', full, now)[1];
        const open = freeWindows(full, tuesday, [], now).filter((window) => window.professionalId === 'ana');
        expect(open).toEqual([expect.objectContaining({ start: '2026-12-01T11:00:00.000Z', end: '2026-12-01T15:00:00.000Z' })]);
        const closed = freeWindows(full, tuesday, [], now, [block]).filter((window) => window.professionalId === 'ana');
        expect(closed.map((window) => [window.start, window.end])).toEqual([
            ['2026-12-01T11:00:00.000Z', '2026-12-01T12:00:00.000Z'], ['2026-12-01T14:00:00.000Z', '2026-12-01T15:00:00.000Z'],
        ]);
        expect(agendaItems(full, tuesday, [], { now, showFree: true, blocks: [block] }).filter((item) => item.professionalKey === 'ana')).toHaveLength(2);
    });

    it('free slots read from the Clínica Total that touch a closed period are dropped', () => {
        const slots = [
            { professionalId: 'ana', professionalName: 'Dra. Ana', start: '2026-12-01T11:00:00.000Z', end: '2026-12-01T11:50:00.000Z' },
            { professionalId: 'ana', professionalName: 'Dra. Ana', start: '2026-12-01T11:50:00.000Z', end: '2026-12-01T12:40:00.000Z' },
            { professionalId: 'bruno', professionalName: 'Dr. Bruno', start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T12:50:00.000Z' },
        ];
        expect(withoutBlocked(slots, [block]).map((slot) => `${slot.professionalId}@${slot.start}`)).toEqual(['ana@2026-12-01T11:00:00.000Z', 'bruno@2026-12-01T12:00:00.000Z']);
        const tuesday = agendaDays('2026-11-30', full, now)[1];
        expect(agendaItems(full, tuesday, [], { now, showFree: true, free: slots, blocks: [block] })).toHaveLength(2);
    });
});

describe('closing time: patients already booked', () => {
    it('lists the confirmed appointments of that professional inside the period, for the reception', () => {
        const period = { professionalId: 'ana', start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T14:00:00.000Z' };
        const rows = [
            { id: '11111111-1111-1111-1111-111111111111', start: '2026-12-01T13:00:00.000Z', end: '2026-12-01T13:50:00.000Z', status: 'confirmed', professionalId: 'ana', leadId: 'l1', leadName: 'Maria' },
            { id: 'ct-9', start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T12:50:00.000Z', status: 'confirmed', professionalId: 'ana', leadId: null, leadName: null },
            { id: 'x', start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T12:50:00.000Z', status: 'cancelled', professionalId: 'ana', leadId: 'l2', leadName: 'João' },
            { id: 'y', start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T12:50:00.000Z', status: 'confirmed', professionalId: 'bruno', leadId: 'l3', leadName: 'Rui' },
            { id: 'z', start: '2026-12-01T14:00:00.000Z', end: '2026-12-01T14:50:00.000Z', status: 'confirmed', professionalId: 'ana', leadId: 'l4', leadName: 'Depois' },
        ];
        expect(conflictsOf(rows, period)).toEqual([
            { appointmentId: null, start: '2026-12-01T12:00:00.000Z', name: 'Paciente', leadId: null },
            { appointmentId: '11111111-1111-1111-1111-111111111111', start: '2026-12-01T13:00:00.000Z', name: 'Maria', leadId: 'l1' },
        ]);
        expect(cleanConflicts([{ start: 'nope' }, { start: '2026-12-01T12:00:00.000Z', name: '' }, 'x'])).toEqual([{ appointmentId: null, start: '2026-12-01T12:00:00.000Z', name: 'Paciente', leadId: null }]);
    });
});

describe('closing time: wiring', () => {
    it('keeps the table server-only, with RLS on', () => {
        const sql = read('supabase/migrations/20261223120000_platform_agenda_blocks.sql');
        expect(sql).toContain('ALTER TABLE public.agenda_blocks ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.agenda_blocks FROM authenticated');
        expect(sql).toContain('REVOKE ALL ON TABLE public.agenda_blocks FROM anon');
        expect(sql).not.toMatch(/CREATE POLICY/);
    });

    it('lets the professional act only through the own-agenda rule, and the reception through leads:edit', () => {
        const actions = read('src/app/(dashboard)/minha-agenda/block-actions.ts');
        expect(actions).toContain('requireSessionContext({ allowOwnAgendaOnly: true })');
        expect(actions.match(/allowed\.visible\.(some|find)/g)?.length).toBeGreaterThanOrEqual(3);
        expect(actions).toContain('allowed.own.includes(professional.id) ? parsed.note : null');
        const today = read('src/app/(dashboard)/hoje/closed-agenda-actions.ts');
        expect(today.match(/requirePermission\('leads:edit'\)/g)).toHaveLength(2);
    });

    it('cuts closed time from the search, the agenda of both sources and the weekly series, writing nothing to the Clínica Total', () => {
        const service = read('src/services/SchedulingService.ts');
        expect(service).toContain('busy: [...busy, ...blocksAsBusy(blocks)]');
        expect(service).toContain('free: options.free ? withoutBlocked(read.free, blocks) : null');
        expect(service).toContain('AgendaBlockService.addConflict');
        expect(read('src/services/AgendaBlockService.ts')).not.toMatch(/ClinicaTotal/);
        const blocks = read('src/services/AgendaBlockService.ts');
        expect(blocks.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBeGreaterThanOrEqual(8);
    });
});
