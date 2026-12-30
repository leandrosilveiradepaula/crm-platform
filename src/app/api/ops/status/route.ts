import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { OperationsService } from '@/services/OperationsService';

export const dynamic = 'force-dynamic';

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/**
 * The operator's view of the scheduled jobs, with `Authorization: Bearer <CRON_SECRET>`.
 * Closed without the secret configured. Answers counts and short errors, never contact data.
 */
export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET || '';
    const header = request.headers.get('authorization') || '';
    if (secret.length < 16 || !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    try {
        return NextResponse.json(await OperationsService.status(), { headers: { 'Cache-Control': 'no-store' } });
    } catch {
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
