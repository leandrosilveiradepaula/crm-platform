import { createAdminClient } from '@/lib/supabase/admin';
import { WAITLIST_LIMITS, cleanWaitlistPeriods, cleanWaitlistPreference, cleanWaitlistWeekdays, type WaitlistEntry } from '@/config/waitlist';
import type { SchedulingSettings } from '@/config/scheduling';

type Row = {
    id: string; lead_id: string; service_id: string | null; service_name: string | null;
    professional_id: string | null; professional_name: string | null; preference: string | null; created_at: string;
    weekdays: number[] | null; periods: string[] | null; notify_consent_at: string | null;
};
const COLUMNS = 'id,lead_id,service_id,service_name,professional_id,professional_name,preference,created_at,weekdays,periods,notify_consent_at';

/**
 * Waiting list of the agenda. The admin client bypasses RLS, so every
 * statement filters by the caller's organization.
 */
export class WaitlistService {
    private static async withNames(organizationId: string, rows: Row[]): Promise<WaitlistEntry[]> {
        const ids = Array.from(new Set(rows.map((row) => row.lead_id)));
        const names = new Map<string, string>();
        if (ids.length) {
            const supabase = createAdminClient();
            const { data } = await supabase.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', ids);
            for (const lead of (data || []) as { id: string; contact_name: string | null; company: string | null }[]) {
                names.set(lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Contato');
            }
        }
        return rows.map((row) => ({
            id: row.id, leadId: row.lead_id, leadName: names.get(row.lead_id) || 'Contato',
            serviceId: row.service_id, serviceName: row.service_name, professionalId: row.professional_id, professionalName: row.professional_name,
            preference: row.preference, createdAt: row.created_at,
            weekdays: cleanWaitlistWeekdays(row.weekdays), periods: cleanWaitlistPeriods(row.periods), notifyConsent: Boolean(row.notify_consent_at),
        }));
    }

    /** Everyone waiting, first come first served. */
    static async list(organizationId: string): Promise<WaitlistEntry[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('waitlist_entries').select(COLUMNS)
            .eq('organization_id', organizationId).eq('status', 'waiting').order('created_at', { ascending: true }).limit(WAITLIST_LIMITS.entries);
        if (error) throw new Error('Não foi possível carregar a lista de espera.');
        return WaitlistService.withNames(organizationId, (data || []) as Row[]);
    }

    static async forLead(organizationId: string, leadId: string): Promise<WaitlistEntry | null> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('waitlist_entries').select(COLUMNS)
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('status', 'waiting').maybeSingle();
        if (error) throw new Error('Não foi possível carregar a lista de espera.');
        return data ? (await WaitlistService.withNames(organizationId, [data as Row]))[0] : null;
    }

    /** Puts the lead on the list; service and professional must exist in the agenda settings. */
    static async add(organizationId: string, userId: string, settings: SchedulingSettings,
        input: { leadId: string; serviceId?: string | null; professionalId?: string | null; preference?: unknown; weekdays?: unknown; periods?: unknown; notifyWhatsapp?: unknown }):
        Promise<{ ok: true; entry: WaitlistEntry } | { ok: false; message: string }> {
        const service = input.serviceId ? settings.services.find((item) => item.id === input.serviceId) : null;
        if (input.serviceId && !service) return { ok: false, message: 'Serviço inválido.' };
        const professional = input.professionalId ? settings.professionals.find((item) => item.id === input.professionalId) : null;
        if (input.professionalId && !professional) return { ok: false, message: 'Profissional inválido.' };
        if (service && professional && !professional.serviceIds.includes(service.id)) return { ok: false, message: `${professional.name} não faz ${service.name}.` };
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('waitlist_entries').insert([{
            organization_id: organizationId, lead_id: input.leadId, created_by: userId,
            service_id: service?.id ?? null, service_name: service?.name ?? null,
            professional_id: professional?.id ?? null, professional_name: professional?.name ?? null,
            preference: cleanWaitlistPreference(input.preference), status: 'waiting',
            weekdays: cleanWaitlistWeekdays(input.weekdays), periods: cleanWaitlistPeriods(input.periods),
            notify_consent_at: input.notifyWhatsapp === true ? new Date().toISOString() : null,
        }]).select(COLUMNS).single();
        if (error || !data) return { ok: false, message: error?.code === '23505' ? 'Esta pessoa já está na lista de espera.' : 'Não foi possível colocar na lista de espera.' };
        return { ok: true, entry: (await WaitlistService.withNames(organizationId, [data as Row]))[0] };
    }

    static async remove(organizationId: string, entryId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('waitlist_entries').update({ status: 'removed', resolved_at: new Date().toISOString() })
            .eq('id', entryId).eq('organization_id', organizationId).eq('status', 'waiting').select('id');
        return !error && Boolean(data?.length);
    }

    /** The person booked: their open entry leaves the list. */
    static async markBooked(organizationId: string, leadId: string): Promise<void> {
        const supabase = createAdminClient();
        await supabase.from('waitlist_entries').update({ status: 'booked', resolved_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('status', 'waiting');
    }
}
