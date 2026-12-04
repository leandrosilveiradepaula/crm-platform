import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    BRAND_COLORS, DEFAULT_BRAND_COLOR, WORKSPACE_NAVIGATION, brandInitials, defaultLayoutFor, resolveWorkspace, sanitizeWorkspaceSettings,
} from '../src/config/workspace';
import { dayRange, greetingFor, sourceCounts, stalledStages, summarizeConversations, todaysAppointments, type TodayAppointment } from '../src/config/today';
import { resolveLeadFunnel } from '../src/config/lead-funnel';
import type { InboxConversation } from '../src/config/service-inbox';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

describe('workspace settings', () => {
    it('keeps only known layouts and colors', () => {
        expect(sanitizeWorkspaceSettings({ layout: 'care', color: 'ameixa', extra: 'x' })).toEqual({ layout: 'care', color: 'ameixa' });
        expect(sanitizeWorkspaceSettings({ layout: 'admin', color: 'red; background:url(x)' })).toEqual({});
        expect(sanitizeWorkspaceSettings('care')).toEqual({});
        expect(sanitizeWorkspaceSettings(null)).toEqual({});
    });

    it('infers the service layout from a health-care funnel until the organization chooses', () => {
        expect(defaultLayoutFor('psychology_clinic')).toBe('care');
        expect(defaultLayoutFor('generic')).toBe('sales');
        expect(resolveWorkspace(null, 'psychology_clinic')).toEqual({ layout: 'care', color: DEFAULT_BRAND_COLOR, layoutChosen: false, receptionMenu: true });
        expect(resolveWorkspace({ layout: 'sales' }, 'psychology_clinic')).toMatchObject({ layout: 'sales', layoutChosen: true });
    });

    it('declares every brand color preset for both themes in the design tokens', () => {
        const css = read('src/design-system/tokens.css');
        for (const color of BRAND_COLORS.filter((value) => value !== DEFAULT_BRAND_COLOR)) {
            expect(css).toContain(`:root[data-brand-color="${color}"] {`);
            expect(css).toContain(`:root.dark[data-brand-color="${color}"] {`);
        }
    });

    it('saves through an audited administrator action and never names a client in the shell config', () => {
        expect(read('src/lib/admin-audit.ts')).toContain("'workspace.save': 'settings:manage_organization'");
        expect(read('src/app/(dashboard)/settings/actions.ts')).toContain("requireAuditedAdminAction('workspace.save')");
        expect(read('src/config/workspace.ts').toLowerCase()).not.toContain('winnicott');
        expect(read('src/app/layout.tsx')).toContain('data-brand-color={brandColor}');
    });

    it('sends the service layout home to the day overview', () => {
        expect(read('src/app/(dashboard)/dashboard/page.tsx')).toContain("if (workspace.layout !== 'sales') redirect(WORKSPACE_NAVIGATION[workspace.layout].home);");
        expect(WORKSPACE_NAVIGATION.care.home).toBe('/hoje');
    });

    it('uses the first meaningful letter of the organization name', () => {
        expect(brandInitials('Clínica Exemplo')).toBe('E');
        expect(brandInitials('Acme')).toBe('A');
        expect(brandInitials('  ')).toBe('•');
    });
});

const conversation = (over: Partial<InboxConversation>): InboxConversation => ({
    id: 'c', channel: 'whatsapp', status: 'active', handledBy: 'human', queue: null, assignedTo: null, assignedName: null,
    contactName: 'Pessoa', contactPhone: null, unreadCount: 0, lastMessageAt: null, lastMessage: null, lead: null,
    lastInboundAt: null, isSimulated: false, waitingSince: null, ...over,
});

describe('day overview', () => {
    const now = Date.parse('2026-12-01T14:00:00Z');

    it('lists who waits for the team, longest first, and counts the assistant separately', () => {
        const summary = summarizeConversations([
            conversation({ id: 'a', waitingSince: '2026-12-01T13:50:00Z' }),
            conversation({ id: 'b', waitingSince: '2026-12-01T13:20:00Z' }),
            conversation({ id: 'c', handledBy: 'agent' }),
            conversation({ id: 'd', status: 'closed', waitingSince: '2026-12-01T10:00:00Z' }),
        ], now, 15);
        expect(summary.waiting.map((item) => [item.id, item.minutes, item.late])).toEqual([['b', 40, true], ['a', 10, false]]);
        expect(summary).toMatchObject({ waitingCount: 2, lateCount: 1, withAssistant: 1, open: 3 });
    });

    it('computes the local calendar day in the agenda time zone', () => {
        expect(dayRange(Date.parse('2026-12-01T02:30:00Z'), 'America/Sao_Paulo')).toEqual({ from: '2026-11-30T03:00:00.000Z', to: '2026-12-01T03:00:00.000Z' });
    });

    it('keeps confirmed appointments in start order', () => {
        const base = { end: '', serviceName: 's', professionalName: 'p', isSimulated: true, bookedBy: 'user', reminder: null, contactConfirmed: false, leadId: null, leadName: null } as const;
        const list = todaysAppointments([
            { ...base, id: '2', start: '2026-12-01T17:00:00Z', status: 'confirmed' },
            { ...base, id: '1', start: '2026-12-01T12:00:00Z', status: 'confirmed' },
            { ...base, id: '3', start: '2026-12-01T13:00:00Z', status: 'cancelled' },
        ] as TodayAppointment[]);
        expect(list.map((item) => item.id)).toEqual(['1', '2']);
    });

    it('counts stalled people per open stage from the latest stage change', () => {
        const funnel = resolveLeadFunnel({ preset: 'psychology_clinic' });
        const stages = stalledStages(funnel, [
            { id: 'l1', status: 'Triagem', source: 'Instagram', created_at: '2026-11-01T00:00:00Z' },
            { id: 'l2', status: 'Triagem', source: 'Instagram', created_at: '2026-11-01T00:00:00Z' },
            { id: 'l3', status: 'Novo', source: null, created_at: '2026-11-30T20:00:00Z' },
            { id: 'l4', status: 'Convertido', source: 'Indicação', created_at: '2026-10-01T00:00:00Z' },
        ], [{ lead_id: 'l2', created_at: '2026-11-30T12:00:00Z' }], now);
        expect(stages.find((stage) => stage.key === 'Triagem')).toMatchObject({ total: 2, stalled: 1 });
        expect(stages.find((stage) => stage.key === 'Novo')).toMatchObject({ total: 1, stalled: 0 });
        expect(stages.some((stage) => stage.key === 'Convertido')).toBe(false);
    });

    it('groups recent arrivals by origin', () => {
        expect(sourceCounts([
            { id: '1', status: 'Novo', source: 'Instagram', created_at: '2026-11-30T00:00:00Z' },
            { id: '2', status: 'Novo', source: ' Instagram ', created_at: '2026-11-29T00:00:00Z' },
            { id: '3', status: 'Novo', source: '', created_at: '2026-11-29T00:00:00Z' },
            { id: '4', status: 'Novo', source: 'Site', created_at: '2026-10-01T00:00:00Z' },
        ], '2026-11-24T14:00:00Z')).toEqual([{ source: 'Instagram', count: 2 }, { source: 'Sem origem', count: 1 }]);
    });

    it('greets by the local hour', () => {
        expect([greetingFor(8), greetingFor(13), greetingFor(21), greetingFor(3)]).toEqual(['Bom dia', 'Boa tarde', 'Boa noite', 'Boa noite']);
    });

    it('requires leads:edit and scopes appointments by organization', () => {
        expect(read('src/app/(dashboard)/hoje/actions.ts')).toContain("requirePermission('leads:edit')");
        expect(read('src/services/SchedulingService.ts')).toMatch(/static async between[\s\S]*?\.eq\('organization_id', organizationId\)\.gte\('starts_at', from\)/);
    });
});
