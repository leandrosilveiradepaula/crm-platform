import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { startCronRun } from '@/lib/cron-run';
import { LeadInactivityService } from '@/services/LeadInactivityService';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/**
 * The "no answer" rule of the lead funnel, called by a scheduler (for
 * example daily) with `Authorization: Bearer <CRON_SECRET>`. Without the
 * secret configured the route stays closed. Answers only counts.
 */
export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET || '';
    const header = request.headers.get('authorization') || '';
    if (secret.length < 16 || !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    const run = startCronRun('lead-inactivity');
    try {
        const result = await LeadInactivityService.runAll();
        await run.finish(result);
        return NextResponse.json(result);
    } catch (error) {
        await run.fail(error);
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
