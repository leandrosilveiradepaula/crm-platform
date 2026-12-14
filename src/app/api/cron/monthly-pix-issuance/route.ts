import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { MonthlyBillingPreviewService } from '@/services/MonthlyBillingPreviewService';

export const dynamic = 'force-dynamic';

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/** Prepares due monthly Pix requests; sending and bank reconciliation stay with the clinic team. */
export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET || '';
    const header = request.headers.get('authorization') || '';
    if (secret.length < 16 || !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    try {
        return NextResponse.json(await MonthlyBillingPreviewService.runAutomaticIssuance());
    } catch {
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
