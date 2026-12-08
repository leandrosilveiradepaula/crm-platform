'use server';

import { requirePermission } from '@/lib/server-authorization';
import { OwnerDashboardService, type DashboardInsights } from '@/services/OwnerDashboardService';
import type { OwnerDashboard } from '../../config/owner-dashboard';

export type OwnerDashboardResult =
    | { ok: true; dashboard: OwnerDashboard; insights: DashboardInsights; agendaFailed: boolean }
    | { ok: false; reason: 'forbidden' | 'error' };

/**
 * Painel da TV. Administrators only: it compares professionals and units.
 * No patient name is part of the result.
 */
export async function getOwnerDashboard(): Promise<OwnerDashboardResult> {
    let organizationId: string;
    try {
        ({ organizationId } = await requirePermission('settings:manage_organization'));
    } catch {
        return { ok: false, reason: 'forbidden' };
    }
    try {
        const now = Date.now();
        const { dashboard, agendaFailed } = await OwnerDashboardService.load(organizationId, now);
        const insights = await OwnerDashboardService.insights(organizationId, dashboard, now)
            .catch((): DashboardInsights => ({ items: dashboard.facts.slice(0, 5), source: 'rules', generatedAt: null }));
        return { ok: true, dashboard, insights, agendaFailed };
    } catch {
        return { ok: false, reason: 'error' };
    }
}
