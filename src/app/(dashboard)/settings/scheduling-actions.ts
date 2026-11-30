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

/** Sends the reminders that are due now, without waiting for the scheduler. */
export async function runSchedulingReminders(): Promise<Result<{ sent: number; failed: number }>> {
    const { organizationId } = await requireAuditedAdminAction('scheduling.reminders.run');
    try {
        const settings = await SchedulingService.settings(organizationId);
        if (!settings.reminder.enabled) return { success: false, error: 'Ligue e salve o lembrete antes.' };
        const value = await SchedulingService.sendReminders(organizationId, settings);
        revalidatePath('/atendimento');
        return { success: true, value };
    } catch {
        return { success: false, error: 'Não foi possível enviar os lembretes agora.' };
    }
}
