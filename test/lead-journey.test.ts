import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    EMPTY_LEAD_JOURNEY_FILTERS, LEAD_NO_OWNER, describeLeadEvent, leadEventActorLabel, leadFilterOptions, leadOwnerName,
    matchesLeadJourneyFilters, type LeadEvent,
} from '../src/config/lead-journey';
import type { Lead } from '../src/types/lead';

const read = (file: string) => readFileSync(file, 'utf8');
const NOW = Date.parse('2026-11-30T12:00:00Z');
const lead = (patch: Partial<Lead>): Lead => ({
    id: 'l1', organization_id: 'o1', company: 'Ana', contact_name: 'Ana', email: '', phone: '11999990000', status: 'Novo',
    created_at: '2026-11-29T12:00:00Z', updated_at: '2026-11-29T12:00:00Z', ...patch,
});
const event = (patch: Partial<LeadEvent>): LeadEvent => ({
    id: 'e1', kind: 'stage', fromStatus: null, toStatus: null, lostReason: null, ownerName: null, actorType: 'user', actorName: null,
    createdAt: '2026-11-29T12:00:00Z', ...patch,
});

describe('lead journey history', () => {
    const label = (status: string | null) => ({ Novo: 'Novo contato', Qualificado: 'Triagem' } as Record<string, string>)[status || ''] || String(status);

    it('describes each kind of event with the funnel names', () => {
        expect(describeLeadEvent(event({ kind: 'created', toStatus: 'Novo' }), label)).toBe('Lead criado em Novo contato');
        expect(describeLeadEvent(event({ fromStatus: 'Novo', toStatus: 'Qualificado' }), label)).toBe('Novo contato → Triagem');
        expect(describeLeadEvent(event({ toStatus: 'Qualificado' }), label)).toBe('Movido para Triagem');
        expect(describeLeadEvent(event({ kind: 'owner', ownerName: 'Bia' }), label)).toBe('Responsável: Bia');
        expect(describeLeadEvent(event({ kind: 'owner' }), label)).toBe('Responsável removido');
        expect(describeLeadEvent(event({ kind: 'converted' }), label)).toContain('Convertido');
    });

    it('names who did it, including the assistant and integrations', () => {
        expect(leadEventActorLabel({ actorType: 'user', actorName: 'Bia' })).toBe('Bia');
        expect(leadEventActorLabel({ actorType: 'user', actorName: null })).toBe('Equipe');
        expect(leadEventActorLabel({ actorType: 'agent', actorName: null })).toBe('Assistente virtual');
        expect(leadEventActorLabel({ actorType: 'integration', actorName: null })).toBe('Integração');
    });

    it('prefers the member owner and falls back to the legacy text', () => {
        const members = [{ id: 'u1', name: 'Bia' }];
        expect(leadOwnerName(lead({ owner_id: 'u1', owner: 'Antigo' }), members)).toBe('Bia');
        expect(leadOwnerName(lead({ owner: ' Antigo ' }), members)).toBe('Antigo');
        expect(leadOwnerName(lead({}), members)).toBeNull();
    });
});

describe('Kanban journey filters', () => {
    const leads = [
        lead({ id: 'a', source: 'Instagram', unit: 'Zona Sul', owner_id: 'u1', created_at: '2026-11-28T12:00:00Z' }),
        lead({ id: 'b', origin: 'Indicação', unit: 'On-line', created_at: '2026-10-01T12:00:00Z' }),
        lead({ id: 'c', source: 'Instagram', owner_id: 'u2', created_at: '2026-11-20T12:00:00Z' }),
    ];
    const pick = (filters: Partial<typeof EMPTY_LEAD_JOURNEY_FILTERS>) =>
        leads.filter((item) => matchesLeadJourneyFilters(item, { ...EMPTY_LEAD_JOURNEY_FILTERS, ...filters }, NOW)).map((item) => item.id);

    it('filters by origin, unit, owner and arrival period', () => {
        expect(pick({})).toEqual(['a', 'b', 'c']);
        expect(pick({ source: 'Instagram' })).toEqual(['a', 'c']);
        expect(pick({ source: 'Indicação' })).toEqual(['b']);
        expect(pick({ unit: 'Zona Sul' })).toEqual(['a']);
        expect(pick({ owner: 'u2' })).toEqual(['c']);
        expect(pick({ owner: LEAD_NO_OWNER })).toEqual(['b']);
        expect(pick({ period: '7' })).toEqual(['a']);
        expect(pick({ period: '30' })).toEqual(['a', 'c']);
        expect(pick({ source: 'Instagram', period: '7' })).toEqual(['a']);
    });

    it('lists distinct options, sorted', () => {
        expect(leadFilterOptions(leads, (item) => item.source || item.origin)).toEqual(['Indicação', 'Instagram']);
        expect(leadFilterOptions(leads, (item) => item.unit)).toEqual(['On-line', 'Zona Sul']);
    });
});

describe('lead journey boundaries', () => {
    const sql = read('supabase/migrations/20261130000000_platform_lead_events.sql');
    const service = read('src/services/LeadService.ts');
    const actions = read('src/app/(dashboard)/leads/actions.ts');
    const conversion = read('src/app/(dashboard)/leads/conversion-actions.ts');

    it('keeps the history table server-only and additive', () => {
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.lead_events FROM anon;');
        expect(sql).toContain('REVOKE ALL ON TABLE public.lead_events FROM authenticated;');
        expect(sql).toContain('REFERENCES public.leads(id) ON DELETE CASCADE');
        expect(sql).toContain('ADD COLUMN IF NOT EXISTS owner_id uuid');
        expect(sql).not.toMatch(/DROP|DELETE FROM|GRANT [A-Z ]+ TO (anon|authenticated)/);
    });

    it('scopes every history and owner query by organization', () => {
        const statements = service.match(/\.from\('lead_events'\)/g) || [];
        expect(statements.length).toBe(7);
        // People who ended care in the period (Cancelamentos e faltas), of the caller's organization.
        expect(service).toMatch(/from\('lead_events'\)\.select\('lead_id'\)\s*\.eq\('organization_id', organizationId\)\.eq\('kind', 'stage'\)/);
        // The day overview reads stage changes of the caller's organization only.
        expect(service).toMatch(/from\('lead_events'\)\.select\('lead_id,created_at'\)\s*\.eq\('organization_id', organizationId\)/);
        expect(service).toMatch(/from\('lead_events'\)\.insert\(\[\{\s*organization_id: organizationId/);
        expect(service).toMatch(/from\('lead_events'\)[\s\S]*?\.eq\('organization_id', organizationId\)\.eq\('lead_id', leadId\)/);
        expect(service).toMatch(/assertMember[\s\S]*?\.eq\('organization_id', organizationId\)\.eq\('status', 'active'\)/);
    });

    it('records stage and owner changes from the server, not the browser', () => {
        expect(service).toMatch(/kind: 'stage', fromStatus: before\.status, toStatus: rest\.status/);
        expect(service).toMatch(/kind: 'owner', ownerId: rest\.owner_id/);
        expect(service).toMatch(/kind: 'created', toStatus: data\.status/);
        expect(actions).toMatch(/setLeadOwner[\s\S]*?requirePermission\('leads:edit'\)/);
    });

    it('converts only company leads, with permission and an explicit field list', () => {
        expect(conversion).toContain("requirePermission('leads:edit')");
        expect(conversion).toContain("funnel.contactModel === 'person'");
        expect(conversion).not.toContain('requireSessionContext');
        expect(service).toContain('.update({ ...allowed, status: \'Convertido\' })');
        expect(service).not.toContain('...conversionData');
        const fields = service.slice(service.indexOf('CONVERSION_FIELDS = ['), service.indexOf('] as const'));
        expect(fields).not.toMatch(/organization_id|'id'|created_at|owner_id/);
    });
});
