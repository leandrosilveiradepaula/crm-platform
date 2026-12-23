'use server';

import { requirePermission } from '@/lib/server-authorization';
import { BillingReviewService, parseBillingReviewCursor, type BillingReviewPage } from '@/services/BillingReviewService';
import { createAdminClient } from '@/lib/supabase/admin';
import { revalidatePath } from 'next/cache';

export async function getBillingReview(before?: string | null, id?: string | null, resolutions = false): Promise<BillingReviewPage> {
    const { organizationId } = await requirePermission('billing:view');
    return BillingReviewService.page(organizationId, parseBillingReviewCursor(before, id), resolutions === true);
}

export async function reviewPatientCredit(creditId: unknown, remainingCents: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof creditId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(creditId)
        || !Number.isSafeInteger(remainingCents) || (remainingCents as number) < 0 || (remainingCents as number) > 10000000) {
        return { success: false as const, error: 'Informe um saldo válido e atualize a página.' };
    }
    const { data, error } = await createAdminClient().rpc('review_patient_credit', {
        p_org: organizationId, p_credit: creditId, p_actor: userId, p_remaining: remainingCents,
    });
    if (error || data !== true) return { success: false as const, error: 'Não foi possível confirmar. Confira o saldo e atualize a página.' };
    revalidatePath('/financeiro/revisao');
    revalidatePath('/financeiro/saldos');
    return { success: true as const };
}
