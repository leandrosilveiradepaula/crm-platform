import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cleanTeamMessage, mentionParts, mentionsMember } from '../src/config/team-chat';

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
        expect(actions.match(/requirePermission\('leads:edit'\)/g)).toHaveLength(2);
        const service = read('src/services/TeamChatService.ts');
        for (const match of service.matchAll(/from\('(team_messages|profiles|omnichannel_conversations)'\)[\s\S]*?(?:;|\),)/g)) {
            expect(match[0]).toMatch(/organization_id/);
        }
        // A message can only point to a conversation of the same organization.
        expect(service.slice(service.indexOf('static async post('))).toMatch(/from\('omnichannel_conversations'\)\.select\('id'\)\s*\.eq\('id', conversationId\)\.eq\('organization_id', organizationId\)/);
    });
});
