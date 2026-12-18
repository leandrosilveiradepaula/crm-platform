import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CANCEL_REASON_FIXED_END, CANCEL_REASON_GROUPS, cancelReasonGroup, cleanNoShowReason } from '../src/config/agenda-insights';
import {
    ATTENDANCE_RULES, computeAttendanceReport, frequencyLine, frequencyOf, isAtRisk, movedIds, patientAlerts, sessionOutcome, type AttendanceRow,
} from '../src/config/attendance-insights';
import { lossReasonFor, resolveLeadFunnel } from '../src/config/lead-funnel';
import { receptionDraft } from '../src/config/reception-automation';

const read = (path: string) => readFileSync(path, 'utf8');
const NOW = Date.parse('2026-12-04T15:00:00Z');
const DAY = 86_400_000;
const at = (daysAgo: number, hour = 14) => new Date(NOW - daysAgo * DAY + (hour - 15) * 3_600_000).toISOString();
let seq = 0;
const row = (lead: string, daysAgo: number, extra: Partial<AttendanceRow> = {}): AttendanceRow => ({
    id: `r${++seq}`, lead_id: lead, professional_id: 'p1', professional_name: 'Dra. Fictícia', starts_at: at(daysAgo),
    status: 'confirmed', attendance: 'attended', cancel_reason: null, rescheduled_from: null, ...extra,
});
const cancelled = (lead: string, daysAgo: number, reason: string | null, extra: Partial<AttendanceRow> = {}) =>
    row(lead, daysAgo, { status: 'cancelled', attendance: null, cancel_reason: reason, ...extra });

describe('Cancellation reasons in groups', () => {
    it('separates the patient, the clinic and dissatisfaction', () => {
        expect(CANCEL_REASON_GROUPS.map((group) => group.key)).toEqual(['patient', 'clinic', 'dissatisfaction', 'other']);
        expect(cancelReasonGroup('Trabalho ou horário')).toBe('patient');
        expect(cancelReasonGroup('Viagem')).toBe('patient');
        expect(cancelReasonGroup('Profissional desmarcou')).toBe('clinic');
        expect(cancelReasonGroup('Não se adaptou ao profissional')).toBe('dissatisfaction');
        expect(cancelReasonGroup('Horário não serve mais')).toBe('patient');
        expect(cancelReasonGroup(null)).toBeNull();
        expect(cleanNoShowReason('Esqueceu')).toBe('Esqueceu');
        expect(cleanNoShowReason('qualquer')).toBeNull();
    });
});

describe('Session outcome', () => {
    it('never counts a reschedule, the end of a fixed time or a future date', () => {
        const old = cancelled('a', 10, null);
        const moved = row('a', 3, { rescheduled_from: old.id });
        const ids = movedIds([old, moved]);
        expect(sessionOutcome(old, ids, NOW)).toBe('moved');
        expect(sessionOutcome(cancelled('a', -5, CANCEL_REASON_FIXED_END), ids, NOW)).toBe('not_session');
        expect(sessionOutcome(cancelled('a', 5, CANCEL_REASON_FIXED_END), ids, NOW)).toBe('not_session');
        expect(sessionOutcome(row('a', -2), ids, NOW)).toBe('future');
        expect(sessionOutcome(row('a', 2, { attendance: null }), ids, NOW)).toBe('held');
        expect(sessionOutcome(row('a', 2, { attendance: 'no_show' }), ids, NOW)).toBe('no_show');
        expect(sessionOutcome(cancelled('a', 2, 'Profissional desmarcou'), ids, NOW)).toBe('cancel_clinic');
        expect(sessionOutcome(cancelled('a', 2, null), ids, NOW)).toBe('cancel_unknown');
    });
});

describe('Frequency of a patient', () => {
    it('does not count against the patient what the clinic called off', () => {
        const rows = [row('a', 50), row('a', 43), cancelled('a', 36, 'Trabalho ou horário'), row('a', 29, { attendance: 'no_show', no_show_reason: 'Trabalho ou horário' }),
            cancelled('a', 22, 'Profissional desmarcou'), row('a', 15), cancelled('a', 8, 'Viagem')];
        const frequency = frequencyOf(rows, NOW);
        expect(frequency).toMatchObject({ sessions: 6, held: 3, cancelled: 2, noShow: 1, clinicCancelled: 1, topReason: 'Trabalho ou horário' });
        expect(frequency.missRate).toBe(0.5);
        expect(isAtRisk(frequency)).toBe(true);
        expect(frequencyLine(frequency)).toBe('Veio a 3 de 6 sessões · cancelou 2 · faltou 1 · a clínica desmarcou 1');
    });

    it('needs a few sessions before calling it a risk', () => {
        expect(isAtRisk(frequencyOf([row('b', 10), cancelled('b', 3, 'Viagem')], NOW))).toBe(false);
        expect(ATTENDANCE_RULES.riskShare).toBe(0.5);
        expect(ATTENDANCE_RULES.riskDays).toBe(60);
        expect(ATTENDANCE_RULES.goneDays).toBe(21);
    });
});

describe('Alerts on "Hoje"', () => {
    const people: Record<string, { name: string; kind: 'open' | 'won' | 'lost' | 'closed' }> = {
        risk: { name: 'Ana Fictícia', kind: 'won' }, gone: { name: 'Bruno Fictício', kind: 'won' }, booked: { name: 'Carla Fictícia', kind: 'won' },
        ended: { name: 'Davi Fictício', kind: 'closed' }, fine: { name: 'Eva Fictícia', kind: 'won' }, old: { name: 'Fábio Fictício', kind: 'won' },
    };
    const rows = [
        // Cancelled or missed 3 of 4 in 2 months, still coming.
        row('risk', 40), cancelled('risk', 30, 'Trabalho ou horário'), row('risk', 20, { attendance: 'no_show' }), cancelled('risk', 6, 'Trabalho ou horário'), row('risk', -1),
        // Nothing for 5 weeks and nothing booked.
        row('gone', 60), row('gone', 35),
        // Away for 5 weeks but booked.
        row('booked', 35), row('booked', -3),
        // Ended care: not an alert.
        row('ended', 70), row('ended', 63, { attendance: 'no_show' }), cancelled('ended', 56, 'Dinheiro'), cancelled('ended', 49, 'Dinheiro'),
        // Coming every week.
        row('fine', 14), row('fine', 7), row('fine', 0.2),
        // Last session over 6 months ago: history, not an alert.
        row('old', 200),
    ];
    const alerts = patientAlerts(rows, NOW, (id) => people[id] ?? null);

    it('lists who cancels or misses half of the sessions', () => {
        expect(alerts.risk.map((item) => item.leadName)).toEqual(['Ana Fictícia']);
        expect(alerts.risk[0].detail).toBe('Cancelou ou faltou 3 de 4 sessões em 2 meses');
        expect(alerts.risk[0].topReason).toBe('Trabalho ou horário');
    });

    it('lists who stopped coming, only in ongoing care and without a booking', () => {
        expect(alerts.gone.map((item) => item.leadName)).toEqual(['Bruno Fictício']);
        expect(alerts.gone[0].detail).toBe('Não vem há 5 semanas e não tem horário marcado');
    });

    it('has ready messages that ask nothing about health', () => {
        expect(receptionDraft('risco', 'Ana Fictícia')).toContain('Oi, Ana!');
        expect(receptionDraft('sumiu', null)).toContain('Sentimos sua falta');
        for (const kind of ['risco', 'sumiu']) expect(receptionDraft(kind, 'Ana')).not.toMatch(/saúde|diagn|tratamento/i);
    });
});

describe('Administrator indicators', () => {
    const rows = [
        row('a', 100, { professional_id: 'p1' }), row('a', 60, { professional_id: 'p1' }), row('a', 20, { professional_id: 'p1', unit: 'Centro' }),
        cancelled('a', 10, 'Não se adaptou ao profissional', { professional_id: 'p1', cancel_note: 'não me senti à vontade', cancelled_at: at(11) }),
        row('b', 50, { professional_id: 'p2', professional_name: 'Dr. Fictício' }), row('b', 45, { professional_id: 'p2', professional_name: 'Dr. Fictício', attendance: 'no_show', no_show_reason: 'Esqueceu' }),
        cancelled('b', 30, 'Profissional desmarcou', { professional_id: 'p2', professional_name: 'Dr. Fictício' }),
        cancelled('b', -10, CANCEL_REASON_FIXED_END, { professional_id: 'p2', professional_name: 'Dr. Fictício' }),
    ];
    const report = computeAttendanceReport({
        period: '90', rows, now: NOW, timeZone: 'America/Sao_Paulo', leadNames: (id) => ({ a: 'Ana Fictícia', b: 'Bruno Fictício' }[id] ?? null),
        endReasons: ['Parou de vir', 'Alta combinada', 'Parou de vir', null],
    });

    it('counts the period, who cancelled and why', () => {
        expect(report.totals).toMatchObject({ total: 6, held: 3, patientCancelled: 1, clinicCancelled: 1, noShow: 1 });
        expect(report.cancelGroups.map((group) => [group.key, group.count])).toEqual([['clinic', 1], ['dissatisfaction', 1]]);
        expect(report.noShowReasons).toEqual([{ reason: 'Esqueceu', count: 1 }]);
        expect(report.endReasons).toEqual([{ reason: 'Parou de vir', count: 2 }, { reason: 'Alta combinada', count: 1 }, { reason: 'Sem motivo registrado', count: 1 }]);
        expect(report.comments).toEqual([expect.objectContaining({ reason: 'Não se adaptou ao profissional', note: 'não me senti à vontade' })]);
    });

    it('compares professionals, with retention', () => {
        const first = report.professionals.find((item) => item.key === 'p1')!;
        expect(first).toMatchObject({ total: 3, held: 2, dissatisfaction: 1, patients: 1 });
        expect(first.stayed1).toEqual({ started: 1, stayed: 1, rate: 100 });
        expect(first.stayed3).toEqual({ started: 1, stayed: 0, rate: 0 });
        const second = report.professionals.find((item) => item.key === 'p2')!;
        expect(second).toMatchObject({ clinicCancelled: 1, noShow: 1, clinicCancelRate: 33.3 });
        expect(report.units).toEqual([expect.objectContaining({ key: 'Centro', total: 1 })]);
    });
});

describe('Why care ended ("Encerrado / alta")', () => {
    it('offers its own reasons on the closed stage of the clinic journey', () => {
        const funnel = resolveLeadFunnel({ preset: 'psychology_clinic' });
        const closed = funnel.stages.find((stage) => stage.kind === 'closed')!;
        expect(funnel.endReasons).toEqual(expect.arrayContaining(['Alta combinada', 'Parou de vir', 'Não se adaptou ao profissional']));
        expect(lossReasonFor(funnel, closed.key, 'Parou de vir')).toBe('Parou de vir');
        expect(lossReasonFor(funnel, closed.key, 'Sem resposta')).toBeNull();
        expect(resolveLeadFunnel(null).endReasons).toEqual([]);
    });
});

describe('Who sees what', () => {
    const actions = read('src/app/(dashboard)/leads/actions.ts');
    const service = read('src/services/SchedulingService.ts');
    it('keeps the indicators and the patients’ words with administrators', () => {
        expect(actions).toMatch(/getAttendanceReport[\s\S]*?requirePermission\('settings:manage_organization'\)/);
        expect(actions).toContain("{ withNotes: true }");
        expect(actions).toMatch(/getLeadAttendance[\s\S]*?requirePermission\('leads:edit'\)[\s\S]*?\{ leadIds: \[leadId\] \}\)/);
        expect(actions).toContain("professionalLoad(scheduling, upcoming, period, now, blocks).map((row) => detailed ? row : { ...row, attended: 0, noShow: 0, noShowRate: null })");
        const rows = service.slice(service.indexOf('static async attendanceRows'), service.indexOf('static async setNoShowReason'));
        expect(rows).toContain("(options.withNotes ? ',cancel_note' : '')");
        expect(rows).toContain(".eq('organization_id', organizationId)");
        expect(service).toMatch(/setNoShowReason[\s\S]*?\.eq\('id', appointmentId\)\.eq\('organization_id', organizationId\)\.eq\('attendance', 'no_show'\)/);
        expect(read('src/app/(dashboard)/hoje/actions.ts')).toMatch(/setNoShowReason[\s\S]*?requirePermission\('leads:edit'\)/);
        // The therapist's own screen shows no numbers.
        expect(read('src/components/agenda/MyAgendaView.tsx')).not.toMatch(/attendance-insights|Frequência|cancelou/);
    });

    it('stores who cancelled and the notes without opening the table', () => {
        const sql = read('supabase/migrations/20261217000000_platform_attendance_insights.sql');
        expect(sql).toContain('ADD COLUMN IF NOT EXISTS cancel_note text');
        expect(sql).toContain("cancelled_by_type = ANY (ARRAY['user'::text, 'agent'::text, 'system'::text])");
        expect(sql).not.toMatch(/\bGRANT\b|CREATE POLICY|DROP |DELETE FROM/);
        // Ending a fixed time never writes the cancellations directly: each date goes through the charge decision.
        expect(service).not.toContain('CANCEL_REASON_FIXED_END');
        expect(service).toContain("rpc('end_appointment_series'");
        expect(read('supabase/migrations/20270108000000_platform_charge_rule.sql')).toContain("'Horário fixo encerrado'");
    });

    it('asks the patient the reason gently, once, without health details', () => {
        const note = read('src/config/reception-automation.ts');
        expect(note).toContain('pergunte com gentileza o motivo, uma vez só');
        expect(note).toContain('Não peça detalhes de saúde');
        const tools = read('src/services/AppointmentChangeService.ts');
        expect(tools).toContain("group.key !== 'clinic'");
        expect(tools).toContain("by: { type: 'agent' }, note: cleanPreference(args.motivo) || null");
    });
});
