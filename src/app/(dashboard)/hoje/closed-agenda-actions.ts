'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { SchedulingService } from '@/services/SchedulingService';
import { AgendaBlockService } from '@/services/AgendaBlockService';
import type { AgendaBlockView } from '../../../config/agenda-blocks';

export interface ClosedAgendaWarnings { timeZone: string; blocks: AgendaBlockView[] }

/**
 * Periods a professional closed while patients were already booked in them,
 * for the reception to sort out. Needs `leads:edit`, like "Hoje". The
 * professional's private note never comes here.
 */
export async function getClosedAgendaWarnings(): Promise<ClosedAgendaWarnings> {
    const { organizationId } = await requirePermission('leads:edit');
    const [settings, blocks] = await Promise.all([
        SchedulingService.settings(organizationId),
        AgendaBlockService.pendingConflicts(organizationId, Date.now()),
    ]);
    return { timeZone: settings.timeZone, blocks };
}

/** "Já resolvi": the patients of a closed period were rescheduled or told. */
export async function resolveClosedAgendaWarning(blockId: string): Promise<{ success: true } | { success: false; error: string }> {
    if (typeof blockId !== 'string' || !/^[0-9a-f-]{36}$/i.test(blockId)) return { success: false, error: 'Aviso não encontrado.' };
    const { organizationId, userId } = await requirePermission('leads:edit');
    if (!(await AgendaBlockService.resolveConflicts(organizationId, blockId, userId))) return { success: false, error: 'Aviso não encontrado.' };
    revalidatePath('/hoje');
    revalidatePath('/minha-agenda');
    return { success: true };
}
