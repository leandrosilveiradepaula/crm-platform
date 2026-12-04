import { formatSlotTime, type SchedulingSettings } from '@/config/scheduling';
import { waitlistForTime } from '@/config/waitlist';
import { waitlistOfferTaskTitle } from '@/config/reception-automation';
import { ServiceFlowService } from './ServiceFlowService';
import { WaitlistService } from './WaitlistService';

/**
 * A time opened (cancelled or moved): the team gets one task to offer it to
 * the first person of the waiting list who fits. Returns how many fit.
 */
export class WaitlistOfferService {
    static async offerFreedTime(organizationId: string, settings: SchedulingSettings,
        time: { professionalId?: string | null; start: string; end?: string | null; serviceName: string; professionalName: string }, exceptLeadId: string | null, now = Date.now()): Promise<number> {
        if (!time.professionalId || Date.parse(time.start) <= now) return 0;
        const entries = await WaitlistService.list(organizationId).catch(() => []);
        const fits = waitlistForTime(entries.filter((entry) => entry.leadId !== exceptLeadId),
            { professionalId: time.professionalId, start: time.start, end: time.end }, settings);
        if (fits[0]) {
            await ServiceFlowService.task(organizationId, fits[0].leadId, waitlistOfferTaskTitle(time, (iso) => formatSlotTime(iso, settings.timeZone))).catch(() => undefined);
        }
        return fits.length;
    }
}
