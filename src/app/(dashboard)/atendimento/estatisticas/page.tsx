import { ReportsTabs } from '@/components/reports/ReportsTabs';
import { getServiceStats } from './actions';
import { ServiceStatsView } from '@/components/inbox/ServiceStatsView';

export const metadata = {
    title: 'Estatísticas',
};

export default async function ServiceStatsPage() {
    const stats = await getServiceStats('30').catch(() => null);
    return <div className="space-y-4"><ReportsTabs /><ServiceStatsView initial={stats} /></div>;
}
