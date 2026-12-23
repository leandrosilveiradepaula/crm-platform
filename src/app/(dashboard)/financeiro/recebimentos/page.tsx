import { PaymentLedgerContent } from '@/components/financeiro/PaymentLedgerContent';
import { requirePermission } from '@/lib/server-authorization';
import { PaymentLedgerService, type PaymentLedger } from '@/services/PaymentLedgerService';

export const metadata = { title: 'Recebimentos' };
type Search = { inicio?: string | string[]; fim?: string | string[]; paciente?: string | string[] };
const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : undefined;

function monthRange(timeZone: string) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return { from: `${today.slice(0, 8)}01`, to: today };
}

export default async function PaymentLedgerPage({ searchParams }: { searchParams: Promise<Search> }) {
    const { organizationId } = await requirePermission('billing:view');
    const params = await searchParams;
    let ledger: PaymentLedger | null = null;
    let error: string | null = null;
    let timeZone = 'America/Sao_Paulo';
    try {
        timeZone = await PaymentLedgerService.timeZone(organizationId);
        const range = monthRange(timeZone);
        ledger = await PaymentLedgerService.report(organizationId, {
            from: one(params.inicio) ?? range.from, to: one(params.fim) ?? range.to, patientId: one(params.paciente),
        }, timeZone);
    } catch (cause) {
        const code = cause instanceof Error ? cause.message : '';
        error = code === 'PAYMENT_LEDGER_INVALID_RANGE' || code === 'PAYMENT_LEDGER_INVALID_PATIENT' ? 'Período ou paciente inválido.'
            : code === 'PAYMENT_LEDGER_TOO_LARGE' ? 'Há mais de 5.000 lançamentos no período. Reduza as datas.'
                : 'Não foi possível carregar os recebimentos.';
    }
    return <PaymentLedgerContent ledger={ledger} error={error} range={{ from: one(params.inicio) ?? monthRange(timeZone).from, to: one(params.fim) ?? monthRange(timeZone).to }} />;
}
