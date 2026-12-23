import { requirePermission } from '@/lib/server-authorization';
import { PaymentLedgerService, paymentLedgerCsv } from '@/services/PaymentLedgerService';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
    let organizationId: string;
    try {
        ({ organizationId } = await requirePermission('billing:view'));
    } catch {
        return new Response('Acesso não autorizado.', { status: 403, headers: NO_STORE });
    }
    try {
        const url = new URL(request.url);
        const timeZone = await PaymentLedgerService.timeZone(organizationId);
        const ledger = await PaymentLedgerService.report(organizationId, {
            from: url.searchParams.get('inicio'), to: url.searchParams.get('fim'), patientId: url.searchParams.get('paciente'),
        }, timeZone);
        return new Response(paymentLedgerCsv(ledger), {
            status: 200,
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="recebimentos-${ledger.from}-${ledger.to}.csv"`,
                'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
            },
        });
    } catch (cause) {
        const error = cause instanceof Error ? cause.message : '';
        const status = error === 'PAYMENT_LEDGER_INVALID_RANGE' || error === 'PAYMENT_LEDGER_INVALID_PATIENT' ? 400 : error === 'PAYMENT_LEDGER_TOO_LARGE' ? 422 : 500;
        return new Response(status === 400 ? 'Filtros inválidos.' : status === 422 ? 'Reduza o período: há mais de 5.000 lançamentos.' : 'Não foi possível gerar o relatório.', { status, headers: NO_STORE });
    }
}
