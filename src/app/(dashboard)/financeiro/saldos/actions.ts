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
        revalidatePath('/financeiro/conciliacao');
        revalidatePath('/financeiro/revisao');
        revalidatePath('/agenda');
    }
    return result;
}

export async function issueMonthlyPixCharge(patientId: unknown, appointmentIds: unknown, totalCents: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof patientId !== 'string' || !ID.test(patientId) || !Array.isArray(appointmentIds)
        || appointmentIds.length < 1 || appointmentIds.length > 5000
        || appointmentIds.some((id) => typeof id !== 'string' || !ID.test(id))
        || new Set(appointmentIds).size !== appointmentIds.length
        || !Number.isSafeInteger(totalCents) || (totalCents as number) < 1) {
        return { success: false as const, error: 'Saldo inválido. Atualize o relatório e tente novamente.' };
    }
    const result = await MonthlyBillingPreviewService.issuePixCharge(
        organizationId, userId, patientId, appointmentIds as string[], totalCents as number,
    );
    if (result.success) revalidatePath('/financeiro/saldos');
    return result;
}

export async function confirmMonthlyPixChargeReceived(chargeId: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof chargeId !== 'string' || !ID.test(chargeId)) {
        return { success: false as const, error: 'Pix inválido. Atualize o relatório e tente novamente.' };
    }
    const success = await MonthlyBillingPreviewService.confirmPixChargeReceived(organizationId, userId, chargeId);
    if (!success) return { success: false as const, error: 'Não foi possível confirmar este Pix. Confira se o crédito integral consta no banco e atualize o relatório.' };
    revalidatePath('/financeiro/saldos');
    revalidatePath('/financeiro/conciliacao');
    revalidatePath('/financeiro/revisao');
    revalidatePath('/agenda');
    return { success: true as const };
}
