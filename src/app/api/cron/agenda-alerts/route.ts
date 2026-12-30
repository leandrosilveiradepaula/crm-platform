import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { startCronRun } from '@/lib/cron-run';
import { AgendaAlertService } from '@/services/AgendaAlertService';
import { AlertCenterService } from '@/services/AlertCenterService';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/**
 * Alertas da agenda no celular, called often (every few minutes) by a
 * scheduler: the pg_cron job of the clinic's database with the code created
 * in Configurações → Alertas (checks that organization), or anything with
 * `Authorization: Bearer <CRON_SECRET>` (checks every organization).
 * Answers only counts.
 */
export async function GET(request: Request) {
    const header = request.headers.get('authorization') || '';
    const secret = process.env.CRON_SECRET || '';
    try {
        if (secret.length >= 16 && timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
            // Only the run for every clinic is recorded; the per-clinic checks come every few minutes.
            const run = startCronRun('agenda-alerts');
            try {
                const alertCenter = await run.step('alert-center', () => AlertCenterService.runAll(), null);
                const body = { ...(await AgendaAlertService.runAll()), alertCenter: alertCenter?.sent ?? null };
                await run.finish(body);
                return NextResponse.json(body);
            } catch (error) {
                await run.fail(error);
                throw error;
            }
        }
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        const organizationId = token ? await AgendaAlertService.organizationOfToken(token) : null;
        if (!organizationId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
        const result = await AgendaAlertService.check(organizationId);
        // The alert center rides on the same frequent check: escalations and what waited through the quiet hours.
        const alertCenter = await AlertCenterService.run(organizationId).catch(() => null);
        return NextResponse.json({ checked: result.checked, sent: result.sent + result.reminders + result.summaries, alertCenter: alertCenter?.sent ?? null });
    } catch {
        return NextResponse.json({ error: 'failed' }, { status: 500 });
    }
}
