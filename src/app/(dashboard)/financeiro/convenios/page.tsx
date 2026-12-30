import { PlanReceivablesContent } from '@/components/financeiro/PlanReceivablesContent';
import { requirePermission } from '@/lib/server-authorization';
import { PlanReceivableService, type PlanReceivableReport } from '@/services/PlanReceivableService';
import { SchedulingService } from '@/services/SchedulingService';

export const metadata = { title: 'Convênios' };
type Search = { inicio?: string | string[]; fim?: string | string[]; plano?: string | string[] };
const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : undefined;

function monthRange(timeZone: string) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return { from: `${today.slice(0, 8)}01`, to: today };
}

export default async function PlanReceivablesPage({ searchParams }: { searchParams: Promise<Search> }) {
    const { organizationId } = await requirePermission('billing:view');
    const params = await searchParams;
    let report: PlanReceivableReport | null = null;
    let error: string | null = null;
    let range = monthRange('America/Sao_Paulo');
    try {
        range = monthRange((await SchedulingService.settings(organizationId)).timeZone);
        range = { from: one(params.inicio) ?? range.from, to: one(params.fim) ?? range.to };
        report = await PlanReceivableService.report(organizationId, { ...range, planId: one(params.plano) || null });
    } catch (cause) {
        const code = cause instanceof Error ? cause.message : '';
        error = code === 'PLAN_RECEIVABLES_INVALID_RANGE' ? 'Período inválido. Use datas com até 400 dias.'
            : code === 'PLAN_RECEIVABLES_TOO_LARGE' ? 'Há mais de 2.000 sessões no período. Reduza as datas.'
                : 'Não foi possível carregar os valores a receber dos planos.';
    }
    const batches = await PlanReceivableService.batches(organizationId, one(params.plano) || null).catch(() => null);
    return <PlanReceivablesContent report={report} error={error} range={range} batches={batches} />;
}
