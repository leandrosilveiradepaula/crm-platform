import { PayoutsContent } from '@/components/financeiro/PayoutsContent';
import { requirePermission } from '@/lib/server-authorization';
import { ProfessionalPayoutService } from '@/services/ProfessionalPayoutService';

export const metadata = { title: 'Repasses' };

export default async function PayoutsPage() {
    const { organizationId } = await requirePermission('billing:view');
    const report = await ProfessionalPayoutService.report(organizationId).catch(() => null);
    return <PayoutsContent report={report} error={report ? null : 'Não foi possível carregar os repasses.'} />;
}
