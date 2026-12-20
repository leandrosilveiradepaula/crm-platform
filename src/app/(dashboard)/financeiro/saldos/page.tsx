import { MonthlyBalanceContent } from '@/components/financeiro/MonthlyBalanceContent';
import { requirePermission } from '@/lib/server-authorization';
import { getMonthlyBillingPreview } from './actions';
import { PaymentPolicyService } from '@/services/PaymentPolicyService';
import { MissingPaymentPolicies } from '@/components/financeiro/MissingPaymentPolicies';

export const metadata = { title: 'Cobranças' };

export default async function MonthlyBalancesPage({ searchParams }: { searchParams: Promise<{ policyPage?: string }> }) {
    const { organizationId } = await requirePermission('billing:view');
    const requested = Number((await searchParams).policyPage ?? 1);
    const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 100000 ? requested : 1;
    const [preview, canManageWhatsApp, policyState] = await Promise.all([
        getMonthlyBillingPreview().catch(() => null),
        requirePermission('billing:confirm').then(() => true).catch(() => false),
        PaymentPolicyService.state(organizationId).catch(() => null),
    ]);
    let missing = policyState?.active ? await PaymentPolicyService.missing(organizationId, page, preview).catch(() => null) : { patients: [], total: 0, page: 1 };
    if (missing && page > 1 && missing.total === 0) missing = await PaymentPolicyService.missing(organizationId, 1, preview).catch(() => null);
    return <>
        {(!policyState || !missing) && <p role="alert">Não foi possível verificar pacientes sem política.</p>}
        {missing && <MissingPaymentPolicies {...missing} canEdit={canManageWhatsApp} policies={policyState?.policies ?? []} />}
        <MonthlyBalanceContent preview={preview} canManageWhatsApp={canManageWhatsApp} />
    </>;
}
