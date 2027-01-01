import { PackageSalesContent } from '@/components/financeiro/PackageSalesContent';
import { requirePermission } from '@/lib/server-authorization';
import { PatientPackageService } from '@/services/PatientPackageService';

export const metadata = { title: 'Pacotes de sessões' };

export default async function PackagesPage() {
    const { organizationId } = await requirePermission('billing:view');
    const report = await PatientPackageService.report(organizationId).catch(() => null);
    return <PackageSalesContent report={report} error={report ? null : 'Não foi possível carregar os pacotes.'} />;
}
