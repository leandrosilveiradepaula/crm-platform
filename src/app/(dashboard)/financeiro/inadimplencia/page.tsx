import { DelinquencyContent } from '@/components/financeiro/DelinquencyContent';
import { delinquencyFilter } from '@/lib/finance/receivables';
import { requirePermission } from '@/lib/server-authorization';
import { PatientReceivableService } from '@/services/PatientReceivableService';

export const metadata = { title: 'Inadimplência' };
type Search = { faixa?: string | string[]; plano?: string | string[]; busca?: string | string[] };

export default async function DelinquencyPage({ searchParams }: { searchParams: Promise<Search> }) {
    const { organizationId } = await requirePermission('billing:view');
    const filter = delinquencyFilter(await searchParams);
    const report = await PatientReceivableService.delinquency(organizationId).catch(() => null);
    return <DelinquencyContent report={report} filter={filter} />;
}
