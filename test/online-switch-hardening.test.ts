import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = Date.parse('2026-12-10T15:00:00Z');
const DAY = 86_400_000;
const fixture = vi.hoisted(() => ({
    target: { lead_id: 'lead-a' } as { lead_id: string | null } | null,
    rows: [] as Array<Record<string, unknown>>,
    pages: 0,
    patches: [] as Array<Record<string, unknown>>,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: () => {
        let updating = false;
        const query: Record<string, unknown> = {};
        for (const name of ['select', 'eq', 'gte', 'lte', 'not', 'in', 'order']) query[name] = () => query;
        query.update = (patch: Record<string, unknown>) => { updating = true; fixture.patches.push(patch); return query; };
        query.maybeSingle = async () => ({ data: fixture.target, error: null });
        query.range = async () => {
            fixture.pages += 1;
            return { data: fixture.rows, error: null };
        };
        query.then = (resolve: (value: unknown) => unknown) => resolve(updating ? { data: [{ id: 'x' }], error: null } : { data: [], error: null });
        return query;
    },
}) }));

import { SchedulingService } from '../src/services/SchedulingService';
import { DEFAULT_SCHEDULING_SETTINGS } from '../src/config/scheduling';
import { currentOnlineStreak, onlineSwitchAlerts, type ModalityRow } from '../src/config/online-switch';
import { sessionNoteAccessCovers } from '../src/config/session-notes';

let seq = 0;
const row = (daysAgo: number, modality: 'online' | 'in_person', extra: Partial<ModalityRow> = {}): ModalityRow => ({
    id: `r${++seq}`, lead_id: 'lead-a', professional_id: 'p1', professional_name: 'Dra. Fictícia', starts_at: new Date(NOW - daysAgo * DAY).toISOString(),
    status: 'confirmed', attendance: 'attended', cancel_reason: null, rescheduled_from: null, modality, ...extra,
});

beforeEach(() => {
    fixture.target = { lead_id: 'lead-a' };
    fixture.rows = [];
    fixture.pages = 0;
    fixture.patches = [];
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    vi.spyOn(SchedulingService, 'settings').mockResolvedValue({ ...DEFAULT_SCHEDULING_SETTINGS } as never);
});

describe('"Mudou para online": the free-text note may carry health information', () => {
    const streak = () => [row(21, 'in_person'), row(14, 'online'), row(7, 'online')];

    it('keeps the note only when the user may read clinical notes', async () => {
        fixture.rows = streak();
        const first = fixture.rows[1].id as string;
        expect(await SchedulingService.setModalityChangeReason('org-a', first, { reason: 'Viagem', note: 'cirurgia no joelho' }, 'u1', { noteAccess: { kind: 'all' } })).toEqual({ ok: true });
        expect(fixture.patches.at(-1)).toMatchObject({ modality_change_reason: 'Viagem', modality_change_note: 'cirurgia no joelho' });
        expect(await SchedulingService.setModalityChangeReason('org-a', first, { reason: 'Viagem', note: 'cirurgia no joelho' }, 'u2', { noteAccess: { kind: 'none' } })).toEqual({ ok: true });
        expect(fixture.patches.at(-1)).toMatchObject({ modality_change_reason: 'Viagem' });
        expect(fixture.patches.at(-1)).not.toHaveProperty('modality_change_note');
        // The default is the safe one.
        await SchedulingService.setModalityChangeReason('org-a', first, { reason: 'Viagem', note: 'texto' }, 'u2');
        expect(fixture.patches.at(-1)).not.toHaveProperty('modality_change_note');
    });

    it('clearing the reason also clears the note, whoever clears it', async () => {
        await SchedulingService.setModalityChangeReason('org-a', 'any-online-session', { reason: null }, 'u2', { noteAccess: { kind: 'none' } });
        expect(fixture.patches.at(-1)).toMatchObject({ modality_change_reason: null, modality_change_note: null, modality_change_at: null, modality_change_by: null });
    });

    it('is read and written only by who may read clinical notes (Hoje, the record and the action)', () => {
        const today = readFileSync('src/app/(dashboard)/hoje/actions.ts', 'utf8');
        expect(today).toContain('SessionNoteService.access(organizationId, userId)');
        expect(today).toMatch(/\{ noteAccess \}\)/);
        expect(today).toContain('canNote: sessionNoteAccessCovers(noteAccess, item.professionalId)');
        expect(today).not.toMatch(/access\.kind !== 'none'/);
        const leads = readFileSync('src/app/(dashboard)/leads/actions.ts', 'utf8');
        expect(leads).toMatch(/noteVisible \? streak\.note : null/);
        expect(leads).toContain('sessionNoteAccessCovers(access, streak?.noteProfessionalId)');
        expect(leads).not.toMatch(/access\.kind !== 'none'/);
        expect(leads).toContain('SessionNoteService.access(organizationId, userId)');
        const panel = readFileSync('src/components/today/OnlineSwitchPanel.tsx', 'utf8');
        expect(panel).toContain('{canNote && <Input');
        expect(panel).toContain('canNote ? note : null');
    });
});

describe('"Mudou para online": a professional reaches only the notes of the own sessions', () => {
    const own = (...professionalIds: string[]) => ({ kind: 'own' as const, professionalIds });
    const streak = () => [row(21, 'in_person'), row(14, 'online'), row(7, 'online')]; // every session is of professional p1

    it('writes the note on a session of the own professional, not on one of another', async () => {
        fixture.rows = streak();
        const first = fixture.rows[1].id as string;
        await SchedulingService.setModalityChangeReason('org-a', first, { reason: 'Viagem', note: 'cirurgia no joelho' }, 'u1', { noteAccess: own('p2') });
        expect(fixture.patches.at(-1)).toMatchObject({ modality_change_reason: 'Viagem' });
        expect(fixture.patches.at(-1)).not.toHaveProperty('modality_change_note');
        await SchedulingService.setModalityChangeReason('org-a', first, { reason: 'Viagem', note: 'cirurgia no joelho' }, 'u1', { noteAccess: own('p2', 'p1') });
        expect(fixture.patches.at(-1)).toMatchObject({ modality_change_note: 'cirurgia no joelho' });
    });

    it('the covered professionals follow the access kind', () => {
        expect(sessionNoteAccessCovers({ kind: 'all' }, 'p1')).toBe(true);
        expect(sessionNoteAccessCovers({ kind: 'all' }, null)).toBe(true);
        expect(sessionNoteAccessCovers(own('p1'), 'p1')).toBe(true);
        expect(sessionNoteAccessCovers(own('p1'), 'p2')).toBe(false);
        expect(sessionNoteAccessCovers(own('p1'), null)).toBe(false);
        expect(sessionNoteAccessCovers({ kind: 'none' }, 'p1')).toBe(false);
    });

    it('the streak says whose session keeps the reason and the note', () => {
        const rows = [row(21, 'in_person'), row(14, 'online', { professional_id: 'p2' }), row(7, 'online', { professional_id: 'p3', modality_change_reason: 'Viagem' })];
        expect(currentOnlineStreak(rows, NOW)).toMatchObject({ professionalId: 'p2', noteProfessionalId: 'p3' });
        const alerts = onlineSwitchAlerts([row(21, 'in_person'), row(14, 'online', { professional_id: 'p2' }), row(7, 'online')], NOW, 2, 'America/Sao_Paulo', () => ({ name: 'A', kind: 'won' }));
        expect(alerts[0].professionalId).toBe('p2');
    });
});

describe('"Mudou para online": where the reason is kept', () => {
    it('accepts a reason only on the first session of the current online streak', async () => {
        fixture.rows = [row(21, 'in_person'), row(14, 'online'), row(7, 'online')];
        const [, first, second] = fixture.rows as ModalityRow[];
        const refused = await SchedulingService.setModalityChangeReason('org-a', second.id, { reason: 'Viagem' }, 'u1');
        expect(refused).toEqual({ ok: false, message: expect.stringContaining('Atualize a tela') });
        expect(fixture.patches).toHaveLength(0);
        expect(await SchedulingService.setModalityChangeReason('org-a', first.id, { reason: 'Viagem' }, 'u1')).toEqual({ ok: true });
        expect(fixture.patches).toHaveLength(1);
    });

    it('refuses a reason for a session that is not online, of another organization, or without a patient', async () => {
        fixture.target = null;
        expect(await SchedulingService.setModalityChangeReason('org-a', 'x', { reason: 'Viagem' }, 'u1')).toEqual({ ok: false, message: 'Sessão não encontrada.' });
        fixture.target = { lead_id: null };
        expect(await SchedulingService.setModalityChangeReason('org-a', 'x', { reason: 'Viagem' }, 'u1')).toEqual({ ok: false, message: 'Sessão não encontrada.' });
        expect(fixture.patches).toHaveLength(0);
    });

    it('finds the reason wherever it was recorded inside the current streak', () => {
        const rows = [row(21, 'in_person'), row(14, 'online'), row(7, 'online', { modality_change_reason: 'Viagem' })];
        expect(currentOnlineStreak(rows, NOW)?.reason).toBe('Viagem');
    });
});

describe('"Mudou para online": the history read', () => {
    it('fails instead of silently dropping the newest sessions when the read limit is hit', async () => {
        fixture.rows = Array.from({ length: 1000 }, (_, i) => ({ id: `a${i}` }));
        await expect(SchedulingService.modalityRows('org-a', '2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z')).rejects.toThrow();
        expect(fixture.pages).toBe(20);
        fixture.rows = [{ id: 'a' }];
        await expect(SchedulingService.modalityRows('org-a', '2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z')).resolves.toHaveLength(1);
    });
});
