import { ExpensesContent } from '@/components/financeiro/ExpensesContent';
import { requirePermission } from '@/lib/server-authorization';
import { ClinicExpenseService } from '@/services/ClinicExpenseService';

export const metadata = { title: 'Despesas' };
type Search = { mes?: string | string[] };

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Search> }) {
    const { organizationId } = await requirePermission('billing:view');
    const canChange = await requirePermission('billing:confirm').then(() => true, () => false);
    const params = await searchParams;
    const list = await ClinicExpenseService.list(organizationId, params.mes).catch(() => null);
    return <ExpensesContent list={list} canChange={canChange} />;
}
