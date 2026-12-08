import { describe, expect, it } from 'vitest';
import { availableSlots, newProfessional, professionalHours, sanitizeSchedulingSettings, schedulingIssues } from '../src/config/scheduling';
import { agendaDays, freeWindows } from '../src/config/agenda';
import { clinicaTotalServiceMinutes, clinicaTotalWeeklyHours, withClinicaTotalSchedule, type ClinicaTotalHourRow } from '../src/config/clinica-total';

// Monday 2026-12-14, 00:00 in São Paulo.
const MONDAY = Date.parse('2026-12-14T03:00:00Z');
const base = {
    provider: 'crm',
    timeZone: 'America/Sao_Paulo',
    services: [{ id: 'psi', name: 'Psicoterapia', durationMinutes: 50 }, { id: 'psq', name: 'Psiquiatria', durationMinutes: 50 }],
    hours: [[], [{ start: '08:00', end: '10:00' }], [], [], [], [], []],
    minNoticeHours: 0,
};
const rows: ClinicaTotalHourRow[] = [
    { codigo_profissional: 7, dia_semana: 2, hora_inicial: '14:00', hora_final: '15:40', intervalo: 50 },
    { codigo_profissional: 7, dia_semana: 4, hora_inicial: '08:00:00', hora_final: '12:10:00', intervalo: 50 },
    { codigo_profissional: 7, dia_semana: 2, hora_inicial: '07:10', hora_final: '09:40', intervalo: 50 },
    { codigo_profissional: 9, dia_semana: 3, hora_inicial: '08:00', hora_final: '09:00', intervalo: 30 },
];

describe('Weekly hours of each professional', () => {
    const settings = sanitizeSchedulingSettings({
        ...base,
        professionals: [
            newProfessional('ana', 'Ana', ['psi']),
            { ...newProfessional('bia', 'Bia', ['psi']), hours: [[], [{ start: '14:00', end: '15:40' }], [], [], [], [], []] },
        ],
    });

    it('keeps own hours, or follows the clinic when null', () => {
        expect(settings.professionals[0].hours).toBeNull();
        expect(professionalHours(settings, settings.professionals[0])).toBe(settings.hours);
        expect(professionalHours(settings, settings.professionals[1])[1]).toEqual([{ start: '14:00', end: '15:40' }]);
        expect(sanitizeSchedulingSettings({ professionals: [{ id: 'x', name: 'X', hours: [[]] }] }).professionals[0].hours).toBeNull();
    });

    it('offers each professional only inside their own hours', () => {
        const slots = availableSlots(settings, { serviceId: 'psi', now: MONDAY, limit: 20 });
        const of = (id: string) => slots.filter((slot) => slot.professionalId === id && slot.start < '2026-12-15').map((slot) => slot.start);
        expect(of('ana')).toEqual(['2026-12-14T11:00:00.000Z', '2026-12-14T11:50:00.000Z']);
        expect(of('bia')).toEqual(['2026-12-14T17:00:00.000Z', '2026-12-14T17:50:00.000Z']);
    });

    it('shows free time in the agenda by the professional hours, and opens a day only a professional works', () => {
        const day = agendaDays('2026-12-14', settings, MONDAY)[0];
        const windows = freeWindows(settings, day, [], MONDAY);
        expect(windows.find((item) => item.professionalId === 'bia')).toMatchObject({ start: '2026-12-14T17:00:00.000Z', end: '2026-12-14T18:40:00.000Z' });
        const onlyOwn = sanitizeSchedulingSettings({ ...base, hours: Array.from({ length: 7 }, () => []), professionals: [{ ...newProfessional('c', 'C', ['psi']), hours: [[], [], [{ start: '08:00', end: '09:00' }], [], [], [], []] }] });
        expect(agendaDays('2026-12-14', onlyOwn, MONDAY).map((item) => item.open)).toEqual([false, true, false, false, false, false, false]);
        expect(schedulingIssues(onlyOwn)).not.toContain('Defina os horários de pelo menos um dia.');
    });
});

describe('Hours and service lengths from the Clínica Total', () => {
    it('turns profissional_horario into a week, Sunday first, in time order', () => {
        const week = clinicaTotalWeeklyHours(rows, 7)!;
        expect(week[1]).toEqual([{ start: '07:10', end: '09:40' }, { start: '14:00', end: '15:40' }]);
        expect(week[3]).toEqual([{ start: '08:00', end: '12:10' }]);
        expect(week[0]).toEqual([]);
        expect(clinicaTotalWeeklyHours(rows, 1)).toBeNull();
    });

    it('takes the most common length of the services whose name holds every word', () => {
        const services = [
            { codigo_servico: 1, nome: 'PSIQUIATRIA', procedimentos: [{ tempo: 30 }] },
            { codigo_servico: 2, nome: 'PSIQUIATRIA', procedimentos: [{ tempo: 30 }] },
            { codigo_servico: 3, nome: 'PSICOTERAPIA INDIVIDUAL', procedimentos: [{ tempo: 50 }] },
            { codigo_servico: 4, nome: 'PSICOTERAPIA FAMILIA', procedimentos: [{ tempo: 30 }] },
            { codigo_servico: 5, nome: 'PSICOTERAPIA CASAL', procedimentos: [{ tempo: 50 }] },
            { codigo_servico: 6, nome: 'ACOMPANHANTE TERAPEUTICO', procedimentos: [{ tempo: 1200 }] },
        ];
        expect(clinicaTotalServiceMinutes(services, 'Psiquiatria')).toBe(30);
        expect(clinicaTotalServiceMinutes(services, 'Psicoterapia')).toBe(50);
        expect(clinicaTotalServiceMinutes(services, 'Casal e família')).toBeNull();
        expect(clinicaTotalServiceMinutes(services, 'Psicoterapia de casal')).toBe(50);
        expect(clinicaTotalServiceMinutes(services, 'Acompanhante terapêutico')).toBeNull();
        expect(clinicaTotalServiceMinutes(services, 'Fonoaudiologia')).toBeNull();
    });

    it('copies them into the settings of linked professionals only, and says what changed', () => {
        const settings = sanitizeSchedulingSettings({
            ...base,
            professionals: [newProfessional('ana', 'Ana', ['psi'], 7), newProfessional('bia', 'Bia', ['psi'], 5), newProfessional('caio', 'Caio', ['psi'])],
        });
        const result = withClinicaTotalSchedule(settings, rows, [{ codigo_servico: 1, nome: 'PSIQUIATRIA', procedimentos: [{ tempo: 30 }] }]);
        expect(result.professionals).toBe(1);
        expect(result.services).toBe(1);
        expect(result.settings.professionals.map((item) => item.hours === null)).toEqual([false, true, true]);
        expect(result.settings.services.find((item) => item.id === 'psq')?.durationMinutes).toBe(30);
        const again = withClinicaTotalSchedule(result.settings, rows, [{ codigo_servico: 1, nome: 'PSIQUIATRIA', procedimentos: [{ tempo: 30 }] }]);
        expect([again.professionals, again.services]).toEqual([0, 0]);
    });
});
