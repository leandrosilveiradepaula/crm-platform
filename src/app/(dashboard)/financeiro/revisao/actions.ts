'use server';

import { requirePermission } from '@/lib/server-authorization';
import { financialAuditBlock } from '@/lib/financial-audit';
import { BillingReviewService, parseBillingReviewCursor, type BillingReviewPage } from '@/services/BillingReviewService';
import { createAdminClient } from '@/lib/supabase/admin';
import { revalidatePath } from 'next/cache';
import { RefundReceiptService } from '@/services/RefundReceiptService';

export async function getBillingReview(before?: string | null, id?: string | null, resolutions = false): Promise<BillingReviewPage> {
    const { organizationId } = await requirePermission('billing:view');
    return BillingReviewService.page(organizationId, parseBillingReviewCursor(before, id), resolutions === true);
}

export async function reviewPatientCredit(creditId: unknown, remainingCents: unknown) {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    if (typeof creditId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(creditId)
        || !Number.isSafeInteger(remainingCents) || (remainingCents as number) < 0 || (remainingCents as number) > 10000000) {
        return { success: false as const, error: 'Informe um saldo válido e atualize a página.' };
    }
    const blocked = await financialAuditBlock(context, 'review.credit', creditId);
    if (blocked) return blocked;
    const { data, error } = await createAdminClient().rpc('review_patient_credit', {
        p_org: organizationId, p_credit: creditId, p_actor: userId, p_remaining: remainingCents,
    });
    if (error || data !== true) return { success: false as const, error: 'Não foi possível confirmar. Confira o saldo e atualize a página.' };
    revalidatePath('/financeiro/revisao');
    revalidatePath('/financeiro/saldos');
    return { success: true as const };
}

/**
 * One installment of a decided refund, with an optional receipt file. `totalCents` is the decided amount the screen
 * showed; the database refuses the call if it changed or if the installments would pass it.
 */
export async function recordAppointmentRefund(form: FormData): Promise<{ success: true; remainingCents: number } | { success: false; error: string }> {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    const appointmentId = form.get('appointmentId');
    const amountCents = Number(form.get('amountCents'));
    const totalCents = Number(form.get('totalCents'));
    const reference = form.get('reference');
    const note = typeof reference === 'string' ? reference.trim() : '';
    const receipt = form.get('receipt');
    const money = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 10000000;
    if (typeof appointmentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(appointmentId)
        || !money(amountCents) || !money(totalCents) || amountCents > totalCents || note.length > 120
        || (receipt !== null && !(receipt instanceof File))) {
        return { success: false, error: 'Confira os dados e atualize a página.' };
    }
    const blocked = await financialAuditBlock(context, 'refund.record', appointmentId);
    if (blocked) return blocked;
    let stored: { path: string; mime: string } | null = null;
    if (receipt instanceof File && receipt.size > 0) {
        const result = await RefundReceiptService.store(organizationId, receipt);
        if (!result.ok) return { success: false, error: result.error };
        stored = result;
    }
    const { data, error } = await createAdminClient().rpc('record_refund_installment', {
        p_org: organizationId, p_appointment: appointmentId, p_actor: userId, p_amount: amountCents, p_total: totalCents,
        p_reference: note || null, p_receipt_path: stored?.path ?? null, p_receipt_mime: stored?.mime ?? null,
    });
    if (error || typeof data !== 'number') {
        if (stored) await RefundReceiptService.remove(stored.path);
        return { success: false, error: 'Não foi possível registrar. O valor pode passar do que falta devolver; atualize a página.' };
    }
    revalidatePath('/financeiro/revisao');
    revalidatePath('/financeiro/recebimentos');
    return { success: true, remainingCents: data };
}

/** Short-lived link to the receipt of one refund installment. */
export async function getRefundReceiptUrl(installmentId: unknown): Promise<string | null> {
    const { organizationId } = await requirePermission('billing:view');
    return typeof installmentId === 'string' ? RefundReceiptService.url(organizationId, installmentId) : null;
}
