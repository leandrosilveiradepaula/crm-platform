import { PixReconciliationContent } from '@/components/financeiro/PixReconciliationContent';
import { requirePermission } from '@/lib/server-authorization';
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
    return <PixReconciliationContent report={report} error={error} />;
}
