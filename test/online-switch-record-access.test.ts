import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server-authorization', () => ({ requirePermission: async () => ({ organizationId: 'org-a', userId: '00000000-0000-4000-8000-000000000001' }) }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: async () => ({ organizationId: 'org-a', userId: '00000000-0000-4000-8000-000000000001' }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));

import { getLeadAttendance } from '../src/app/(dashboard)/leads/actions';
import { SchedulingService } from '../src/services/SchedulingService';
import { SessionNoteService } from '../src/services/SessionNoteService';
import { DEFAULT_SCHEDULING_SETTINGS } from '../src/config/scheduling';
import type { ModalityRow } from '../src/config/online-switch';

const DAY = 86_400_000;
const LEAD = '11111111-1111-4111-8111-111111111111';
let seq = 0;
const row = (daysAgo: number, modality: 'online' | 'in_person', professionalId: string, extra: Partial<ModalityRow> = {}): ModalityRow => ({
    id: `r${++seq}`, lead_id: LEAD, professional_id: professionalId, professional_name: professionalId, starts_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
    status: 'confirmed', attendance: 'attended', cancel_reason: null, rescheduled_from: null, modality, ...extra,
});

function arrange(rows: ModalityRow[], access: { kind: 'all' } | { kind: 'none' } | { kind: 'own'; professionalIds: string[] }) {
    vi.spyOn(SchedulingService, 'settings').mockResolvedValue({ ...DEFAULT_SCHEDULING_SETTINGS, provider: 'crm', timeZone: 'America/Sao_Paulo' } as never);
    vi.spyOn(SchedulingService, 'attendanceRows').mockResolvedValue(rows as never);
    vi.spyOn(SchedulingService, 'modalityRows').mockResolvedValue(rows);
    vi.spyOn(SessionNoteService, 'access').mockResolvedValue(access);
}

beforeEach(() => vi.restoreAllMocks());

describe('the record shows the note of "Mudou para online" only to who may read it', () => {
    // Every session is of Bruno (p-bruno); the reason and the note sit on the first online one.
    const rows = () => [row(30, 'in_person', 'p-bruno'), row(14, 'online', 'p-bruno', { modality_change_reason: 'Viagem', modality_change_note: 'cirurgia no joelho' }), row(7, 'online', 'p-bruno')];

    it('a professional with access to the own patients does not read the note of a patient of another professional', async () => {
        arrange(rows(), { kind: 'own', professionalIds: ['p-ana'] });
        const summary = await getLeadAttendance(LEAD);
        expect(summary?.online).toMatchObject({ reason: 'Viagem', note: null });
    });

    it('the professional of those sessions reads it, and so does who reads everything', async () => {
        arrange(rows(), { kind: 'own', professionalIds: ['p-ana', 'p-bruno'] });
        expect((await getLeadAttendance(LEAD))?.online?.note).toBe('cirurgia no joelho');
        vi.restoreAllMocks();
        arrange(rows(), { kind: 'all' });
        expect((await getLeadAttendance(LEAD))?.online?.note).toBe('cirurgia no joelho');
    });

    it('who reads no clinical notes never sees it', async () => {
        arrange(rows(), { kind: 'none' });
        expect((await getLeadAttendance(LEAD))?.online).toMatchObject({ reason: 'Viagem', note: null });
    });
});
