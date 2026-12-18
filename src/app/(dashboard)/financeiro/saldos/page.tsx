import { MonthlyBalanceContent } from '@/components/financeiro/MonthlyBalanceContent';
import { requirePermission } from '@/lib/server-authorization';
import { getMonthlyBillingPreview } from './actions';
import { PaymentPolicyService } from '@/services/PaymentPolicyService';
import { MissingPaymentPolicies } from '@/components/financeiro/MissingPaymentPolicies';

export const metadata = { title: 'Cobranças' };

export default async function MonthlyBalancesPage() {
    const { organizationId } = await requirePermission('billing:view');
    const [preview, canManageWhatsApp, canEdit, policyState] = await Promise.all([
        getMonthlyBillingPreview().catch(() => null),
        requirePermission('billing:confirm').then(() => true).catch(() => false),
        requirePermission('leads:edit').then(() => true).catch(() => false),
        PaymentPolicyService.state(organizationId).catch(() => null),
    ]);
    const missing = policyState?.active ? await PaymentPolicyService.missing(organizationId).catch(() => null) : [];
    return <>
        {(!policyState || !missing) && <p role="alert">Não foi possível verificar pacientes sem política.</p>}
        {missing && <MissingPaymentPolicies patients={missing} canEdit={canEdit} />}
        <MonthlyBalanceContent preview={preview} canManageWhatsApp={canManageWhatsApp} />
    </>;
}
