import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ saved: null as null | { conflicts: unknown[]; resolved?: boolean }, created: [] as unknown[] }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: async () => ({ organizationId: 'org-a', userId: '00000000-0000-4000-8000-000000000001' }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    from: () => {
        const query: Record<string, unknown> = {};
        for (const name of ['select', 'eq']) query[name] = () => query;
        query.maybeSingle = async () => ({ data: { role: 'admin', status: 'active' }, error: null });
        return query;
    },
}) }));

import { closeMyAgenda } from '../src/app/(dashboard)/minha-agenda/block-actions';
import { AgendaBlockService } from '../src/services/AgendaBlockService';
import { SchedulingService } from '../src/services/SchedulingService';
import { SessionNoteService } from '../src/services/SessionNoteService';
import { DEFAULT_SCHEDULING_SETTINGS } from '../src/config/scheduling';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const input = { fromDate: day(3), toDate: day(5), allDay: true };
const patient = (n: number) => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, start: new Date(Date.now() + 4 * 86_400_000 + n * 60_000).toISOString(),
    end: new Date(Date.now() + 4 * 86_400_000 + n * 60_000 + 3_000_000).toISOString(), status: 'confirmed', professionalId: 'ana', leadId: `l${n}`, leadName: `Paciente ${n}`,
});

function arrange(read: { appointments: unknown[]; truncated?: boolean }) {
    vi.spyOn(SchedulingService, 'settings').mockResolvedValue({ ...DEFAULT_SCHEDULING_SETTINGS, provider: 'crm', timeZone: 'America/Sao_Paulo', professionals: [{ id: 'ana', name: 'Dra. Ana', serviceIds: [] }], blockReasons: [] } as never);
    vi.spyOn(SessionNoteService, 'settings').mockResolvedValue({ professionalUsers: {} } as never);
    vi.spyOn(SchedulingService, 'agendaBetween').mockResolvedValue({ ...read, free: null, source: 'crm', blocks: [] } as never);
    vi.spyOn(AgendaBlockService, 'create').mockImplementation(async (_org, created) => {
        fixture.created.push(created);
        return { id: 'b1', professionalId: 'ana', professionalName: 'Dra. Ana', start: created.start, end: created.end, allDay: true, reason: null, note: null,
            conflicts: fixture.saved?.conflicts ?? created.conflicts, conflictsResolved: fixture.saved?.resolved ?? false } as never;
    });
}

beforeEach(() => { vi.restoreAllMocks(); fixture.saved = null; fixture.created = []; });

describe('closing time: what the person is told', () => {
    it('counts the patients the saved period really warns about', async () => {
        arrange({ appointments: [patient(1)] });
        fixture.saved = { conflicts: [{}, {}, {}] }; // the period was closed before and already had two other patients
        const result = await closeMyAgenda('ana', input);
        expect(result).toEqual({ success: true, conflicts: 3, incomplete: false });
    });

    it('says the list may be incomplete when the reading of the official agenda was cut', async () => {
        arrange({ appointments: [patient(1)], truncated: true });
        expect(await closeMyAgenda('ana', input)).toEqual({ success: true, conflicts: 1, incomplete: true });
    });

    it('says it too when there are more patients than the warning holds', async () => {
        arrange({ appointments: Array.from({ length: 60 }, (_, i) => patient(i + 1)) });
        expect(await closeMyAgenda('ana', input)).toEqual({ success: true, conflicts: 50, incomplete: true });
    });

    it('flags a full saved warning even when the new reading was short', async () => {
        arrange({ appointments: [patient(1)] });
        fixture.saved = { conflicts: Array.from({ length: 50 }, () => ({})) };
        expect(await closeMyAgenda('ana', input)).toEqual({ success: true, conflicts: 50, incomplete: true });
    });

    it('does not claim reception was warned again for an already resolved period', async () => {
        arrange({ appointments: [patient(1)] });
        fixture.saved = { conflicts: [{}], resolved: true };
        expect(await closeMyAgenda('ana', input)).toEqual({ success: true, conflicts: 0, incomplete: false });
    });

    it('does not warn when the reading was whole', async () => {
        arrange({ appointments: [patient(1), patient(2)] });
        expect(await closeMyAgenda('ana', input)).toEqual({ success: true, conflicts: 2, incomplete: false });
    });
});
