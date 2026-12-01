'use server';

import { requirePermission } from '@/lib/server-authorization';
import { SchedulingService } from '@/services/SchedulingService';
import { agendaDays, agendaWeekRange, agendaWeekStart, type AgendaAppointment } from '../../../config/agenda';
import type { SchedulingSettings } from '../../../config/scheduling';

export interface AgendaWeek {
    weekStart: string;
    serverNow: string;
    settings: Pick<SchedulingSettings, 'provider' | 'timeZone' | 'hours' | 'services' | 'professionals'>;
    /** Confirmed and cancelled appointments that start inside the week; null when the agenda did not answer. */
    appointments: AgendaAppointment[] | null;
}

/**
 * One week of the organization's agenda for the Agenda screen. Needs
 * `leads:edit`, like the service inbox and the day overview. `requested` is
 * any date of the wanted week (YYYY-MM-DD); invalid values fall back to today.
 */
export async function getAgendaWeek(requested?: string | null): Promise<AgendaWeek> {
    const { organizationId } = await requirePermission('leads:edit');
    const now = Date.now();
    const settings = await SchedulingService.settings(organizationId);
    const weekStart = agendaWeekStart(now, settings.timeZone, requested);
    const range = agendaWeekRange(agendaDays(weekStart, settings, now));
    const appointments = settings.provider === 'none' || !range
        ? []
        : await SchedulingService.between(organizationId, range.from, range.to).catch(() => null);
    return {
        weekStart,
        serverNow: new Date(now).toISOString(),
        settings: { provider: settings.provider, timeZone: settings.timeZone, hours: settings.hours, services: settings.services, professionals: settings.professionals },
        appointments,
    };
}
