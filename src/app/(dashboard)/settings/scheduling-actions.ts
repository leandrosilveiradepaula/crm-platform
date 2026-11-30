'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { SchedulingService } from '@/services/SchedulingService';
import type { SchedulingSettings } from '../../../config/scheduling';

type Result<T> = { success: true; value: T } | { success: false; error: string };

/** Settings → Agenda: services, professionals, hours and who may book. */
export async function getSchedulingSettings(): Promise<SchedulingSettings> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return SchedulingService.settings(organizationId);
}

export async function saveSchedulingSettings(input: unknown): Promise<Result<SchedulingSettings>> {
    const { organizationId } = await requireAuditedAdminAction('scheduling.save');
    try {
        const value = await SchedulingService.saveSettings(organizationId, input);
        revalidatePath('/settings');
        revalidatePath('/atendimento');
        return { success: true, value };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível salvar a agenda.' };
    }
}
