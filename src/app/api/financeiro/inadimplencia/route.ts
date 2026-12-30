import { delinquencyCsv } from '@/lib/finance/delinquency-csv';
import { delinquencyFilter, filterDelinquency } from '@/lib/finance/receivables';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { PatientReceivableService } from '@/services/PatientReceivableService';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
    let context: { organizationId: string; userId: string };
    try {
        context = await requirePermission('billing:view');
    } catch {
        return new Response('Acesso não autorizado.', { status: 403, headers: NO_STORE });
    }
    try {
        await requireFinancialAudit(context, 'delinquency.export');
        const report = await PatientReceivableService.delinquency(context.organizationId);
        const params = new URL(request.url).searchParams;
        const filter = delinquencyFilter({ faixa: params.get('faixa'), plano: params.get('plano'), busca: params.get('busca') });
        return new Response(delinquencyCsv(filterDelinquency(report.rows, filter)), {
            status: 200,
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="inadimplencia-${report.today}.csv"`,
                'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
            },
        });
    } catch {
        return new Response('Não foi possível gerar o relatório.', { status: 500, headers: NO_STORE });
    }
}
