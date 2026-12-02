import { getServiceStats } from './actions';
import { ServiceStatsView } from '@/components/inbox/ServiceStatsView';

export const metadata = {
    title: 'Estatísticas',
};

export default async function ServiceStatsPage() {
    const stats = await getServiceStats('30').catch(() => null);
    return <ServiceStatsView initial={stats} />;
}
