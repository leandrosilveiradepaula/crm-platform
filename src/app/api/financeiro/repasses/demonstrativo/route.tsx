import { renderToBuffer } from '@react-pdf/renderer';
import { PayoutStatementPdf } from '@/components/financeiro/PayoutStatementPdf';
import { payoutStatementCsv } from '@/lib/finance/payout-statement';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { ProfessionalPayoutService } from '@/services/ProfessionalPayoutService';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** The statement of one payout (PDF or CSV): the sessions behind the total. It names no patient; taking it is logged first. */
export async function GET(request: Request) {
    let context: { organizationId: string; userId: string };
    try {
        context = await requirePermission('billing:view');
    } catch {
        return new Response('Acesso não autorizado.', { status: 403, headers: NO_STORE });
    }
    try {
        const params = new URL(request.url).searchParams;
        const id = params.get('repasse') ?? '';
        const csv = params.get('formato') === 'csv';
        await requireFinancialAudit(context, 'payout.statement_export', id);
        const statement = await ProfessionalPayoutService.statement(context.organizationId, id);
        if (!statement) return new Response('Repasse não encontrado.', { status: 404, headers: NO_STORE });
        const name = `demonstrativo-repasse-${statement.payout.periodStart.slice(0, 7)}`;
        const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' };
        if (csv) {
            return new Response(payoutStatementCsv(statement), {
                status: 200, headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` },
            });
        }
        const pdf = await renderToBuffer(<PayoutStatementPdf statement={statement} />);
        return new Response(new Uint8Array(pdf), {
            status: 200, headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}.pdf"` },
        });
    } catch {
        return new Response('Não foi possível gerar o demonstrativo.', { status: 500, headers: NO_STORE });
    }
}
