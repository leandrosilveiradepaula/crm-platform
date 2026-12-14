import { requirePermission } from '@/lib/server-authorization';
import { PixReconciliationService, pixReconciliationCsv } from '@/services/PixReconciliationService';

export const dynamic = 'force-dynamic';

function queryValue(params: URLSearchParams, key: string): unknown {
    const values = params.getAll(key);
    if (values.length === 0) return undefined;
    return values.length === 1 ? values[0] : values;
}

export async function GET(request: Request) {
    let organizationId: string;
    try {
        ({ organizationId } = await requirePermission('billing:view'));
    } catch {
        return new Response('Acesso não autorizado.', { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
    }

    try {
        const url = new URL(request.url);
        const report = await PixReconciliationService.report(organizationId, {
            from: queryValue(url.searchParams, 'inicio'),
            to: queryValue(url.searchParams, 'fim'),
            status: queryValue(url.searchParams, 'situacao'),
        });
        const fileName = `conciliacao-pix-${report.filters.from}-${report.filters.to}.csv`;
        return new Response(pixReconciliationCsv(report), {
            status: 200,
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${fileName}"`,
                'Cache-Control': 'private, no-store, max-age=0',
                'X-Content-Type-Options': 'nosniff',
            },
        });
    } catch (cause) {
        const error = cause instanceof Error ? cause.message : '';
        const status = error === 'PIX_RECONCILIATION_INVALID_FILTERS' || error === 'PIX_RECONCILIATION_INVALID_RANGE'
            ? 400 : error === 'PIX_RECONCILIATION_TOO_LARGE' ? 422 : 500;
        const message = status === 400 ? 'Filtros inválidos.'
            : status === 422 ? 'Reduza o período: há mais de 5.000 cobranças.'
                : 'Não foi possível gerar a conciliação Pix.';
        return new Response(message, { status, headers: { 'Cache-Control': 'private, no-store' } });
    }
}
