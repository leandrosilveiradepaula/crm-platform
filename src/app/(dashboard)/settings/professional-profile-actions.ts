'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { ProfessionalProfileService } from '@/services/ProfessionalProfileService';
import { describeClinicaTotalError } from '@/services/ClinicaTotalService';
import type { ProfessionalProfile, ProfessionalRecord } from '../../../config/professional-profile';

type Result<T> = { success: true; value: T } | { success: false; error: string };

/** Configurações → Agenda: the complete record of every professional. Personal data of the team: administrators only. */
export async function getProfessionalProfiles(): Promise<Result<ProfessionalProfile[]>> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    try {
        return { success: true, value: await ProfessionalProfileService.list(organizationId) };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível carregar.' };
    }
}

export async function saveProfessionalProfile(professionalId: string, record: unknown): Promise<Result<ProfessionalRecord>> {
    const { organizationId, userId } = await requireAuditedAdminAction('scheduling.professional_profile.save');
    if (typeof professionalId !== 'string') return { success: false, error: 'Profissional não encontrado.' };
    try {
        return { success: true, value: await ProfessionalProfileService.save(organizationId, userId, professionalId, record) };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível salvar.' };
    }
}

/** Reads again from the Clínica Total what it has on each linked professional (also runs every day on its own). */
export async function syncProfessionalProfiles(): Promise<Result<{ read: number; filledWhatsApp: number; profiles: ProfessionalProfile[] }>> {
    const { organizationId } = await requireAuditedAdminAction('scheduling.clinica_total.manage');
    try {
        const result = await ProfessionalProfileService.syncFromClinicaTotal(organizationId);
        return { success: true, value: { ...result, profiles: await ProfessionalProfileService.list(organizationId) } };
    } catch (error) {
        return { success: false, error: describeClinicaTotalError(error) };
    }
}
