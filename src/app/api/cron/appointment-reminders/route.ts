import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { SchedulingService } from '@/services/SchedulingService';
import { SessionNoteService } from '@/services/SessionNoteService';
import { PatientSurveyService } from '@/services/PatientSurveyService';
import { ProfessionalProfileService } from '@/services/ProfessionalProfileService';
import { AgendaAlertService } from '@/services/AgendaAlertService';
import { AlertCenterService } from '@/services/AlertCenterService';
import { PaymentReminderService } from '@/services/PaymentReminderService';
import { AuthGuardService } from '@/services/AuthGuardService';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/**
 * Appointment reminders, called by a scheduler (for example hourly) with
 * `Authorization: Bearer <CRON_SECRET>`. Without the secret configured the
 * route stays closed. Answers only counts, never contact data.
 */
export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET || '';
    const header = request.headers.get('authorization') || '';
    if (secret.length < 16 || !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    try {
        // Fixed weekly times keep their next weeks booked (before reminders, so new dates get theirs).
        const weekly = await SchedulingService.extendAllSeries().catch(() => 0);
        const reminders = await SchedulingService.sendAllReminders();
        // First appointments not paid in time are released on the same run.
        const released = await SchedulingService.releaseUnpaid().catch(() => 0);
        // Due-date reminders of Pix charges, for the clinics that turned them on.
        const dueReminders = await PaymentReminderService.run().catch(() => null);
        // Old failed sign-in counters that are no longer locked are removed.
        await AuthGuardService.purge();
        // Audio notes nobody said the patient of for days are discarded with their file.
        const staleNotes = await SessionNoteService.discardStale().catch(() => 0);
        // Satisfaction surveys after appointments, and last month's summary of the comments.
        const surveys = await PatientSurveyService.runAll().catch(() => null);
        // The professionals' records follow the Clínica Total while it is the official agenda (read-only there).
        const professionals = await ProfessionalProfileService.syncAll().catch(() => 0);
        // Phone alerts of the professionals: changes in the agenda and the summary of the day (at the latest on this run).
        const agendaAlerts = await AgendaAlertService.runAll({ force: true }).catch(() => null);
        // The alert center: escalations, the alerts that waited through the quiet hours and the handled ones past their retention.
        const alertCenter = await AlertCenterService.runAll({ purge: true }).catch(() => null);
        return NextResponse.json({ ...reminders, released, dueReminders, staleNotes, weekly, professionals, agendaAlerts: agendaAlerts?.sent ?? null, alertCenter: alertCenter?.sent ?? null, surveys: surveys ? { created: surveys.created, sent: surveys.sent, summaries: surveys.summaries } : null });
    } catch {
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
