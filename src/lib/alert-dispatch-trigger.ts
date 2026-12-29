import { after } from 'next/server';

/**
 * Sends the phone alerts that are due (new alerts, escalated ones, the ones that waited through the quiet hours)
 * after the answer of the current request goes out. Close calls on one server share one dispatch, so this is cheap
 * to call. Outside a request (tests, scripts) it does nothing: the scheduled check sends them.
 */
const lastQueued = new Map<string, number>();
const SPACING_MS = 20_000;

export function queueAlertDispatch(organizationId: string, options: { urgent?: boolean } = {}): void {
    const now = Date.now();
    // An urgent alert never waits for the spacing.
    if (!options.urgent && now - (lastQueued.get(organizationId) ?? 0) < SPACING_MS) return;
    lastQueued.set(organizationId, now);
    try {
        after(async () => {
            const { AlertCenterService } = await import('@/services/AlertCenterService');
            await AlertCenterService.dispatch(organizationId).catch(() => undefined);
        });
    } catch {
        // Not inside a request: the next scheduled check sends them.
    }
}
