'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { OwnerDashboardService, type DashboardInsights } from '@/services/OwnerDashboardService';
import { OwnerTvLinkService, type OwnerTvLinkView } from '@/services/OwnerTvLinkService';
import type { OwnerDashboard } from '../../config/owner-dashboard';

export type OwnerDashboardResult =
    | { ok: true; dashboard: OwnerDashboard; insights: DashboardInsights; agendaFailed: boolean }
    | { ok: false; reason: 'forbidden' | 'error' };

async function load(organizationId: string): Promise<OwnerDashboardResult> {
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
    return load(organizationId);
}

/** The same panel through the TV link (no sign-in); an unknown or turned-off link is refused. */
export async function getOwnerDashboardByToken(token: unknown): Promise<OwnerDashboardResult> {
    const organizationId = await OwnerTvLinkService.organizationOf(token).catch(() => null);
    if (!organizationId) return { ok: false, reason: 'forbidden' };
    return load(organizationId);
}

export async function getOwnerTvLink(): Promise<OwnerTvLinkView> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return OwnerTvLinkService.view(organizationId);
}

/** A new TV link; the previous one stops working. The token is returned only here. */
export async function createOwnerTvLink(): Promise<{ success: true; token: string; view: OwnerTvLinkView } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('owner_dashboard.tv_link.create');
    try {
        const { token, view } = await OwnerTvLinkService.create(organizationId);
        return { success: true, token, view };
    } catch {
        return { success: false, error: 'Não foi possível criar o link agora.' };
    }
}

export async function removeOwnerTvLink(): Promise<{ success: true; view: OwnerTvLinkView } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('owner_dashboard.tv_link.remove');
    try {
        await OwnerTvLinkService.remove(organizationId);
        return { success: true, view: { active: false, createdAt: null } };
    } catch {
        return { success: false, error: 'Não foi possível desligar o link agora.' };
    }
}
