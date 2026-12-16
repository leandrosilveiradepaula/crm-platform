import { MonthlyBalanceContent } from '@/components/financeiro/MonthlyBalanceContent';
import { requirePermission } from '@/lib/server-authorization';
import { getMonthlyBillingPreview } from './actions';
import { MonthlyPixLifecycleService } from '@/services/MonthlyPixLifecycleService';
import { MonthlyPixReminderReview } from '@/components/financeiro/MonthlyPixReminderReview';

export const metadata = { title: 'Saldos mensais' };

export default async function MonthlyBalancesPage() {
    const [preview, canManageWhatsApp, reminderReviews] = await Promise.all([
        getMonthlyBillingPreview().catch(() => null),
        requirePermission('billing:confirm').then(() => true).catch(() => false),
        requirePermission('billing:confirm').then(({ organizationId }) => MonthlyPixLifecycleService.listReminderReviews(organizationId)).catch(() => []),
    ]);
    return <><MonthlyPixReminderReview items={reminderReviews} /><MonthlyBalanceContent preview={preview} canManageWhatsApp={canManageWhatsApp} /></>;
}
