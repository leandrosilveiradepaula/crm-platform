import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { careFlows, dailyRunLabel, type CareFlowFacts } from '../src/config/care-flows';
import { DEFAULT_SCHEDULING_SETTINGS, reminderCutoff, reminderTimingLabel } from '../src/config/scheduling';

const facts = (over: Partial<CareFlowFacts> = {}): CareFlowFacts => ({
    reminder: { enabled: true, hoursBefore: 24, templateName: null, templateLanguage: 'pt_BR' },
    agendaReady: true, inactivityDays: 5, inactivityWatched: ['Novo contato', 'Em atendimento'], inactivityExit: 'Não agendou',
    returnMonths: 3, assistantReady: true, agentCanBook: false, channelConnected: false, dailyRunLabel: '9h', ...over,
});

describe('Fluxos', () => {
    it('reads the reminder lead time in days, because the job runs once a day', () => {
        const settings = (hoursBefore: number) => ({ timeZone: 'America/Sao_Paulo', reminder: { ...DEFAULT_SCHEDULING_SETTINGS.reminder, hoursBefore } });
        // 02/12/2026 09:00 in São Paulo (12:00 UTC).
        const now = Date.UTC(2026, 11, 2, 12, 0);
        // "Na véspera": every appointment of tomorrow, up to midnight of 04/12 local (03:00 UTC).
        expect(new Date(reminderCutoff(settings(24), now)).toISOString()).toBe('2026-12-04T03:00:00.000Z');
        expect(new Date(reminderCutoff(settings(48), now)).toISOString()).toBe('2026-12-05T03:00:00.000Z');
        // Shorter lead times fall back to the rest of today.
        expect(new Date(reminderCutoff(settings(12), now)).toISOString()).toBe('2026-12-03T03:00:00.000Z');
        expect(reminderTimingLabel(24)).toBe('Na véspera');
        expect(reminderTimingLabel(48)).toBe('Dois dias antes');
        expect(reminderTimingLabel(2)).toBe('No próprio dia, de manhã');
    });

    it('says the daily run hour in the clinic time zone', () => {
        expect(dailyRunLabel(12, 'America/Sao_Paulo', Date.UTC(2026, 11, 2))).toBe('9h');
        expect(dailyRunLabel(12, 'America/Manaus', Date.UTC(2026, 11, 2))).toBe('8h');
    });

    it('marks each flow on, off or missing setup from the real settings', () => {
        const byKey = (list: ReturnType<typeof careFlows>) => Object.fromEntries(list.map((flow) => [flow.key, flow.state]));
        expect(byKey(careFlows(facts()))).toEqual({ 'first-contact': 'on', confirmation: 'on', 'no-answer': 'on', comeback: 'on', 'no-show': 'on' });
        const off = byKey(careFlows(facts({ reminder: { ...facts().reminder, enabled: false }, inactivityDays: null, assistantReady: false, agendaReady: false })));
        expect(off).toEqual({ 'first-contact': 'setup', confirmation: 'setup', 'no-answer': 'off', comeback: 'on', 'no-show': 'setup' });
    });

    it('draws the confirmation with its daily timing and the "Confirmo" branch', () => {
        const flow = careFlows(facts({ reminder: { ...facts().reminder, hoursBefore: 48, templateName: 'lembrete_consulta' } })).find((item) => item.key === 'confirmation')!;
        expect(flow.stateNote).toBe('Dois dias antes, na rodada diária das 9h.');
        expect(flow.steps.map((step) => step.kind)).toEqual(['trigger', 'wait', 'action', 'branch']);
        expect(flow.steps[2].detail).toContain('lembrete_consulta');
        expect(flow.steps[3].branches?.map((branch) => branch.label)).toEqual(['Sim', 'Não']);
        const noAnswer = careFlows(facts()).find((item) => item.key === 'no-answer')!;
        expect(noAnswer.steps[0].detail).toContain('"Novo contato" ou "Em atendimento"');
        expect(noAnswer.steps.at(-1)!.title).toBe('Vai para "Não agendou"');
    });

    it('schedules the reminders once a day on the free hosting plan', () => {
        const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as { crons: { path: string; schedule: string }[] };
        const reminders = vercel.crons.find((cron) => cron.path === '/api/cron/appointment-reminders');
        expect(reminders?.schedule).toBe('0 12 * * *');
        expect(readFileSync('src/app/(dashboard)/fluxos/page.tsx', 'utf8')).toContain('REMINDER_RUN_UTC_HOUR = 12');
        for (const cron of vercel.crons) expect(cron.schedule).toMatch(/^\d+ \d+ \* \* \*$/);
    });
});
