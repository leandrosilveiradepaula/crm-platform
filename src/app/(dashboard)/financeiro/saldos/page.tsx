import { MonthlyBalanceContent } from '@/components/financeiro/MonthlyBalanceContent';
import { getMonthlyBillingPreview } from './actions';

export const metadata = { title: 'Saldos mensais' };

export default async function MonthlyBalancesPage() {
    const preview = await getMonthlyBillingPreview().catch(() => null);
    return <MonthlyBalanceContent preview={preview} />;
}
