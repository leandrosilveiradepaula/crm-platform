import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    cleanChannelDescription, cleanChannelName, cleanTeamMessage, mentionParts, mentionsMember, parseTeamChatRoom, teamChatRoomOf, unreadByRoom,
    type TeamChatMessage,
} from '../src/config/team-chat';

const read = (file: string) => readFileSync(file, 'utf8');

describe('Team chat', () => {
    it('cleans messages and refuses empty or long ones', () => {
        expect(cleanTeamMessage('  oi\r\nequipe  ')).toBe('oi\nequipe');
        expect(cleanTeamMessage('   ')).toBeNull();
        expect(cleanTeamMessage('x'.repeat(2001))).toBeNull();
        expect(cleanTeamMessage(42)).toBeNull();
    });

    it('highlights mentions of members, @equipe and @todos only', () => {
        const parts = mentionParts('@Marina pode assumir? cc @equipe e @ninguém', ['Marina Prado', 'João Lima']);
        expect(parts.filter((part) => part.mention).map((part) => part.text)).toEqual(['@Marina', '@equipe']);
        expect(parts.map((part) => part.text).join('')).toBe('@Marina pode assumir? cc @equipe e @ninguém');
        expect(mentionParts('@Mari', ['Marina Prado']).some((part) => part.mention)).toBe(false);
    });

    it('knows when a message calls this person', () => {
        expect(mentionsMember('@marina vê essa', 'Marina Prado')).toBe(true);
        expect(mentionsMember('@todos reunião às 14h', 'Marina Prado')).toBe(true);
        expect(mentionsMember('@marinaldo vê essa', 'Marina Prado')).toBe(false);
        expect(mentionsMember('marina vê essa', 'Marina Prado')).toBe(false);
    });

    it('stays inside the organization and the inbox permission', () => {
        const sql = read('supabase/migrations/20261204000000_platform_team_chat.sql');
        expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
        expect(sql).not.toMatch(/GRANT[^;]*TO (anon|authenticated)/);
        const actions = read('src/app/(dashboard)/atendimento/team-chat-actions.ts');
        expect(actions.match(/requirePermission\('leads:edit'\)/g)).toHaveLength(5);
        const service = read('src/services/TeamChatService.ts');
        for (const match of service.matchAll(/from\('(team_messages|profiles|omnichannel_conversations)'\)[\s\S]*?(?:;|\),)/g)) {
            expect(match[0]).toMatch(/organization_id/);
        }
        // A message can only point to a conversation of the same organization.
        expect(service.slice(service.indexOf('static async post('))).toMatch(/from\('omnichannel_conversations'\)\.select\('id'\)\s*\.eq\('id', conversationId\)\.eq\('organization_id', organizationId\)/);
    });

    const me = '11111111-1111-4111-8111-111111111111';
    const ana = '22222222-2222-4222-8222-222222222222';
    const channel = '33333333-3333-4333-8333-333333333333';
    const message = (over: Partial<TeamChatMessage>): TeamChatMessage => ({
        id: Math.random().toString(36), authorId: ana, authorName: 'Ana', content: 'oi', createdAt: '2026-12-02T10:00:00.000Z', conversation: null, ...over,
    });

    it('parses rooms and refuses anything else', () => {
        expect(parseTeamChatRoom(undefined)).toEqual({ kind: 'general' });
        expect(parseTeamChatRoom('geral')).toEqual({ kind: 'general' });
        expect(parseTeamChatRoom(`c:${channel}`)).toEqual({ kind: 'channel', id: channel });
        expect(parseTeamChatRoom(`d:${ana}`)).toEqual({ kind: 'direct', memberId: ana });
        expect(parseTeamChatRoom('c:recepcao')).toBeNull();
        expect(parseTeamChatRoom(`x:${ana}`)).toBeNull();
        expect(parseTeamChatRoom(42)).toBeNull();
    });

    it('files direct messages under the other person, both ways', () => {
        expect(teamChatRoomOf(message({ recipientId: me }), me)).toBe(`d:${ana}`);
        expect(teamChatRoomOf(message({ authorId: me, recipientId: ana }), me)).toBe(`d:${ana}`);
        expect(teamChatRoomOf(message({ channelId: channel }), me)).toBe(`c:${channel}`);
        expect(teamChatRoomOf(message({}), me)).toBe('geral');
    });

    it('counts unread per room, never my own messages', () => {
        const list = [
            message({}), message({ createdAt: '2026-12-02T11:00:00.000Z' }),
            message({ recipientId: me }), message({ authorId: me }), message({ channelId: channel }),
        ];
        expect(unreadByRoom(list, me, { geral: '2026-12-02T10:30:00.000Z' })).toEqual({ geral: 1, [`d:${ana}`]: 1, [`c:${channel}`]: 1 });
    });

    it('cleans channel names and descriptions', () => {
        expect(cleanChannelName('  #Recepção   da\nmanhã ')).toBe('Recepção da manhã');
        expect(cleanChannelName('a')).toBeNull();
        expect(cleanChannelName('x'.repeat(41))).toBeNull();
        expect(cleanChannelDescription('  ')).toBeNull();
        expect(cleanChannelDescription('y'.repeat(200))).toHaveLength(140);
    });

    it('keeps channels server-only and direct messages between two people', () => {
        const sql = read('supabase/migrations/20261209000000_platform_team_chat_channels.sql');
        expect(sql).toMatch(/team_channels ENABLE ROW LEVEL SECURITY/);
        expect(sql).not.toMatch(/GRANT[^;]*TO (anon|authenticated)/);
        expect(sql).toMatch(/CHECK \(channel_id IS NULL OR recipient_id IS NULL\)/);
        const service = read('src/services/TeamChatService.ts');
        // Direct messages are read only by their author or their recipient.
        expect(service).toContain('.or(`recipient_id.is.null,recipient_id.eq.${userId},author_id.eq.${userId}`)');
        for (const match of service.matchAll(/from\('team_channels'\)[\s\S]*?(?:;|\),)/g)) expect(match[0]).toMatch(/organization_id/);
        // Transfers go only to an active member of the same organization.
        const inbox = read('src/services/InboxService.ts');
        const transfer = inbox.slice(inbox.indexOf('static async transfer('), inbox.indexOf('static async setStatus('));
        expect(transfer).toMatch(/\.eq\('organization_id', organizationId\)\.eq\('status', 'active'\)/);
    });
});
