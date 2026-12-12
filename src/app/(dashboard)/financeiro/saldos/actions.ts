'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { MonthlyBillingPreviewService } from '@/services/MonthlyBillingPreviewService';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getMonthlyBillingPreview() {
    const { organizationId } = await requirePermission('billing:view');
    return MonthlyBillingPreviewService.preview(organizationId);
}

export async function confirmMonthlyBalanceReceived(patientId: unknown, appointmentIds: unknown, totalCents: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof patientId !== 'string' || !ID.test(patientId) || !Array.isArray(appointmentIds)
        || appointmentIds.length < 1 || appointmentIds.length > 5000
        || appointmentIds.some((id) => typeof id !== 'string' || !ID.test(id))
        || new Set(appointmentIds).size !== appointmentIds.length
        || !Number.isSafeInteger(totalCents) || (totalCents as number) < 1) {
        return { success: false as const, error: 'Saldo inválido. Atualize o relatório e tente novamente.' };
    }
    const result = await MonthlyBillingPreviewService.confirmReceived(organizationId, userId, patientId, appointmentIds as string[], totalCents as number);
    if (result.success) {
        revalidatePath('/financeiro/saldos');
        revalidatePath('/financeiro/revisao');
        revalidatePath('/agenda');
    }
    return result;
}
