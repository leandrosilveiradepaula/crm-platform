import { DmedContent } from '@/components/financeiro/DmedContent';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { DmedReportService, dmedYear } from '@/services/DmedReportService';

export const metadata = { title: 'DMED' };
type Search = { ano?: string | string[] };

export default async function DmedPage({ searchParams }: { searchParams: Promise<Search> }) {
    const context = await requirePermission('billing:confirm');
    const year = dmedYear((await searchParams).ano);
    // CPFs are only shown once the read is on record.
    const report = await requireFinancialAudit(context, 'dmed.view')
        .then(() => DmedReportService.report(context.organizationId, year))
        .catch(() => null);
    return <DmedContent year={year} report={report} />;
}
