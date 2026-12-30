import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { PlanReceivableService } from '@/services/PlanReceivableService';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** Spreadsheet of one health plan batch. It carries card numbers, so only who settles may take it, and it is logged. */
export async function GET(request: Request) {
    let context: { organizationId: string; userId: string };
    try {
        context = await requirePermission('billing:confirm');
    } catch {
        return new Response('Acesso não autorizado.', { status: 403, headers: NO_STORE });
    }
    try {
        const batchId = new URL(request.url).searchParams.get('malote') ?? '';
        await requireFinancialAudit(context, 'plan.batch_export', batchId);
        const file = await PlanReceivableService.batchCsv(context.organizationId, batchId);
        if (!file) return new Response('Malote não encontrado.', { status: 404, headers: NO_STORE });
        return new Response(file.csv, {
            status: 200,
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${file.filename}"`,
                'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
            },
        });
    } catch {
        return new Response('Não foi possível gerar a planilha.', { status: 500, headers: NO_STORE });
    }
}
