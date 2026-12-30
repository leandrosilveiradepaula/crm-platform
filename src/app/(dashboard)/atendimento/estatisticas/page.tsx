import { ReportsTabs } from '@/components/reports/ReportsTabs';
import { getServiceStats, getWhatsAppUsage } from './actions';
import { ServiceStatsView } from '@/components/inbox/ServiceStatsView';
import { WhatsAppUsageCard } from '@/components/inbox/WhatsAppUsageCard';

export const metadata = {
    title: 'Estatísticas',
};

export default async function ServiceStatsPage() {
    const [stats, usage] = await Promise.all([getServiceStats('30').catch(() => null), getWhatsAppUsage().catch(() => null)]);
    return <div className="space-y-4"><ReportsTabs /><ServiceStatsView initial={stats} /><WhatsAppUsageCard months={usage} /></div>;
}
