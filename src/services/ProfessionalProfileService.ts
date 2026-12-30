import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import {
    EMPTY_PROFESSIONAL_RECORD, clinicaTotalProfessionalCopy, fillFromClinicaTotal, looksLikeMobile, sanitizeProfessionalRecord,
    type ProfessionalClinicaTotalCopy, type ProfessionalProfile, type ProfessionalRecord,
} from '@/config/professional-profile';
import { withClinicaTotalSchedule } from '@/config/clinica-total';
import { ClinicaTotalService } from './ClinicaTotalService';
import { SchedulingService } from './SchedulingService';

type Row = { professional_id: string; record: unknown; clinica_total: unknown; updated_at: string | null };
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * Complete record of each professional (personal data of the team). The
 * admin client bypasses RLS, so every statement is keyed by organization;
 * callers check `settings:manage_organization` first.
 */
export class ProfessionalProfileService {
    static async list(organizationId: string): Promise<ProfessionalProfile[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('professional_profiles').select('professional_id,record,clinica_total,updated_at')
            .eq('organization_id', organizationId).limit(200);
        if (error) throw new Error('Não foi possível carregar o cadastro dos profissionais.');
        return ((data || []) as Row[]).map((row) => ({
            professionalId: row.professional_id,
            record: sanitizeProfessionalRecord(row.record),
            clinicaTotal: row.clinica_total && typeof row.clinica_total === 'object' ? row.clinica_total as ProfessionalClinicaTotalCopy : null,
            updatedAt: row.updated_at,
        }));
    }

    static async save(organizationId: string, userId: string, professionalId: string, input: unknown): Promise<ProfessionalRecord> {
        if (!ID.test(professionalId)) throw new Error('Profissional não encontrado.');
        const settings = await SchedulingService.settings(organizationId);
        if (!settings.professionals.some((item) => item.id === professionalId)) throw new Error('Profissional não encontrado.');
        const record = sanitizeProfessionalRecord(input);
        const supabase = createAdminClient();
        const { error } = await supabase.from('professional_profiles').upsert({
            organization_id: organizationId, professional_id: professionalId, record, updated_by: userId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,professional_id' });
        if (error) throw new Error('Não foi possível salvar o cadastro.');
        return record;
    }

    /**
     * Reads from the Clínica Total everything it has on each linked
     * professional: keeps the copy, fills the empty fields of the team's
     * record (never overwrites an edit) and, with `fillWhatsApp` (the daily
     * run, never a screen that may still hold the settings), gives a
     * professional without WhatsApp the mobile number from there. With
     * `schedule` (also the daily run) it copies the weekly hours of each
     * linked professional and the length of each service, since the Clínica
     * Total is the official agenda until the switch. Read-only there.
     */
    static async syncFromClinicaTotal(organizationId: string, options: { fillWhatsApp?: boolean; schedule?: boolean; now?: Date } = {}):
        Promise<{ read: number; filledWhatsApp: number; hours: number; durations: number }> {
        const now = options.now ?? new Date();
        const settings = await SchedulingService.settings(organizationId);
        const linked = settings.professionals.filter((item) => item.clinicaTotalId);
        if (!linked.length || !(await ClinicaTotalService.connected(organizationId))) return { read: 0, filledWhatsApp: 0, hours: 0, durations: 0 };
        const details = await ClinicaTotalService.professionalDetails(organizationId, linked.map((item) => item.clinicaTotalId!));
        const current = new Map((await ProfessionalProfileService.list(organizationId)).map((item) => [item.professionalId, item]));
        const readAt = now.toISOString();
        const rows: Array<Record<string, unknown>> = [];
        const phones = new Map<string, string>();
        for (const professional of linked) {
            const found = details.get(professional.clinicaTotalId!);
            const copy = found ? clinicaTotalProfessionalCopy(found.detail, found.extra, readAt) : null;
            if (!copy) continue;
            const record = fillFromClinicaTotal(current.get(professional.id)?.record ?? EMPTY_PROFESSIONAL_RECORD, copy);
            rows.push({ organization_id: organizationId, professional_id: professional.id, record, clinica_total: copy, clinica_total_read_at: readAt, updated_at: readAt });
            if (options.fillWhatsApp && !professional.phone && looksLikeMobile(copy.phone)) phones.set(professional.id, copy.phone);
        }
        if (rows.length) {
            const supabase = createAdminClient();
            const { error } = await supabase.from('professional_profiles').upsert(rows, { onConflict: 'organization_id,professional_id' });
            if (error) throw new Error('Não foi possível guardar o cadastro dos profissionais.');
        }
        const schedule = options.schedule ? await ClinicaTotalService.schedule(organizationId) : null;
        let hours = 0;
        let durations = 0;
        if (phones.size || schedule) {
            // Read again just before saving, so a change made meanwhile is kept.
            const latest = await SchedulingService.settings(organizationId);
            let next = {
                ...latest,
                professionals: latest.professionals.map((item) => (!item.phone && phones.has(item.id) ? { ...item, phone: phones.get(item.id)! } : item)),
            };
            if (schedule) {
                const result = withClinicaTotalSchedule(next, schedule.hours, schedule.services);
                next = result.settings;
                hours = result.professionals;
                durations = result.services;
            }
            if (phones.size || hours || durations) await SchedulingService.saveSettings(organizationId, next);
        }
        return { read: rows.length, filledWhatsApp: phones.size, hours, durations };
    }

    /** Daily, for every organization whose official agenda is the Clínica Total with a saved key. */
    static async syncAll(): Promise<number> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('clinica_total_connection').select('organization_id').not('api_key_ciphertext', 'is', null).limit(200);
        let read = 0;
        const blocked = await OrganizationService.blockedIds();
        for (const row of (data || []) as { organization_id: string }[]) {
            if (blocked.has(row.organization_id)) continue;
            const settings = await SchedulingService.settings(row.organization_id).catch(() => null);
            if (settings?.provider !== 'clinica_total') continue;
            read += (await ProfessionalProfileService.syncFromClinicaTotal(row.organization_id, { fillWhatsApp: true, schedule: true }).catch(() => ({ read: 0 }))).read;
        }
        return read;
    }
}
