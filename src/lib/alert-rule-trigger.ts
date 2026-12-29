import { after } from 'next/server';

/**
 * Looks at the rules about ONE patient right after something happened to them (a miss, a cancellation), so the alert
 * does not wait for the scheduled check. Only the rules decided by what happened are looked at (`EVENT_RULE_KINDS`);
 * the ones that depend on time passing stay with the scheduled check. Runs after the answer of the request went out and
 * never fails the real action. Outside a request (tests, scripts) it does nothing.
 */
const lastQueued = new Map<string, number>();
const SPACING_MS = 15_000;

export function queueAlertRuleCheck(organizationId: string, leadId: string | null | undefined): void {
    if (!leadId) return;
    const key = `${organizationId}:${leadId}`;
    const now = Date.now();
    if (now - (lastQueued.get(key) ?? 0) < SPACING_MS) return;
    lastQueued.set(key, now);
    try {
        after(async () => {
            const { AlertRuleService, EVENT_RULE_KINDS } = await import('@/services/AlertRuleService');
            await AlertRuleService.evaluate(organizationId, { kinds: EVENT_RULE_KINDS, leadIds: [leadId] }).catch(() => undefined);
        });
    } catch {
        // Not inside a request: the scheduled check looks at it.
    }
}

/**
 * The full look at the clinic's rules (the ones that depend on time passing: a patient away, a receipt or a conversation
 * waiting) while somebody has the system open. The bell asks for the alerts every minute or so, and each ask lands here, so
 * a clinic with no external scheduler is still checked during the working day. The service itself looks at most every
 * ten minutes per clinic; the scheduled check keeps covering the hours nobody is on the system.
 */
const lastSweep = new Map<string, number>();
const SWEEP_SPACING_MS = 60_000;

export function queueAlertRuleSweep(organizationId: string): void {
    const now = Date.now();
    if (now - (lastSweep.get(organizationId) ?? 0) < SWEEP_SPACING_MS) return;
    lastSweep.set(organizationId, now);
    try {
        after(async () => {
            const { AlertRuleService } = await import('@/services/AlertRuleService');
            await AlertRuleService.evaluate(organizationId).catch(() => undefined);
        });
    } catch {
        // Not inside a request: the scheduled check looks at it.
    }
}
