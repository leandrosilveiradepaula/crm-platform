import { dmedCsv } from '@/lib/finance/dmed';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { DmedReportService, dmedYear } from '@/services/DmedReportService';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
    let context: { organizationId: string; userId: string };
    try {
        context = await requirePermission('billing:confirm');
    } catch {
        return new Response('Acesso não autorizado.', { status: 403, headers: NO_STORE });
    }
    try {
        const year = dmedYear(new URL(request.url).searchParams.get('ano'));
        await requireFinancialAudit(context, 'dmed.export');
        const report = await DmedReportService.report(context.organizationId, year);
        return new Response(dmedCsv(report), {
            status: 200,
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="dmed-apoio-${year}.csv"`,
                'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
            },
        });
    } catch {
        return new Response('Não foi possível gerar o relatório.', { status: 500, headers: NO_STORE });
    }
}
