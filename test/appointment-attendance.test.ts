import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    APPOINTMENT_ATTENDANCE, APPOINTMENT_ATTENDANCE_LABELS, attendanceLine, canMarkAttendance, rescheduleMessage,
} from '../src/config/scheduling';

const read = (file: string) => readFileSync(file, 'utf8');
const tz = 'America/Sao_Paulo';
const item = { start: '2026-12-01T13:00:00Z', serviceName: 'Avaliação inicial', professionalName: 'Dra. Ana' };
const now = Date.parse('2026-12-01T15:00:00Z');

describe('Appointment attendance', () => {
    it('can be marked only on confirmed appointments that already started', () => {
        expect(canMarkAttendance({ status: 'confirmed', start: item.start }, now)).toBe(true);
        expect(canMarkAttendance({ status: 'confirmed', start: '2026-12-02T13:00:00Z' }, now)).toBe(false);
        expect(canMarkAttendance({ status: 'cancelled', start: item.start }, now)).toBe(false);
        expect(canMarkAttendance({ status: 'confirmed', start: 'not a date' }, now)).toBe(false);
    });

    it('has two values with plain labels and a line for the conversation', () => {
        expect([...APPOINTMENT_ATTENDANCE]).toEqual(['attended', 'no_show']);
        expect(APPOINTMENT_ATTENDANCE_LABELS).toEqual({ attended: 'Veio', no_show: 'Faltou' });
        expect(attendanceLine('attended', item, tz)).toMatch(/^Presença registrada: veio a Avaliação inicial com Dra\. Ana, /);
        expect(attendanceLine('no_show', item, tz)).toMatch(/^Falta registrada: não veio a /);
        expect(attendanceLine(null, item, tz)).toMatch(/^Presença desmarcada: /);
    });

    it('is stored on the appointment with who marked it, keyed by organization', () => {
        const migration = read('supabase/migrations/20261205000000_platform_appointment_attendance.sql');
        expect(migration).toMatch(/add column if not exists attendance text/i);
        expect(migration).toContain("CHECK (attendance IS NULL OR attendance = ANY (ARRAY['attended'::text, 'no_show'::text]))");
        expect(migration).toContain('FOREIGN KEY (attendance_by) REFERENCES public.profiles(id) ON DELETE SET NULL');
        expect(migration).toContain('FOREIGN KEY (rescheduled_from) REFERENCES public.appointments(id) ON DELETE SET NULL');

        const service = read('src/services/SchedulingService.ts');
        const mark = service.slice(service.indexOf('static async markAttendance'), service.indexOf('static async reschedule'));
        expect(mark).toContain("canMarkAttendance({ status: row.status, start: row.starts_at }, now)");
        expect(mark.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBeGreaterThanOrEqual(4);
        // Only a person who came to the scheduled evaluation moves on; the update is guarded by the current stage.
        expect(mark).toContain("attendance === 'attended' && row.lead_id");
        expect(mark).toContain('LEAD_STATUS_EVALUATION_SCHEDULED');
        expect(mark).toContain(".eq('status', status)");
        expect(mark).toContain('recordEvent');
    });

    it('needs permission to edit leads and validates the input', () => {
        const actions = read('src/app/(dashboard)/agenda/actions.ts');
        const mark = actions.slice(actions.indexOf('export async function markAppointmentAttendance'));
        expect(mark).toContain("requirePermission('leads:edit')");
        expect(mark).toContain('/^[0-9a-f-]{36}$/i');
        expect(mark).toContain('APPOINTMENT_ATTENDANCE');
        expect(mark).toContain("revalidatePath('/agenda')");
    });

    it('shows Veio and Faltou on the Agenda for appointments that started', () => {
        const view = read('src/components/agenda/AgendaView.tsx');
        expect(view).toContain('canMarkAttendance');
        expect(view).toContain('markAppointmentAttendance');
        expect(view).toContain('Desfazer marcação');
    });
});

describe('Rescheduling', () => {
    it('books the new time first, links it, then cancels the old one', () => {
        const service = read('src/services/SchedulingService.ts');
        const move = service.slice(service.indexOf('static async reschedule'), service.indexOf('static agentTools'));
        expect(move).toContain("old.status !== 'confirmed'");
        const book = move.indexOf('SchedulingService.book(');
        expect(book).toBeGreaterThan(-1);
        expect(move).toContain('originalId: old.id, reason: input.reason ?? null, confirmation: input.confirmation');
        const sql = read('supabase/migrations/20270108000000_platform_charge_rule.sql');
        const link = sql.indexOf('INSERT INTO public.appointments');
        expect(link).toBeGreaterThan(sql.indexOf('CREATE FUNCTION public.decide_appointment_change'));
        expect(sql.slice(link)).toContain('rescheduled_from');
        expect(sql.indexOf("UPDATE public.appointments SET status = 'cancelled'")).toBeGreaterThan(link);
        expect(move).toContain('leadId: old.lead_id, conversationId: old.conversation_id');
    });

    it('only moves an appointment of the same contact and may tell them on WhatsApp', () => {
        const actions = read('src/app/(dashboard)/atendimento/scheduling-actions.ts');
        const move = actions.slice(actions.indexOf('export async function rescheduleSlot'));
        expect(move).toContain("own.some((item) => item.id === appointmentId && item.status === 'confirmed')");
        expect(move).toContain('SchedulingService.blockedReason(settings, conversation)');
        expect(move).toContain('rescheduleMessage(result.slot, result.timeZone)');
        expect(move).toContain("input?.notifyContact === true");
        expect(rescheduleMessage(item, tz)).toMatch(/^Seu horário foi remarcado: Avaliação inicial com Dra\. Ana, /);
    });

    it('offers Remarcar in the scheduling sheet and on the Agenda', () => {
        const sheet = read('src/components/inbox/SchedulingSheet.tsx');
        expect(sheet).toContain('rescheduleSlot(');
        expect(sheet).toContain('Confirmar remarcação');
        expect(sheet).toContain('Ele é cancelado quando o novo for confirmado.');
        const view = read('src/components/agenda/AgendaView.tsx');
        expect(view).toContain('rescheduleId');
    });
});

describe('Conversation list times', () => {
    it('render on the client only, in the viewer time zone', () => {
        const inbox = read('src/components/inbox/ServiceInbox.tsx');
        expect(inbox).toContain('useSyncExternalStore(noopSubscribe, () => true, () => false)');
        expect(inbox).toContain("onClient ? formatListTime(conversation.lastMessageAt) : ''");
    });
});
