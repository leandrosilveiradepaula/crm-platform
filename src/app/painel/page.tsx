import { getOwnerDashboard } from './actions';
import { OwnerDashboardScreen } from '@/components/owner-dashboard/OwnerDashboardScreen';

export const metadata = {
    title: 'Painel',
};

export const dynamic = 'force-dynamic';

/**
 * Painel da TV: full screen, no menu, refreshed on its own. Opened from
 * Indicadores → "Painel da TV". `?tema=escuro` shows the dark theme.
 */
export default async function OwnerDashboardPage({ searchParams }: { searchParams: Promise<{ tema?: string }> }) {
    const [initial, params] = await Promise.all([getOwnerDashboard(), searchParams]);
    return <OwnerDashboardScreen initial={initial} dark={params.tema === 'escuro'} />;
}
