import { FinancialDashboardContent } from '@/components/financeiro/FinancialDashboardContent';
import { parseMonth } from '@/config/finance-dashboard';
import { requirePermission } from '@/lib/server-authorization';
import { FinancialDashboardService } from '@/services/FinancialDashboardService';
import { PaymentLedgerService } from '@/services/PaymentLedgerService';

export const metadata = { title: 'Painel financeiro' };
type Search = { mes?: string | string[] };

export default async function FinancialDashboardPage({ searchParams }: { searchParams: Promise<Search> }) {
    const { organizationId } = await requirePermission('billing:view');
    const params = await searchParams;
    const timeZone = await PaymentLedgerService.timeZone(organizationId).catch(() => 'America/Sao_Paulo');
    const current = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
    const month = parseMonth(typeof params.mes === 'string' ? params.mes : null) ?? current;
    const dashboard = await FinancialDashboardService.report(organizationId, month);
    return <FinancialDashboardContent dashboard={dashboard} />;
}
