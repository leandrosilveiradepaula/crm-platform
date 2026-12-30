import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { startCronRun } from '@/lib/cron-run';
import { ProfessionalPayoutService } from '@/services/ProfessionalPayoutService';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/** Closes the previous month on the clinic's closing day and alerts each professional on WhatsApp to issue the invoice. */
export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET || '';
    const header = request.headers.get('authorization') || '';
    if (secret.length < 16 || !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    const run = startCronRun('professional-payouts');
    try {
        const result = await ProfessionalPayoutService.runClosing();
        await run.finish(result);
        return NextResponse.json(result);
    } catch (error) {
        await run.fail(error);
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
