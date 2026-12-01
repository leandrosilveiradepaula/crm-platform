import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    LEAD_STATUS_CONTACTED, LEAD_STATUS_LOST, LEAD_STATUS_NEW, LEAD_STATUS_TRIAGE,
    isWaitingTooLongForContact, leadInactivityRule, resolveLeadFunnel, sanitizeLeadFunnelSettings,
} from '../src/config/lead-funnel';
import { isPublicRoute } from '../src/lib/public-routes';

const read = (file: string) => readFileSync(file, 'utf8');
const DAY = 86_400_000;

describe('"no answer" rule of the lead funnel', () => {
    it('is off unless a listed number of days is saved', () => {
        expect(sanitizeLeadFunnelSettings({ preset: 'psychology_clinic' }).inactivityDays).toBeUndefined();
        expect(sanitizeLeadFunnelSettings({ preset: 'psychology_clinic', inactivityDays: 7 }).inactivityDays).toBe(7);
        expect(sanitizeLeadFunnelSettings({ preset: 'psychology_clinic', inactivityDays: '14' }).inactivityDays).toBe(14);
        for (const bad of [0, -1, 1, 4, 365, 'x', null]) {
            expect(sanitizeLeadFunnelSettings({ inactivityDays: bad }).inactivityDays).toBeUndefined();
        }
        expect(leadInactivityRule(resolveLeadFunnel({ preset: 'psychology_clinic' }))).toBeNull();
    });

    it('watches only the arrival stages and sends to the exit with "Sem resposta"', () => {
        const clinic = leadInactivityRule(resolveLeadFunnel({ preset: 'psychology_clinic', inactivityDays: 7 }));
        expect(clinic).toEqual({ days: 7, watched: [LEAD_STATUS_NEW, LEAD_STATUS_CONTACTED, LEAD_STATUS_TRIAGE], exitKey: LEAD_STATUS_LOST, reason: 'Sem resposta' });
        const generic = leadInactivityRule(resolveLeadFunnel({ preset: 'generic', inactivityDays: 3 }));
        expect(generic?.reason).toBe('Sem resposta');
        expect(generic?.watched).not.toContain('Convertido');
    });

    it('counts only when the team or the assistant wrote last', () => {
        const now = Date.parse('2026-12-20T12:00:00Z');
        const old = new Date(now - 8 * DAY).toISOString();
        expect(isWaitingTooLongForContact({ senderType: 'agent', createdAt: old }, 7, now)).toBe(true);
        expect(isWaitingTooLongForContact({ senderType: 'human', createdAt: old }, 7, now)).toBe(true);
        expect(isWaitingTooLongForContact({ senderType: 'contact', createdAt: old }, 7, now)).toBe(false);
        expect(isWaitingTooLongForContact({ senderType: 'human', createdAt: new Date(now - 6 * DAY).toISOString() }, 7, now)).toBe(false);
        expect(isWaitingTooLongForContact(null, 7, now)).toBe(false);
    });

    it('runs inside the organization, only on leads with a conversation, and records the move', () => {
        const service = read('src/services/LeadInactivityService.ts');
        const statements = service.match(/\.from\('(leads|omnichannel_conversations|omnichannel_messages)'\)[^;]*;/g) || [];
        expect(statements.length).toBeGreaterThanOrEqual(4);
        for (const statement of statements) {
            if (statement.includes('.insert(')) expect(statement).toContain('organization_id: organizationId');
            else expect(statement).toContain(".eq('organization_id', organizationId)");
        }
        expect(service).toContain('if (!conversationId) continue;');
        expect(service).toContain(".eq('status', lead.status).select('id')");
        expect(service).toContain("lostReason: rule.reason, actorType: 'system'");
    });

    it('is triggered by the scheduler secret or by an audited admin', () => {
        const route = read('src/app/api/cron/lead-inactivity/route.ts');
        expect(isPublicRoute('/api/cron/lead-inactivity')).toBe(true);
        expect(route).toMatch(/secret\.length < 16/);
        expect(route).toMatch(/timingSafeEqual/);
        expect(read('src/app/(dashboard)/settings/actions.ts')).toMatch(/runLeadInactivityRule[\s\S]*?requireAuditedAdminAction\('lead_inactivity\.run'\)/);
        expect(read('src/lib/admin-audit.ts')).toContain("'lead_inactivity.run': 'settings:configure_pipeline'");
    });
});
