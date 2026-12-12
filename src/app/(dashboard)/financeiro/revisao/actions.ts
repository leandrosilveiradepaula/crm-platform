'use server';

import { requirePermission } from '@/lib/server-authorization';
import { BillingReviewService, parseBillingReviewCursor, type BillingReviewPage } from '@/services/BillingReviewService';

export async function getBillingReview(before?: string | null, id?: string | null): Promise<BillingReviewPage> {
    const { organizationId } = await requirePermission('billing:view');
    return BillingReviewService.page(organizationId, parseBillingReviewCursor(before, id));
}
