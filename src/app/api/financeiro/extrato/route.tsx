import { renderToBuffer } from '@react-pdf/renderer';
import { StatementPdf } from '@/components/financeiro/StatementPdf';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { PatientReceivableService, STATEMENT_MONTHS } from '@/services/PatientReceivableService';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** The patient statement as PDF. It names services and professionals, so taking it is logged first. */
export async function GET(request: Request) {
    let context: { organizationId: string; userId: string };
    try {
        context = await requirePermission('billing:view');
    } catch {
        return new Response('Acesso não autorizado.', { status: 403, headers: NO_STORE });
    }
    try {
        const url = new URL(request.url);
        const patientId = url.searchParams.get('paciente') ?? '';
        const months = STATEMENT_MONTHS.find((value) => String(value) === url.searchParams.get('meses')) ?? 3;
        await requireFinancialAudit(context, 'statement.export', patientId);
        const statement = await PatientReceivableService.statement(context.organizationId, patientId, months);
        if (!statement) return new Response('Paciente não encontrado.', { status: 404, headers: NO_STORE });
        const pdf = await renderToBuffer(<StatementPdf statement={statement} />);
        return new Response(new Uint8Array(pdf), {
            status: 200,
            headers: {
                'Content-Type': 'application/pdf',
                'Content-Disposition': `attachment; filename="extrato-${statement.today}.pdf"`,
                'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
            },
        });
    } catch {
        return new Response('Não foi possível gerar o extrato.', { status: 500, headers: NO_STORE });
    }
}
