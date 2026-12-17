import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data: unknown; error: { code?: string; message?: string } | null; count?: number | null };
const fixture = vi.hoisted(() => ({
    result: { data: [], error: null } as { data: unknown; error: { code?: string; message?: string } | null; count?: number | null },
    insertResult: { data: null, error: null } as { data: unknown; error: { code?: string; message?: string } | null },
    inserts: [] as unknown[],
    updates: [] as unknown[],
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: () => {
        let inserting = false;
        const query: Record<string, unknown> = {};
        for (const name of ['select', 'eq', 'lt', 'gt', 'in', 'is', 'neq', 'order', 'limit', 'delete']) query[name] = () => query;
        query.update = (patch: unknown) => { fixture.updates.push(patch); return query; };
        query.insert = (rows: unknown) => { inserting = true; fixture.inserts.push(rows); return query; };
        query.single = async () => fixture.insertResult;
        query.maybeSingle = async () => fixture.result;
        query.then = (resolve: (value: Result) => unknown) => resolve(inserting ? fixture.insertResult : fixture.result);
        return query;
    },
}) }));

import { AgendaBlockService, mergeConflicts } from '../src/services/AgendaBlockService';

const row = (id: string) => ({
    id, professional_id: 'ana', professional_name: 'Dra. Ana', starts_at: '2026-12-01T12:00:00.000Z', ends_at: '2026-12-01T14:00:00.000Z',
    all_day: false, reason: null, note: null, conflicts: [], conflicts_resolved_at: null,
});
const range = ['org-a', '2026-12-01T00:00:00.000Z', '2026-12-08T00:00:00.000Z'] as const;
const input = {
    professionalId: 'ana', professionalName: 'Dra. Ana', start: '2026-12-01T12:00:00.000Z', end: '2026-12-01T14:00:00.000Z',
    allDay: false, reason: null, note: null, conflicts: [], userId: 'u1',
};

beforeEach(() => {
    fixture.result = { data: [], error: null };
    fixture.insertResult = { data: null, error: null };
    fixture.inserts = [];
    fixture.updates = [];
});

describe('closed periods before the migration is applied', () => {
    it.each(['42P01', 'PGRST205'])('read as nothing closed when the table is missing (%s)', async (code) => {
        fixture.result = { data: null, error: { code } };
        await expect(AgendaBlockService.between(...range)).resolves.toEqual([]);
        await expect(AgendaBlockService.upcoming('org-a', 'ana', Date.now(), true)).resolves.toEqual([]);
        await expect(AgendaBlockService.pendingConflicts('org-a', Date.now())).resolves.toEqual([]);
    });

    it('any other failure still fails closed, so closed time is never offered by mistake', async () => {
        fixture.result = { data: null, error: { code: '57014', message: 'timeout' } };
        await expect(AgendaBlockService.between(...range)).rejects.toThrow('AGENDA_BLOCKS_UNAVAILABLE');
        await expect(AgendaBlockService.upcoming('org-a', 'ana', Date.now(), true)).rejects.toThrow('AGENDA_BLOCKS_UNAVAILABLE');
        await expect(AgendaBlockService.pendingConflicts('org-a', Date.now())).rejects.toThrow('AGENDA_BLOCKS_UNAVAILABLE');
        fixture.result = { data: null, error: { message: 'no code' } };
        await expect(AgendaBlockService.between(...range)).rejects.toThrow('AGENDA_BLOCKS_UNAVAILABLE');
    });

    it('refuses to answer when there are more periods than can be read, instead of dropping the later ones', async () => {
        fixture.result = { data: Array.from({ length: 2001 }, (_, i) => row(`b${i}`)), error: null };
        await expect(AgendaBlockService.between(...range)).rejects.toThrow('AGENDA_BLOCKS_UNAVAILABLE');
        fixture.result = { data: Array.from({ length: 2000 }, (_, i) => row(`b${i}`)), error: null };
        await expect(AgendaBlockService.between(...range)).resolves.toHaveLength(2000);
    });
});

describe('closing a period: duplicates and quantity', () => {
    it('returns the period already closed instead of saving it twice', async () => {
        fixture.result = { data: [row('existing')], error: null };
        const block = await AgendaBlockService.create('org-a', input);
        expect(block.id).toBe('existing');
        expect(fixture.inserts).toHaveLength(0);
    });

    it('adds the patients found now to the period already closed, and answers what is really saved', async () => {
        const found = { appointmentId: '11111111-1111-1111-1111-111111111111', start: '2026-12-01T13:00:00.000Z', name: 'Maria', leadId: 'l1' };
        fixture.result = { data: [row('existing')], error: null };
        fixture.insertResult = { data: { ...row('existing'), conflicts: [found] }, error: null };
        const block = await AgendaBlockService.create('org-a', { ...input, conflicts: [found] });
        expect(fixture.inserts).toHaveLength(0);
        expect(fixture.updates).toEqual([{ conflicts: [found], conflicts_resolved_at: null, conflicts_resolved_by: null }]);
        expect(block.conflicts).toEqual([found]);
    });

    it('keeps the period as it is when the patients found are already in its warning', async () => {
        const known = { appointmentId: '11111111-1111-1111-1111-111111111111', start: '2026-12-01T13:00:00.000Z', name: 'Maria', leadId: 'l1' };
        fixture.result = { data: [{ ...row('existing'), conflicts: [known], conflicts_resolved_at: '2026-12-02T00:00:00.000Z' }], error: null };
        const block = await AgendaBlockService.create('org-a', { ...input, conflicts: [known] });
        expect(fixture.updates).toHaveLength(0);
        expect(block.conflicts).toEqual([known]);
        expect(block.conflictsResolved).toBe(true);
    });

    it('merges without repeats, soonest first, within the limit', () => {
        const at = (n: number, id: string | null = null) => ({ appointmentId: id, start: `2026-12-01T${String(10 + n).padStart(2, '0')}:00:00.000Z`, name: `P${n}`, leadId: null });
        expect(mergeConflicts([at(3)], [at(1), at(3), at(2)]).map((item) => item.name)).toEqual(['P1', 'P2', 'P3']);
        expect(mergeConflicts([at(1)], [at(1)])).toEqual([at(1)]);
        const many = Array.from({ length: 12 }, (_, i) => at(i % 12, `${i}`.padStart(8, '0') + '-0000-0000-0000-000000000000'));
        expect(mergeConflicts(many.slice(0, 6), many).length).toBeLessThanOrEqual(50);
    });

    it('never drops a saved patient when new appointments overflow the warning', () => {
        const known = Array.from({ length: 49 }, (_, n) => ({
            appointmentId: String(n), start: '2026-12-01T13:00:00.000Z', name: 'Paciente', leadId: null,
        }));
        const earlier = ['a', 'b'].map((appointmentId) => ({ ...known[0], appointmentId, start: '2026-12-01T12:00:00.000Z' }));
        expect(mergeConflicts(known, earlier)).toEqual([earlier[0], ...known]);
    });

    it('refuses a new period when the professional already keeps the most that can be listed and reopened', async () => {
        fixture.result = { data: [], error: null, count: 100 };
        await expect(AgendaBlockService.create('org-a', input)).rejects.toThrow('muitos períodos fechados');
        expect(fixture.inserts).toHaveLength(0);
    });

    it('saves a new period under the limit', async () => {
        fixture.result = { data: [], error: null, count: 99 };
        fixture.insertResult = { data: row('new'), error: null };
        const block = await AgendaBlockService.create('org-a', input);
        expect(block.id).toBe('new');
        expect(fixture.inserts).toHaveLength(1);
    });
});

describe('closed time in the agenda read', () => {
    it('does not hide a failed read of the closed periods as "nothing closed"', async () => {
        const { readFileSync } = await import('node:fs');
        const service = readFileSync('src/services/SchedulingService.ts', 'utf8');
        expect(service).toContain("AgendaBlockService.between(organizationId, from, to, { professionalIds: options.professionalIds })\n");
        expect(service).not.toMatch(/AgendaBlockService\.between\(organizationId, from, to, \{ professionalIds: options\.professionalIds \}\)\.catch/);
    });
});
