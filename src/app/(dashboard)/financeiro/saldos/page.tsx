import { MonthlyBalanceContent } from '@/components/financeiro/MonthlyBalanceContent';
import { requirePermission } from '@/lib/server-authorization';
import { getMonthlyBillingPreview } from './actions';

export const metadata = { title: 'Saldos mensais' };

export default async function MonthlyBalancesPage() {
    const [preview, canManageWhatsApp] = await Promise.all([
        getMonthlyBillingPreview().catch(() => null),
        requirePermission('billing:confirm').then(() => true).catch(() => false),
    ]);
    return <MonthlyBalanceContent preview={preview} canManageWhatsApp={canManageWhatsApp} />;
}
