'use server';

import { DashboardService } from '@/services/DashboardService';
import { ActivityService } from '@/services/ActivityService';
import { requireSessionContext } from '@/lib/auth-server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function getDashboardMetrics() {
    const { userId, organizationId } = await requireSessionContext();
    return await DashboardService.getDashboardMetrics(userId, organizationId);
}

export async function getDashboardDeals() {
    const { organizationId } = await requireSessionContext();
    const supabase = createAdminClient();
    const { data, error } = await supabase
        .from('deals')
        .select('id, title, company, stage, value, probability, expected_close_date, won_at, created_at, owner_id')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false });
    if (error || !data) return [];
    // Owner display names for the performers widget (same organization only).
    const ownerIds = Array.from(new Set(data.map((d) => d.owner_id).filter(Boolean)));
    const names = new Map<string, string>();
    if (ownerIds.length > 0) {
        const { data: profiles } = await supabase
            .from('profiles')
            .select('id, full_name')
            .in('id', ownerIds)
            .eq('organization_id', organizationId);
        profiles?.forEach((p) => { if (p.full_name) names.set(p.id, p.full_name); });
    }
    return data.map((d) => ({ ...d, owner: (d.owner_id && names.get(d.owner_id)) || null }));
}

export async function getRecentDeals() {
    const { userId, organizationId } = await requireSessionContext();
    return await DashboardService.getRecentDeals(userId, organizationId);
}

export async function getUpcomingTasks() {
    const { userId, organizationId } = await requireSessionContext();
    return await ActivityService.getUpcomingTasks(userId, organizationId);
}

export async function searchGlobal(query: string) {
    const { userId, organizationId } = await requireSessionContext();
    return await DashboardService.searchGlobal(userId, organizationId, query);
}
