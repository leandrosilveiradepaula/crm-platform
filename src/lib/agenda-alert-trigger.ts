import { after } from 'next/server';

/**
 * Asks for a check of the agenda alerts after the answer goes out (a booking
 * just made, a screen of the agenda just opened). Checks closer than a few
 * minutes share one reading, so this is cheap to call. Outside a request
 * (tests, scripts) it does nothing.
 */
const lastQueued = new Map<string, number>();
const SPACING_MS = 3 * 60 * 1000;

export function queueAgendaAlertCheck(organizationId: string, options: { soon?: boolean } = {}): void {
    // Screens opened again and again on this server share one check every few minutes (a booking always asks).
    const now = Date.now();
    if (!options.soon && now - (lastQueued.get(organizationId) ?? 0) < SPACING_MS) return;
    lastQueued.set(organizationId, now);
    try {
        after(async () => {
            const { AgendaAlertService } = await import('@/services/AgendaAlertService');
            await AgendaAlertService.check(organizationId, { force: Boolean(options.soon) }).catch(() => undefined);
        });
    } catch {
        // Not inside a request: the next scheduled check sees the change.
    }
}
