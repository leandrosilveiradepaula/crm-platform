'use server';

import { revalidatePath } from 'next/cache';
import { requireSessionContext } from '@/lib/auth-server';
import { createAdminClient } from '@/lib/supabase/admin';
import { roleAllowsPermission } from '@/lib/permission-matrix';
import { SchedulingService } from '@/services/SchedulingService';
import { SessionNoteService } from '@/services/SessionNoteService';
import { AgendaBlockService } from '@/services/AgendaBlockService';
import { myAgendaProfessionals } from '../../../config/my-agenda';
import { AGENDA_BLOCK_LIMITS, conflictsOf, parseBlockInput, type AgendaBlockView } from '../../../config/agenda-blocks';

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Who is asking and which professionals they may close time for: their own
 * (the Terapeuta profile included) or, for people who manage the agenda,
 * anyone of the team. Same rule as opening "Minha agenda".
 */
async function access() {
    const { organizationId, userId } = await requireSessionContext({ allowOwnAgendaOnly: true });
    const supabase = createAdminClient();
    const [{ data: profile }, scheduling, notes] = await Promise.all([
        supabase.from('profiles').select('role,status').eq('id', userId).eq('organization_id', organizationId).maybeSingle(),
        SchedulingService.settings(organizationId),
        SessionNoteService.settings(organizationId),
    ]);
    const row = profile as { role: string | null; status: string | null } | null;
    if (!row || row.status !== 'active') throw new Error('Forbidden: inactive profile');
    const canManageAgenda = roleAllowsPermission(row.role, 'leads:edit');
    const allowed = myAgendaProfessionals({ userId, canManageAgenda, links: notes.professionalUsers, professionals: scheduling.professionals });
    return { organizationId, userId, scheduling, allowed };
}

export interface MyAgendaBlocks {
    professionalId: string;
    /** The private note is only shown to the professional themself. */
    isOwn: boolean;
    reasons: string[];
    timeZone: string;
    /** Periods still to come or running, soonest first; null when they did not load. */
    blocks: AgendaBlockView[] | null;
}

/** The closed periods of one professional the user may open. */
export async function getMyAgendaBlocks(professionalId: string): Promise<MyAgendaBlocks | null> {
    const { organizationId, scheduling, allowed } = await access();
    if (typeof professionalId !== 'string' || !allowed.visible.some((item) => item.id === professionalId)) return null;
    const isOwn = allowed.own.includes(professionalId);
    const blocks = await AgendaBlockService.upcoming(organizationId, professionalId, Date.now(), isOwn).catch(() => null);
    return { professionalId, isOwn, reasons: scheduling.blockReasons, timeZone: scheduling.timeZone, blocks };
}

/**
 * Closes a period: the time stops being offered by the team and by the
 * assistant, in the CRM agenda and over the free slots read from the Clínica
 * Total (nothing is written there). Patients already booked inside it are not
 * cancelled: they go to a warning for the reception, on "Hoje".
 */
export async function closeMyAgenda(professionalId: string, input: unknown):
    Promise<{ success: true; conflicts: number; incomplete: boolean } | { success: false; error: string }> {
    const { organizationId, userId, scheduling, allowed } = await access();
    const professional = typeof professionalId === 'string' ? allowed.visible.find((item) => item.id === professionalId) : null;
    if (!professional) return { success: false, error: 'Profissional não encontrado.' };
    const now = Date.now();
    const parsed = parseBlockInput(input, { timeZone: scheduling.timeZone, reasons: scheduling.blockReasons, now });
    if (!parsed.ok) return { success: false, error: parsed.message };
    // Only the professional writes a private note.
    const note = allowed.own.includes(professional.id) ? parsed.note : null;
    const from = new Date(Math.max(Date.parse(parsed.start), now)).toISOString();
    const read = scheduling.provider === 'none'
        ? { appointments: [] }
        : await SchedulingService.agendaBetween(organizationId, scheduling, from, parsed.end, { professionalIds: [professional.id], now }).catch(() => null);
    if (!read) return { success: false, error: 'A agenda não respondeu agora. Tente de novo em instantes.' };
    const conflicts = conflictsOf(read.appointments.map((item) => ({ ...item, professionalId: item.professionalId ?? professional.id })), {
        professionalId: professional.id, start: from, end: parsed.end,
    });
    // A long period can have more patients than the reading or the warning holds: the person is told, not left to believe the list is whole.
    const incomplete = ('truncated' in read && read.truncated === true) || conflicts.length >= AGENDA_BLOCK_LIMITS.conflicts;
    let saved: AgendaBlockView;
    try {
        saved = await AgendaBlockService.create(organizationId, {
            professionalId: professional.id, professionalName: professional.name, start: parsed.start, end: parsed.end,
            allDay: parsed.allDay, reason: parsed.reason, note, conflicts, userId,
        });
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível fechar o horário.' };
    }
    revalidatePath('/minha-agenda');
    revalidatePath('/agenda');
    revalidatePath('/hoje');
    // A resolved warning stays out of Hoje until a new conflict reopens it.
    return {
        success: true,
        conflicts: saved.conflictsResolved ? 0 : saved.conflicts.length,
        incomplete: incomplete || saved.conflicts.length >= AGENDA_BLOCK_LIMITS.conflicts,
    };
}

/** Opens a closed period again (of a professional the user may open). */
export async function reopenMyAgenda(blockId: string): Promise<{ success: true } | { success: false; error: string }> {
    if (typeof blockId !== 'string' || !UUID.test(blockId)) return { success: false, error: 'Horário não encontrado.' };
    const { organizationId, allowed } = await access();
    const professional = await AgendaBlockService.professionalOf(organizationId, blockId);
    if (!professional || !allowed.visible.some((item) => item.id === professional)) return { success: false, error: 'Horário não encontrado.' };
    if (!(await AgendaBlockService.remove(organizationId, blockId))) return { success: false, error: 'Não foi possível abrir o horário de novo.' };
    revalidatePath('/minha-agenda');
    revalidatePath('/agenda');
    revalidatePath('/hoje');
    return { success: true };
}
