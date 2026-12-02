'use server';

import { requireSessionContext } from '@/lib/auth-server';
import { ServiceStatsService } from '@/services/ServiceStatsService';
import { isServiceStatsPeriod, type ServiceStats, type ServiceStatsPeriod } from '@/config/service-stats';

/** Statistics of the service for the period (same visibility as Conversas). */
export async function getServiceStats(period: ServiceStatsPeriod = '30'): Promise<ServiceStats & { partial: boolean }> {
    const { organizationId } = await requireSessionContext();
    return ServiceStatsService.load(organizationId, isServiceStatsPeriod(period) ? period : '30');
}
