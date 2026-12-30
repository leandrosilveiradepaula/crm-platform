'use server';

import { requireSessionContext } from '@/lib/auth-server';
import { ServiceStatsService } from '@/services/ServiceStatsService';
import { SchedulingService } from '@/services/SchedulingService';
import { WhatsAppUsageService } from '@/services/WhatsAppUsageService';
import type { WhatsAppMonthUsage } from '@/config/whatsapp-usage';
import { isServiceStatsPeriod, type ServiceStats, type ServiceStatsPeriod } from '@/config/service-stats';

/** Statistics of the service for the period (same visibility as Conversas). */
export async function getServiceStats(period: ServiceStatsPeriod = '30'): Promise<ServiceStats & { partial: boolean }> {
    const { organizationId } = await requireSessionContext();
    return ServiceStatsService.load(organizationId, isServiceStatsPeriod(period) ? period : '30');
}

/** WhatsApp messages of the current and previous month (same visibility as the statistics). */
export async function getWhatsAppUsage(): Promise<WhatsAppMonthUsage[]> {
    const { organizationId } = await requireSessionContext();
    const { timeZone } = await SchedulingService.settings(organizationId);
    return WhatsAppUsageService.lastTwoMonths(organizationId, timeZone);
}
