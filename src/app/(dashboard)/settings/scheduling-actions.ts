'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { SchedulingService } from '@/services/SchedulingService';
import { PaymentService } from '@/services/PaymentService';
import type { PaymentSettings } from '../../../config/payment';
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

/** Settings → Agenda → Pagamento: payment methods, first appointment and cancellation rule. */
export async function getPaymentSettings(): Promise<PaymentSettings> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return PaymentService.settings(organizationId);
}

export async function savePaymentSettings(input: unknown): Promise<Result<PaymentSettings>> {
    const { organizationId } = await requireAuditedAdminAction('payment.save');
    const result = await PaymentService.saveSettings(organizationId, input);
    if (!result.success) return result;
    revalidatePath('/settings');
    revalidatePath('/atendimento');
    revalidatePath('/agenda');
    return result;
}
