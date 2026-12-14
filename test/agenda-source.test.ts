import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    SCHEDULING_PROVIDERS, agendaIsLocal, availableSlots, isRealAgenda, sanitizeSchedulingSettings, schedulingAgentNote, seriesCovers,
    seriesHolesIn, slotsForAgent, weeklyDates, weeklyLabel, weeklyOf, type WeeklySeries,
} from '../src/config/scheduling';
import {
    daySummary, longDayLabel, myAgendaProfessionals, pickProfessional, professionalColor, shiftDay, shortDayLabel, situationOf, validDay,
} from '../src/config/my-agenda';

const read = (file: string) => readFileSync(file, 'utf8');

const settings = sanitizeSchedulingSettings({
    provider: 'crm',
    timeZone: 'America/Sao_Paulo',
    services: [{ id: 'sessao', name: 'Sessão', durationMinutes: 60 }],
    professionals: [
        { id: 'ana', name: 'Ana Lima', serviceIds: ['sessao'] },
        { id: 'bruno', name: 'Bruno Reis', serviceIds: ['sessao'] },
    ],
    // Tuesdays 15:00 to 18:00.
    hours: [[], [], [{ start: '15:00', end: '18:00' }], [], [], [], []],
    minNoticeHours: 0,
    horizonDays: 14,
});

// Monday 1 Dec 2025, 06:00 in São Paulo.
const MONDAY = Date.UTC(2025, 11, 1, 9, 0);
// Ana sees a patient every Tuesday at 16:00 since November.
const series: WeeklySeries[] = [{ id: 's1', professionalId: 'ana', weekday: 2, startTime: '16:00', durationMinutes: 60, startsOn: '2025-11-04', endsOn: null }];

describe('Official agenda source', () => {
    it('offers the CRM agenda and the Clínica Total as official agendas', () => {
        expect(SCHEDULING_PROVIDERS).toEqual(['none', 'simulated', 'crm', 'clinica_total']);
        expect(sanitizeSchedulingSettings({ provider: 'crm' }).provider).toBe('crm');
        expect(sanitizeSchedulingSettings({ provider: 'clinica_total' }).provider).toBe('clinica_total');
        expect(agendaIsLocal('crm') && agendaIsLocal('simulated')).toBe(true);
        expect(agendaIsLocal('clinica_total') || agendaIsLocal('none')).toBe(false);
        expect(isRealAgenda('crm') && isRealAgenda('clinica_total')).toBe(true);
        expect(isRealAgenda('simulated') || isRealAgenda('none')).toBe(false);
    });

    it('never guesses Clínica Total endpoints: the provider refuses until it is connected', () => {
        const service = read('src/services/SchedulingService.ts');
        expect(service).toContain("throw new Error('CLINICA_TOTAL_NOT_CONNECTED')");
        expect(service).not.toMatch(/clinicatotal\.com\.br|fetch\(/);
        // The CRM agenda books real people; only the simulated one is held to simulated conversations.
        expect(service).toMatch(/const crmProvider: SchedulingProvider = \{\s*id: 'crm',\s*simulated: false/);
    });

    it('the migration allows the new providers, online or in person and fixed weekly times', () => {
        const sql = read('supabase/migrations/20261215000000_platform_agenda_source.sql');
        expect(sql).toContain("ARRAY['simulated'::text, 'crm'::text, 'clinica_total'::text]");
        expect(sql).toContain("ARRAY['in_person'::text, 'online'::text]");
        expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.appointment_series');
        expect(sql).toContain('REVOKE ALL ON TABLE public.appointment_series FROM authenticated');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    });
});

describe('Fixed weekly times', () => {
    it('a hole left by a weekly patient is free only on that date; other times are free every week', () => {
        const slots = availableSlots(settings, { serviceId: 'sessao', now: MONDAY, series });
        const at = (professional: string, iso: string) => slots.find((slot) => slot.professionalId === professional && slot.start === iso);
        // Tuesday 2 Dec, 16:00 São Paulo = 19:00 UTC: Ana's weekly patient cancelled this date (no busy period).
        expect(at('ana', '2025-12-02T19:00:00.000Z')?.kind).toBe('single_date');
        expect(at('ana', '2025-12-02T18:00:00.000Z')?.kind).toBe('every_week');
        expect(at('bruno', '2025-12-02T19:00:00.000Z')?.kind).toBe('every_week');
        expect(availableSlots(settings, { serviceId: 'sessao', now: MONDAY, series, kind: 'single_date' }).map((slot) => slot.start))
            .toEqual(['2025-12-02T19:00:00.000Z', '2025-12-09T19:00:00.000Z']);
    });

    it('an ended or future series does not cover the date', () => {
        expect(seriesCovers([{ ...series[0], endsOn: '2025-11-25' }], { professionalId: 'ana', start: Date.parse('2025-12-02T19:00:00.000Z'), end: Date.parse('2025-12-02T20:00:00.000Z') }, 'America/Sao_Paulo')).toBe(false);
        expect(seriesCovers([{ ...series[0], startsOn: '2025-12-09' }], { professionalId: 'ana', start: Date.parse('2025-12-02T19:00:00.000Z'), end: Date.parse('2025-12-02T20:00:00.000Z') }, 'America/Sao_Paulo')).toBe(false);
        // A half-hour overlap still counts as the patient's time.
        expect(seriesCovers(series, { professionalId: 'ana', start: Date.parse('2025-12-02T19:30:00.000Z'), end: Date.parse('2025-12-02T20:30:00.000Z') }, 'America/Sao_Paulo')).toBe(true);
    });

    it('names the one-off holes inside a longer free window', () => {
        const window = { professionalId: 'ana', start: Date.parse('2025-12-02T18:00:00.000Z'), end: Date.parse('2025-12-02T21:00:00.000Z') };
        expect(seriesHolesIn(series, window, 'America/Sao_Paulo')).toEqual(['16:00']);
        expect(seriesHolesIn(series, { ...window, professionalId: 'bruno' }, 'America/Sao_Paulo')).toEqual([]);
    });

    it('computes the weekly dates and the label', () => {
        expect(weeklyDates('2025-12-30', 3)).toEqual(['2025-12-30', '2026-01-06', '2026-01-13']);
        expect(weeklyOf('2025-12-02T19:00:00.000Z', 'America/Sao_Paulo')).toEqual({ weekday: 2, startTime: '16:00' });
        expect(weeklyLabel({ weekday: 2, startTime: '16:00' })).toBe('Toda terça às 16:00');
        expect(weeklyLabel({ weekday: 6, startTime: '09:00' })).toBe('Todo sábado às 09:00');
    });

    it('tells the assistant which holes are one-off and which can become fixed times', () => {
        const slots = availableSlots(settings, { serviceId: 'sessao', now: MONDAY, series });
        expect(slotsForAgent(slots, settings.timeZone)).toMatch(/vaga só nesta data/);
        expect(slotsForAgent(slots, settings.timeZone)).toMatch(/livre toda semana/);
        expect(schedulingAgentNote(settings)).toMatch(/Para triagem prefira as vagas só nesta data/);
    });

    it('extends series daily, before the reminders', () => {
        const route = read('src/app/api/cron/appointment-reminders/route.ts');
        expect(route.indexOf('extendAllSeries')).toBeGreaterThan(-1);
        expect(route.indexOf('extendAllSeries')).toBeLessThan(route.indexOf('sendAllReminders'));
    });
});

describe('Minha agenda', () => {
    const professionals = [{ id: 'ana', name: 'Ana Lima' }, { id: 'bruno', name: 'Bruno Reis' }];
    const user = '11111111-1111-4111-8111-111111111111';

    it('a professional opens only their own day; the team opens anyone', () => {
        const own = myAgendaProfessionals({ userId: user.toUpperCase(), canManageAgenda: false, links: { ana: user }, professionals });
        expect(own).toEqual({ own: ['ana'], visible: [{ id: 'ana', name: 'Ana Lima' }] });
        expect(pickProfessional('bruno', own)).toBe('ana');
        const team = myAgendaProfessionals({ userId: user, canManageAgenda: true, links: {}, professionals });
        expect(team.visible).toHaveLength(2);
        expect(pickProfessional('bruno', team)).toBe('bruno');
        expect(pickProfessional(null, team)).toBe('ana');
        const nobody = myAgendaProfessionals({ userId: user, canManageAgenda: false, links: {}, professionals });
        expect(nobody.visible).toEqual([]);
        expect(pickProfessional('ana', nobody)).toBeNull();
    });

    it('server actions check the professional of every appointment before acting', () => {
        const actions = read('src/app/(dashboard)/minha-agenda/actions.ts');
        expect(actions).toContain('SchedulingService.professionalOf');
        expect(actions).toContain("context.allowed.visible.some((item) => item.id === professional)");
        expect(actions).toContain("roleAllowsPermission(row.role, 'leads:edit')");
    });

    it('shows one plain situation per appointment', () => {
        const base = { status: 'confirmed' as const, attendance: null, contactConfirmed: false };
        expect(situationOf(base)).toBe('booked');
        expect(situationOf({ ...base, contactConfirmed: true })).toBe('confirmed');
        expect(situationOf({ ...base, attendance: 'attended' })).toBe('attended');
        expect(situationOf({ ...base, attendance: 'no_show' })).toBe('no_show');
        expect(situationOf({ ...base, status: 'cancelled', attendance: 'attended' })).toBe('cancelled');
        expect(daySummary([base, { ...base, attendance: 'attended' }])).toMatchObject({ booked: 1, attended: 1 });
    });

    it('keeps one colour per professional and readable dates', () => {
        expect(professionalColor(professionals, 'ana')).toBe(1);
        expect(professionalColor(professionals, 'bruno')).toBe(2);
        expect(professionalColor(professionals, 'unknown')).toBe(1);
        expect(shiftDay('2025-12-31', 1)).toBe('2026-01-01');
        expect(shortDayLabel('2025-12-02')).toBe('Ter 2');
        expect(longDayLabel('2025-12-02')).toBe('Terça-feira, 2 de dezembro');
        expect(validDay('2025-02-30')).toBeNull();
        expect(validDay('2025-12-02')).toBe('2025-12-02');
    });
});

describe('Psychologist menu', () => {
    it('a professional-only user sees just Minha agenda and never the reception mode', async () => {
        const { careNavigationFor, usesReceptionMenu, PROFESSIONAL_NAVIGATION, RECEPTION_NAVIGATION } = await import('../src/config/workspace');
        const hrefs = (nav: typeof PROFESSIONAL_NAVIGATION) => nav.sections.flatMap((section) => section.items.map((item) => item.href));
        expect(hrefs(careNavigationFor('support', true, true))).toEqual(['/minha-agenda']);
        expect(PROFESSIONAL_NAVIGATION.home).toBe('/minha-agenda');
        expect(usesReceptionMenu('support', true, true)).toBe(false);
        expect(careNavigationFor('support', true, false)).toBe(RECEPTION_NAVIGATION);
        const shell = read('src/lib/workspace-shell.ts');
        expect(shell).toContain("roleAllowsPermission(role, 'leads:edit')");
        expect(shell).toContain('if (isOwnAgendaOnlyRole(role)) return { professionalOnly: true, ownAgendaOnly: true, billingOnly: false };');
        expect(read('src/app/(dashboard)/hoje/page.tsx')).toContain("redirect('/minha-agenda')");
    });
});
