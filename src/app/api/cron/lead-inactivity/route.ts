import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { LeadInactivityService } from '@/services/LeadInactivityService';

export const dynamic = 'force-dynamic';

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
    try {
        return NextResponse.json(await LeadInactivityService.runAll());
    } catch {
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
