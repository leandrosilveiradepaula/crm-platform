import { ResultContent } from '@/components/financeiro/ResultContent';
import { isMonth } from '@/lib/finance/expenses';
import { requirePermission } from '@/lib/server-authorization';
import { ClinicExpenseService } from '@/services/ClinicExpenseService';
import { FinanceResultService } from '@/services/FinanceResultService';

export const metadata = { title: 'Resultado' };
type Search = { mes?: string | string[] };

export default async function ResultPage({ searchParams }: { searchParams: Promise<Search> }) {
    const { organizationId } = await requirePermission('billing:view');
    const params = await searchParams;
    const current = await ClinicExpenseService.today(organizationId).then((today) => today.slice(0, 7), () => new Date().toISOString().slice(0, 7));
    const month = isMonth(params.mes) ? params.mes : current;
    const [result, cash] = await Promise.all([
        FinanceResultService.month(organizationId, month).catch(() => null),
        FinanceResultService.cashYear(organizationId, Number(month.slice(0, 4))).catch(() => null),
    ]);
    return <ResultContent month={month} result={result} cash={cash} />;
}
