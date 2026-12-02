import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { formatWaiting, inboxSlaState, sanitizeInboxSla, waitingSinceFrom } from '../src/config/service-inbox';

const team = { handledBy: 'human' as const, status: 'pending' as const };
const m = (senderType: string, time: string) => ({ senderType, createdAt: `2026-11-30T${time}:00.000Z` });

describe('Response time (SLA)', () => {
    it('starts the clock at the handover after the contact wrote', () => {
        // newest first: handover line, assistant reply, contact message
        expect(waitingSinceFrom([m('system', '10:06'), m('agent', '10:05'), m('contact', '10:00')], team)).toBe('2026-11-30T10:06:00.000Z');
    });

    it('starts at the first unanswered contact message after the team took over', () => {
        expect(waitingSinceFrom([m('contact', '10:20'), m('contact', '10:10'), m('system', '10:00'), m('agent', '09:59'), m('contact', '09:58')], team))
            .toBe('2026-11-30T10:10:00.000Z');
    });

    it('stops when the team answers, and ignores the assistant, closed conversations and silent ones', () => {
        expect(waitingSinceFrom([m('human', '10:30'), m('contact', '10:00')], team)).toBeNull();
        expect(waitingSinceFrom([m('contact', '10:00')], { handledBy: 'agent', status: 'active' })).toBeNull();
        expect(waitingSinceFrom([m('contact', '10:00')], { handledBy: 'human', status: 'closed' })).toBeNull();
        expect(waitingSinceFrom([m('system', '10:00')], team)).toBeNull();
        expect(waitingSinceFrom([m('contact', '10:40'), m('human', '10:30'), m('contact', '10:00')], team)).toBe('2026-11-30T10:40:00.000Z');
    });

    it('says how long and whether it is late', () => {
        const now = Date.parse('2026-11-30T10:20:00.000Z');
        expect(inboxSlaState({ waitingSince: '2026-11-30T10:10:00.000Z' }, now, 15)).toEqual({ minutes: 10, late: false, soon: false });
        expect(inboxSlaState({ waitingSince: '2026-11-30T10:05:00.000Z' }, now, 15)).toEqual({ minutes: 15, late: true, soon: false });
        expect(inboxSlaState({ waitingSince: null }, now, 15)).toBeNull();
        expect([formatWaiting(9), formatWaiting(60), formatWaiting(135), formatWaiting(60 * 26)]).toEqual(['9 min', '1 h', '2 h 15 min', '1 dia']);
    });

    it('keeps the limit among the offered options and saves it as an audited admin action', () => {
        expect(sanitizeInboxSla({ responseMinutes: 30 })).toEqual({ responseMinutes: 30 });
        expect(sanitizeInboxSla({ responseMinutes: 7 })).toEqual({ responseMinutes: 15 });
        expect(readFileSync('src/app/(dashboard)/settings/inbox-actions.ts', 'utf8')).toMatch(/requireAuditedAdminAction\('service_inbox\.save'\)/);
        expect(readFileSync('src/lib/admin-audit.ts', 'utf8')).toMatch(/'service_inbox\.save': 'settings:manage_organization'/);
    });
});
