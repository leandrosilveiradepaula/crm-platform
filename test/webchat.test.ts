import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_WEBCHAT_SETTINGS, WEBCHAT_TOKEN, cleanWebChatName, cleanWebChatPhone, cleanWebChatText, sanitizeWebChatSettings, webChatEmbedCode, webChatMessageFrom,
} from '../src/config/webchat';
import { isPublicRoute } from '../src/lib/public-routes';

const read = (file: string) => readFileSync(file, 'utf8');
const KEY = 'abcdef0123456789abcdef01';

describe('Chat do site', () => {
    it('is off until it has a key, and keeps texts short', () => {
        expect(sanitizeWebChatSettings({ enabled: true })).toMatchObject({ enabled: false, key: null });
        expect(sanitizeWebChatSettings({ enabled: true, key: 'NOT-A-KEY' }).enabled).toBe(false);
        const settings = sanitizeWebChatSettings({ enabled: true, key: KEY, title: 'x'.repeat(200), greeting: '  ', askPhone: false });
        expect(settings).toMatchObject({ enabled: true, key: KEY, askPhone: false, greeting: DEFAULT_WEBCHAT_SETTINGS.greeting });
        expect(settings.title).toHaveLength(60);
    });

    it('cleans what visitors send', () => {
        expect(cleanWebChatText('  oi\r\n\n\n\ntudo bem?\u0007 ')).toBe('oi\n\ntudo bem?');
        expect(cleanWebChatText('x'.repeat(1001))).toBeNull();
        expect(cleanWebChatText('   ')).toBeNull();
        expect(cleanWebChatName(' Ana \n Lima ')).toBe('Ana Lima');
        expect(cleanWebChatPhone('(11) 99999-0000')).toBe('11999990000');
        expect(cleanWebChatPhone('123')).toBeNull();
        expect(WEBCHAT_TOKEN.test('a'.repeat(64))).toBe(true);
        expect(WEBCHAT_TOKEN.test('short')).toBe(false);
    });

    it('shows the visitor only their messages and the answers', () => {
        const row = (sender_type: string) => ({ id: '1', sender_type, content: 'oi', created_at: '2026-12-02T10:00:00Z' });
        expect(webChatMessageFrom(row('contact'))?.from).toBe('visitor');
        expect(webChatMessageFrom(row('agent'))?.from).toBe('assistant');
        expect(webChatMessageFrom(row('human'))?.from).toBe('team');
        expect(webChatMessageFrom(row('note'))).toBeNull();
        expect(webChatMessageFrom(row('system'))).toBeNull();
        expect(webChatEmbedCode('https://crm.example', KEY)).toBe(`<script src="https://crm.example/webchat.js" data-chat="${KEY}" async></script>`);
    });

    it('opens only the chat page, its API and the embed script to the public', () => {
        expect(isPublicRoute(`/chat/${KEY}`)).toBe(true);
        expect(isPublicRoute(`/api/webchat/${KEY}`)).toBe(true);
        expect(isPublicRoute('/webchat.js')).toBe(true);
        expect(isPublicRoute('/chat/abc')).toBe(false);
        expect(isPublicRoute(`/api/webchat/${KEY}/x`)).toBe(false);
        expect(isPublicRoute(`/api/webchat/${KEY.toUpperCase()}`)).toBe(false);
    });

    it('keys every query by the organization of the chat and the visitor token', () => {
        const service = read('src/services/WebChatService.ts');
        for (const match of service.matchAll(/from\('(omnichannel_conversations|omnichannel_messages|leads|app_settings)'\)[\s\S]*?(?:;|\),)/g)) {
            if (match[0].includes(".eq('key', WEBCHAT_SETTINGS_KEY).eq('value->>key', key)")) continue; // the lookup by public key
            expect(match[0]).toMatch(/organization_id/);
        }
        // A visitor reads only the conversation of their token, and only contact, assistant and team messages.
        expect(service).toContain(".eq('channel', 'webchat').eq('external_id', webChatVisitorRef(token))");
        expect(service).toContain(".in('sender_type', ['contact', 'agent', 'human'])");
        // The token is stored only as a hash; the chat must be on.
        expect(service).toMatch(/createHash\('sha256'\)\.update\(token/);
        expect(service).toMatch(/if \(!settings\.enabled \|\| settings\.key !== key\) return null;/);
        // Spam guards.
        expect(service).toContain('WEBCHAT_LIMITS.newPerHour');
        expect(service).toContain('WEBCHAT_LIMITS.perMinute');
        const route = read('src/app/api/webchat/[key]/route.ts');
        expect(route).toContain("request.headers.get('x-webchat-token')");
        expect(route).toContain('body.website');
        expect(route).toMatch(/raw\.length > 8_000/);
    });

    it('lets only channel administrators change it, with an audit record', () => {
        const actions = read('src/app/(dashboard)/settings/webchat-actions.ts');
        expect(actions).toContain("requirePermission('integrations:manage')");
        expect(actions).toContain("requireAuditedAdminAction('channels.webchat.manage')");
        expect(read('src/lib/admin-audit.ts')).toContain("'channels.webchat.manage': 'integrations:manage'");
    });
});
