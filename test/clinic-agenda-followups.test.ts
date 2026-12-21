import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    CANCEL_REASON_FIXED_END, CANCEL_REASON_UNKNOWN, cancelReasonCounts, cleanCancelReason, nextLocalDate, noShowTaskTitle, professionalLoad, type AgendaReportAppointment,
} from '../src/config/agenda-insights';
import { sanitizeSchedulingSettings } from '../src/config/scheduling';
import { todayAgendaPreview, tomorrowPreview, tomorrowReminders, type TodayAppointment } from '../src/config/today';

const read = (file: string) => readFileSync(file, 'utf8');

const report = (id: string, extra: Partial<AgendaReportAppointment> = {}): AgendaReportAppointment => ({
    id, professional_id: 'ana', professional_name: 'Dra. Ana', starts_at: '2026-11-20T13:00:00Z', status: 'confirmed',
    attendance: null, cancel_reason: null, rescheduled_from: null, ...extra,
});

describe('Reminders of tomorrow with one button', () => {
    const item = (id: string, extra: Partial<TodayAppointment>): TodayAppointment => ({
        id, start: '2026-12-03T13:00:00Z', end: '2026-12-03T13:50:00Z', serviceName: 'Avaliação', professionalName: 'Dra. Ana', professionalId: 'ana',
        serviceId: 'aval', status: 'confirmed', isSimulated: true, bookedBy: 'user', reminder: null, contactConfirmed: false, attendance: null,
        leadId: id, leadName: `Pessoa ${id}`, ...extra,
    } as TodayAppointment);

    it('says where each reminder stands, missing ones first', () => {
        const list = tomorrowReminders([
            item('a', { contactConfirmed: true, reminder: 'sent', start: '2026-12-03T11:00:00Z' }),
            item('b', { reminder: 'sent' }),
            item('c', { reminder: 'failed' }),
            item('d', { start: '2026-12-03T17:00:00Z' }),
            item('e', { status: 'cancelled' }),
        ]);
        expect(list.map((row) => [row.appointmentId, row.state])).toEqual([['d', 'pending'], ['c', 'failed'], ['b', 'sent'], ['a', 'confirmed']]);
    });

    it('sends only tomorrow, once, and even with automatic reminders off', () => {
        const actions = read('src/app/(dashboard)/hoje/actions.ts');
        const send = actions.slice(actions.indexOf('export async function sendTomorrowReminders'));
        expect(send).toContain("requirePermission('leads:edit')");
        expect(send).toContain('SchedulingService.sendReminders(organizationId, settings, now, tomorrow)');
        const service = read('src/services/SchedulingService.ts');
        const reminders = service.slice(service.indexOf('static async sendReminders'), service.indexOf('static async sendAllReminders'));
        expect(reminders).toContain("if ((!range && !settings.reminder.enabled) || !providerFor(settings)) return counts;");
        expect(reminders).toContain(".is('reminder_sent_at', null).is('contact_confirmed_at', null)");
        // The claim keeps two runs (button and scheduler) from sending twice.
        expect(reminders).toContain(".eq('id', row.id).eq('organization_id', organizationId).is('reminder_sent_at', null).select('id')");
        expect(reminders).toContain('LeadService.latestConversationId(organizationId, row.lead_id)');
        expect(read('src/components/today/TodayView.tsx')).toContain('Enviar lembretes');
    });
});

describe('Tomorrow preview on Today', () => {
    it('shows the five earliest rows and reports how many remain for the full Agenda', () => {
        const items = Array.from({ length: 12 }, (_, index) => ({ id: index + 1, start: `2026-12-22T${String(8 + index).padStart(2, '0')}:00:00.000Z` })).reverse();
        const preview = tomorrowPreview(items);
        expect(preview.appointments.map((item) => item.id)).toEqual([1, 2, 3, 4, 5]);
        expect(preview.remainingCount).toBe(7);
    });

    it('shows all rows when there are five or fewer and nothing when empty', () => {
        expect(tomorrowPreview([{ start: '2026-12-22T09:00:00.000Z' }, { start: '2026-12-22T08:00:00.000Z' }])).toEqual({
            appointments: [{ start: '2026-12-22T08:00:00.000Z' }, { start: '2026-12-22T09:00:00.000Z' }], remainingCount: 0,
        });
        expect(tomorrowPreview([])).toEqual({ appointments: [], remainingCount: 0 });
    });
});

describe('Today agenda preview', () => {
    const item = (id: string, start: string, end: string): TodayAppointment => ({
        id, start, end, serviceName: 'Sessão', professionalName: 'Profissional', professionalId: id,
        serviceId: 'service', status: 'confirmed', isSimulated: false, bookedBy: 'user', reminder: null,
        contactConfirmed: false, attendance: null, leadId: id, leadName: `Pessoa ${id}`,
    } as TodayAppointment);

    it('shows the five soonest upcoming appointments, retaining their chronology', () => {
        const appointments = Array.from({ length: 8 }, (_, index) => item(
            String(index + 1), `2026-12-21T${String(12 + index).padStart(2, '0')}:00:00.000Z`,
            `2026-12-21T${String(12 + index).padStart(2, '0')}:50:00.000Z`,
        )).reverse();
        const preview = todayAgendaPreview(appointments, Date.parse('2026-12-21T11:30:00.000Z'));
        expect(preview.appointments.map((row) => row.id)).toEqual(['1', '2', '3', '4', '5']);
        expect(preview).toMatchObject({ remainingCount: 3, hasUpcoming: true, showNowMarker: false });
        expect(appointments[0].id).toBe('8');
    });

    it('shows the five most recent appointments when none are upcoming', () => {
        const appointments = Array.from({ length: 7 }, (_, index) => item(
            String(index + 1), `2026-12-21T${String(6 + index).padStart(2, '0')}:00:00.000Z`,
            `2026-12-21T${String(6 + index).padStart(2, '0')}:50:00.000Z`,
        ));
        const preview = todayAgendaPreview(appointments, Date.parse('2026-12-21T13:00:00.000Z'));
        expect(preview.appointments.map((row) => row.id)).toEqual(['3', '4', '5', '6', '7']);
        expect(preview).toMatchObject({ remainingCount: 2, hasUpcoming: false, showNowMarker: false });
    });

    it('marks the transition from completed to upcoming appointments', () => {
        const appointments = [
            item('past', '2026-12-21T09:00:00.000Z', '2026-12-21T09:50:00.000Z'),
            item('next', '2026-12-21T12:00:00.000Z', '2026-12-21T12:50:00.000Z'),
        ];
        expect(todayAgendaPreview(appointments, Date.parse('2026-12-21T11:00:00.000Z')).showNowMarker).toBe(true);
    });
});

describe('Why appointments were cancelled', () => {
    it('accepts only the listed reasons and does not count reschedules', () => {
        expect(cleanCancelReason('Dinheiro')).toBe('Dinheiro');
        // Older names read as the new ones (renamed in 20261217000000).
        expect(cleanCancelReason('Valor')).toBe('Dinheiro');
        expect(cleanCancelReason('<script>')).toBeNull();
        const rows = [
            report('1', { status: 'cancelled', cancel_reason: 'Dinheiro' }),
            report('2', { status: 'cancelled', cancel_reason: 'Valor' }),
            report('3', { status: 'cancelled' }),
            report('4', { status: 'cancelled', cancel_reason: 'Saúde ou imprevisto' }),
            report('5', { rescheduled_from: '4' }),
            report('8', { status: 'cancelled', cancel_reason: CANCEL_REASON_FIXED_END }),
        ];
        expect(cancelReasonCounts(rows)).toEqual([{ reason: 'Dinheiro', count: 2 }, { reason: CANCEL_REASON_UNKNOWN, count: 1 }]);
        // Counted by when it was cancelled, not by the date of the time.
        const dated = [report('6', { status: 'cancelled', cancel_reason: 'Dinheiro', starts_at: '2026-12-20T13:00:00Z', cancelled_at: '2026-12-01T10:00:00Z' }),
            report('7', { status: 'cancelled', cancel_reason: 'Outro', cancelled_at: '2026-10-01T10:00:00Z' })];
        expect(cancelReasonCounts(dated, '2026-11-01T00:00:00Z')).toEqual([{ reason: 'Dinheiro', count: 1 }]);
    });

    it('is chosen when cancelling and stored per organization', () => {
        expect(read('supabase/migrations/20261207000000_platform_appointment_cancel_reason.sql')).toContain('ADD COLUMN IF NOT EXISTS cancel_reason text');
        const actions = read('src/app/(dashboard)/atendimento/scheduling-actions.ts');
        expect(actions).toContain('const clean = cleanCancelReason(reason);');
        expect(actions).toContain("by: { type: 'user', userId: ready.userId }, leadId: ready.conversation.leadId, decision");
        expect(read('src/services/SchedulingService.ts')).toContain('cleanCancelReason(reason), options.decision');
        expect(read('src/components/inbox/SchedulingSheet.tsx')).toContain('Por que vai cancelar?');
        expect(read('src/components/leads/LeadJourneyReport.tsx')).toContain('Por que cancelaram');
    });
});

describe('Agenda per professional', () => {
    const settings = sanitizeSchedulingSettings({
        provider: 'simulated', timeZone: 'America/Sao_Paulo',
        services: [{ id: 'aval', name: 'Avaliação', durationMinutes: 60 }],
        professionals: [{ id: 'ana', name: 'Dra. Ana', serviceIds: ['aval'] }, { id: 'bia', name: 'Dra. Bia', serviceIds: ['aval'] }],
        hours: [[], [{ start: '09:00', end: '12:00' }], [], [], [], [], []],
    });

    it('measures booked and free hours in the next 7 days and misses in the period', () => {
        // Sunday 2026-12-06, 12:00 in São Paulo: the next Monday is the only open day.
        const now = Date.parse('2026-12-06T15:00:00Z');
        const upcoming = [{
            id: 'x', start: '2026-12-07T12:00:00Z', end: '2026-12-07T13:00:00Z', serviceName: 'Avaliação', professionalName: 'Dra. Ana', professionalId: 'ana',
            serviceId: 'aval', status: 'confirmed', isSimulated: true, bookedBy: 'user', reminder: null, contactConfirmed: false, attendance: null, leadId: 'l', leadName: 'L',
        }] as Parameters<typeof professionalLoad>[1];
        const rows = professionalLoad(settings, upcoming, [
            report('p1', { attendance: 'attended' }), report('p2', { attendance: 'no_show' }), report('p3', { attendance: 'no_show', status: 'cancelled' }),
            report('p4', { professional_id: 'bia', professional_name: 'Dra. Bia', attendance: 'attended' }),
        ], now);
        expect(rows.find((row) => row.key === 'ana')).toMatchObject({ bookedMinutes: 60, freeMinutes: 120, occupancy: 33.3, attended: 1, noShow: 1, noShowRate: 50 });
        expect(rows.find((row) => row.key === 'bia')).toMatchObject({ bookedMinutes: 0, freeMinutes: 180, occupancy: 0, attended: 1, noShow: 0 });
    });

    it('reads appointments of the caller organization only', () => {
        const service = read('src/services/SchedulingService.ts');
        const rows = service.slice(service.indexOf('static async reportRows'), service.indexOf('* Moves a confirmed appointment'));
        expect(rows.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBe(2);
        expect(rows.match(/\.from\('appointments'\)/g)?.length).toBe(2);
        expect(read('src/app/(dashboard)/leads/actions.ts')).toContain('professionalLoad(scheduling, upcoming, period, now, blocks)');
    });
});

describe('Call task when someone misses', () => {
    it('is titled with the day and due the next day, in the clinic time zone', () => {
        expect(noShowTaskTitle('2026-11-30T13:00:00Z', 'America/Sao_Paulo')).toBe('Ligar para remarcar (faltou em 30/11)');
        expect(nextLocalDate(Date.parse('2026-12-02T02:00:00Z'), 'America/Sao_Paulo')).toBe('2026-12-02');
        expect(nextLocalDate(Date.parse('2026-12-31T15:00:00Z'), 'America/Sao_Paulo')).toBe('2027-01-01');
    });

    it('goes to the owner, once, and leaves when the miss is undone', () => {
        const service = read('src/services/SchedulingService.ts');
        const sync = service.slice(service.indexOf('private static async syncNoShowTask'), service.indexOf('static async reportRows'));
        expect(sync).toContain("owner_id || userId");
        expect(sync).toContain("if (existing?.length) return;");
        expect(sync).toContain(".eq('status', 'pending').eq('source', 'automation')");
        expect(sync.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBe(3);
        expect(service).toContain("attendance === 'no_show' || row.attendance === 'no_show'");
        // activities.source only accepts manual, automation and ai_suggestion.
        expect(sync).toContain("source: 'automation'");
        expect(read('src/services/LeadService.ts')).toContain("source: 'manual', created_at: now");
    });
});
