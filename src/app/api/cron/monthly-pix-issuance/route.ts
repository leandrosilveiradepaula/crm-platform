import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { startCronRun } from '@/lib/cron-run';
import { MonthlyBillingPreviewService } from '@/services/MonthlyBillingPreviewService';
import { MonthlyPixWhatsAppService } from '@/services/MonthlyPixWhatsAppService';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/** Prepares due Pix requests, then sends only fresh opted-in notices when the separate WhatsApp setting is enabled. */
export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET || '';
    const header = request.headers.get('authorization') || '';
    if (secret.length < 16 || !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    const run = startCronRun('monthly-pix-issuance');
    try {
        const issuance = await MonthlyBillingPreviewService.runAutomaticIssuance();
        const whatsapp = await MonthlyPixWhatsAppService.runAutomaticNotifications();
        await run.finish({ issuance, whatsapp });
        return NextResponse.json({ issuance, whatsapp });
    } catch (error) {
        await run.fail(error);
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
