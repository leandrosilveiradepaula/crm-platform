import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    LEAD_TAG_LIMITS, addLeadTag, cleanLeadTag, leadTagOptions, matchesLeadQualifiers, removeLeadTag, sanitizeLeadTags, sanitizeLeadTemperature,
} from '../src/config/lead-tags';

describe('lead temperature and tags', () => {
    it('accepts only the three temperatures', () => {
        expect(sanitizeLeadTemperature('hot')).toBe('hot');
        expect(sanitizeLeadTemperature('HOT')).toBeNull();
        expect(sanitizeLeadTemperature(undefined)).toBeNull();
    });

    it('cleans tags: spaces, length, repeats ignoring case and the count limit', () => {
        expect(cleanLeadTag('  Convênio\n Unimed ')).toBe('Convênio Unimed');
        expect(cleanLeadTag('x'.repeat(40))).toHaveLength(LEAD_TAG_LIMITS.length);
        expect(sanitizeLeadTags(['Online', 'online', '', 3, 'Casal'])).toEqual(['Online', 'Casal']);
        expect(sanitizeLeadTags(Array.from({ length: 12 }, (_, i) => `t${i}`))).toHaveLength(LEAD_TAG_LIMITS.count);
        expect(sanitizeLeadTags('Online')).toEqual([]);
    });

    it('adds and removes without duplicates', () => {
        expect(addLeadTag(['Online'], 'ONLINE')).toEqual(['Online']);
        expect(addLeadTag(null, 'Retorno')).toEqual(['Retorno']);
        expect(removeLeadTag(['Online', 'Casal'], 'online')).toEqual(['Casal']);
    });

    it('offers tags in use first, then suggestions', () => {
        const options = leadTagOptions([{ tags: ['Casal'] }, { tags: ['Casal', 'Online'] }], ['Online', 'Particular']);
        expect(options).toEqual(['Casal', 'Online', 'Particular']);
    });

    it('filters by temperature, by no temperature and by tag', () => {
        const hot = { temperature: 'hot', tags: ['Online'] };
        const none = { temperature: null, tags: [] };
        expect(matchesLeadQualifiers(hot, { temperature: 'hot', tag: 'all' })).toBe(true);
        expect(matchesLeadQualifiers(none, { temperature: 'hot', tag: 'all' })).toBe(false);
        expect(matchesLeadQualifiers(none, { temperature: 'none', tag: 'all' })).toBe(true);
        expect(matchesLeadQualifiers(hot, { temperature: 'all', tag: 'online' })).toBe(true);
        expect(matchesLeadQualifiers(none, { temperature: 'all', tag: 'Online' })).toBe(false);
    });

    it('stores them with database limits that match the config', () => {
        const sql = readFileSync('supabase/migrations/20261208000000_platform_lead_temperature_tags.sql', 'utf8');
        expect(sql).toContain("ARRAY['hot'::text, 'warm'::text, 'cold'::text]");
        expect(sql).toContain(`cardinality(tags) <= ${LEAD_TAG_LIMITS.count}`);
    });

    it('wires the journey list with bulk changes and the ficha editors', () => {
        const page = readFileSync('src/app/(dashboard)/leads/client-page.tsx', 'utf8');
        expect(page).toContain('<JourneyList');
        expect(page).toContain('onQualifiersChanged');
        const actions = readFileSync('src/app/(dashboard)/leads/actions.ts', 'utf8');
        expect(actions).toMatch(/export async function bulkUpdateLeads[\s\S]*requirePermission\('leads:edit'\)/);
        expect(actions).toContain("kind === 'lost'");
    });
});

describe('clinic demo data scripts', () => {
    const seed = readFileSync('supabase/demo/clinic-demo-seed.sql', 'utf8');
    const remove = readFileSync('supabase/demo/clinic-demo-remove.sql', 'utf8');
    it('marks everything it creates and removes only marked rows', () => {
        for (const marker of ["external_ref LIKE 'demo:%'", "external_id LIKE 'sim:demo-%'", "external_id LIKE 'demo-%'", "related_to @> '{\"demo\": true}'::jsonb"]) {
            expect(seed).toContain(marker);
            expect(remove).toContain(marker);
        }
        expect(seed).toContain("'simulated'");
        expect(seed).not.toMatch(/@(?!exemplo\.com)[a-z0-9-]+\.[a-z]/i);
    });
});
