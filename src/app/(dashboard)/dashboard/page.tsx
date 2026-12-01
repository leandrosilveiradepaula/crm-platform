import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { WORKSPACE_NAVIGATION } from '@/config/workspace';
import { getDashboardMetrics, getRecentDeals, getUpcomingTasks, getDashboardDeals } from './actions';
import { DashboardClientPage } from './client-page';

export default async function DashboardPage() {
    // The service layout's home is the day overview, not the sales dashboard.
    const { workspace } = await loadWorkspaceShell();
    if (workspace.layout !== 'sales') redirect(WORKSPACE_NAVIGATION[workspace.layout].home);

    const [metrics, recentDeals, tasks, allDeals] = await Promise.all([
        getDashboardMetrics(),
        getRecentDeals(),
        getUpcomingTasks(),
        getDashboardDeals()
    ]);

    return (
        <Suspense fallback={<div className="p-8 text-foreground">Carregando dashboard...</div>}>
            <DashboardClientPage
                initialMetrics={metrics}
                initialRecentDeals={recentDeals}
                initialTasks={tasks}
                initialDeals={allDeals}
            />
        </Suspense>
    );
}
