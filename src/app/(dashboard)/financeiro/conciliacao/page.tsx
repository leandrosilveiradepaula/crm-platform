import { PixReconciliationContent } from '@/components/financeiro/PixReconciliationContent';
import { requirePermission } from '@/lib/server-authorization';
import { PixReconciliationService, type PixReconciliationReport } from '@/services/PixReconciliationService';
import { PixBankStatementService, type PixOfxSnapshot } from '@/services/PixBankStatementService';

export const metadata = { title: 'Conciliação Pix' };

type SearchParams = {
    inicio?: string | string[];
    fim?: string | string[];
    situacao?: string | string[];
};

export default async function PixReconciliationPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
    const { organizationId } = await requirePermission('billing:view');
    const params = await searchParams;
    let report: PixReconciliationReport | null = null;
    let error: string | null = null;
    let ofxSnapshot: PixOfxSnapshot | null = null;
    let ofxError: string | null = null;
    try {
        report = await PixReconciliationService.report(organizationId, {
            from: params.inicio,
            to: params.fim,
            status: params.situacao,
        });
    } catch (cause) {
        error = cause instanceof Error && cause.message === 'PIX_RECONCILIATION_TOO_LARGE'
            ? 'Este período contém mais de 5.000 cobranças. Reduza o intervalo para exibir um resultado completo.'
            : cause instanceof Error && (cause.message === 'PIX_RECONCILIATION_INVALID_FILTERS' || cause.message === 'PIX_RECONCILIATION_INVALID_RANGE')
                ? 'O filtro é inválido. Informe datas válidas, com início anterior ao fim e intervalo máximo de 366 dias.'
                : 'Não foi possível carregar a conciliação Pix. Nenhum resultado parcial foi exibido.';
    }
    if (report) {
        try {
            const { organizationId: financeOrganizationId } = await requirePermission('billing:confirm');
            ofxSnapshot = await PixBankStatementService.snapshot(financeOrganizationId, report.filters.from, report.filters.to);
        } catch (cause) {
            if (cause instanceof Error && cause.message === 'PIX_OFX_MIGRATION_REQUIRED') {
                ofxError = 'Para usar OFX, aplique a migration 20270102000000_platform_pix_ofx_reconciliation.sql ao banco.';
            } else if (cause instanceof Error && cause.message === 'PIX_OFX_TOO_MANY_TRANSACTIONS') {
                ofxError = 'Há mais de 2.500 créditos importados nesse intervalo. Reduza o período para conferir os lançamentos.';
            } else if (cause instanceof Error && cause.message === 'PIX_OFX_TOO_MANY_IMPORTS') {
                ofxError = 'Há mais de 100 extratos neste intervalo. Reduza o período para conferir os lançamentos.';
            } else {
                ofxError = 'Não foi possível carregar as contas e os extratos OFX.';
            }
        }
    }
    return <PixReconciliationContent report={report} error={error} ofxSnapshot={ofxSnapshot} ofxError={ofxError} />;
}
