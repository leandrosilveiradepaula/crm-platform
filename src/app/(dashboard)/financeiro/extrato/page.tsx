import Link from 'next/link';
import { StatementContent } from '@/components/financeiro/StatementContent';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { PatientReceivableService, STATEMENT_MONTHS, type PatientStatement, type StatementMonths } from '@/services/PatientReceivableService';

export const metadata = { title: 'Extrato do paciente' };
type Search = { paciente?: string | string[]; meses?: string | string[] };

export default async function PatientStatementPage({ searchParams }: { searchParams: Promise<Search> }) {
    const context = await requirePermission('billing:view');
    const params = await searchParams;
    const patientId = typeof params.paciente === 'string' ? params.paciente : '';
    if (!patientId) {
        return <p className="ds-type-body">Escolha um paciente em <Link className="underline" href="/financeiro/inadimplencia">Inadimplência</Link> ou em <Link className="underline" href="/financeiro/saldos">Cobranças</Link> para abrir o extrato.</p>;
    }
    const months: StatementMonths = STATEMENT_MONTHS.find((value) => String(value) === params.meses) ?? 3;
    let statement: PatientStatement | null = null;
    try {
        // The statement shows consultations of one person: the reading is recorded first.
        await requireFinancialAudit(context, 'statement.view', patientId);
        statement = await PatientReceivableService.statement(context.organizationId, patientId, months);
    } catch {
        statement = null;
    }
    if (!statement) {
        return <p role="alert" className="ds-type-body">Não foi possível abrir o extrato. <Link className="underline" href="/financeiro/saldos">Voltar para Cobranças</Link></p>;
    }
    const canSend = await requirePermission('billing:confirm').then(() => true, () => false);
    return <StatementContent statement={statement} canSend={canSend} />;
}
