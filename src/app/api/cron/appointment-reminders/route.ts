import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { SchedulingService } from '@/services/SchedulingService';
import { SessionNoteService } from '@/services/SessionNoteService';

export const dynamic = 'force-dynamic';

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
        // Audio notes nobody said the patient of for days are discarded with their file.
        const staleNotes = await SessionNoteService.discardStale().catch(() => 0);
        return NextResponse.json({ ...reminders, released, staleNotes, weekly });
    } catch {
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
