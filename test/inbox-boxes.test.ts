import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INBOX_VIEWS, INBOX_VIEW_GROUPS, INBOX_LIST_TABS, inboxSlaState, matchesInboxListTab } from '../src/config/service-inbox';

const at = (minutesAgo: number, now: number) => new Date(now - minutesAgo * 60_000).toISOString();

describe('Conversas: side column, list tabs and response time', () => {
    it('groups every box exactly once in the side column', () => {
        const grouped = INBOX_VIEW_GROUPS.flatMap((group) => group.views);
        expect([...grouped].sort()).toEqual([...INBOX_VIEWS].sort());
    });

    it('filters the list by unread and waiting', () => {
        expect(INBOX_LIST_TABS).toEqual(['all', 'unread', 'waiting']);
        const read = { unreadCount: 0, waitingSince: null };
        const unread = { unreadCount: 2, waitingSince: null };
        const waiting = { unreadCount: 0, waitingSince: '2026-12-02T10:00:00Z' };
        expect(matchesInboxListTab(read, 'all')).toBe(true);
        expect(matchesInboxListTab(read, 'unread')).toBe(false);
        expect(matchesInboxListTab(unread, 'unread')).toBe(true);
        expect(matchesInboxListTab(read, 'waiting')).toBe(false);
        expect(matchesInboxListTab(waiting, 'waiting')).toBe(true);
    });

    it('warns before the response time runs out, then marks late', () => {
        const now = Date.parse('2026-12-02T12:00:00Z');
        expect(inboxSlaState({ waitingSince: at(5, now) }, now, 15)).toEqual({ minutes: 5, late: false, soon: false });
        expect(inboxSlaState({ waitingSince: at(11, now) }, now, 15)).toEqual({ minutes: 11, late: false, soon: true });
        expect(inboxSlaState({ waitingSince: at(15, now) }, now, 15)).toEqual({ minutes: 15, late: true, soon: false });
        expect(inboxSlaState({ waitingSince: null }, now, 15)).toBeNull();
    });

    it('shows the boxes column, the assign bar and the channel on each row', () => {
        const inbox = readFileSync(resolve(process.cwd(), 'src/components/inbox/ServiceInbox.tsx'), 'utf8');
        expect(inbox).toContain('data-qa-region="inbox-boxes"');
        expect(inbox).toContain('aria-label="Caixas de conversa"');
        expect(inbox).toContain('data-qa-region="inbox-assign-bar"');
        expect(inbox).toContain('Atribuir a mim');
        expect(inbox).toContain('role="tablist"');
        expect(inbox).toContain('CHANNEL_ICONS[conversation.channel]');
        expect(inbox).toContain('Prazo acabando');
    });
});
