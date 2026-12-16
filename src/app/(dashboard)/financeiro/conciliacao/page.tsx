import { PixReconciliationContent } from '@/components/financeiro/PixReconciliationContent';
import { requirePermission } from '@/lib/server-authorization';
import { PixBankStatementService, type PixOfxSnapshot } from '@/services/PixBankStatementService';
import { PixReconciliationService, type PixReconciliationReport } from '@/services/PixReconciliationService';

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
    let ofx: PixOfxSnapshot | null = null;
    let ofxError: string | null = null;
    // Statements are restricted to who may confirm; billing:view alone sees none.
    const canConfirm = await requirePermission('billing:confirm').then(() => true, () => false);
    if (report && canConfirm) {
        try {
            ofx = await PixBankStatementService.snapshot(organizationId, report.filters.from, report.filters.to,
                report.rows.filter((row) => row.status === 'paid').map((row) => row.id));
        } catch (cause) {
            ofxError = cause instanceof Error && cause.message === 'PIX_OFX_MIGRATION_REQUIRED'
                ? 'A importação de extratos OFX precisa da migration 20270102000000, ainda não aplicada ao banco. A confirmação manual na tabela continua funcionando.'
                : 'Não foi possível carregar as contas e os créditos OFX. A confirmação manual na tabela continua funcionando.';
        }
    }
    return <PixReconciliationContent report={report} error={error} ofx={ofx} ofxError={ofxError} />;
}
