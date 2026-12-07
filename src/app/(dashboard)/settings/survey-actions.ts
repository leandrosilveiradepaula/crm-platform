'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { PatientSurveyService, publicBaseUrl } from '@/services/PatientSurveyService';
import type { PatientSurveySettings } from '../../../config/patient-survey';

/** Configurações → Pesquisa: what the patient reads and when the survey goes out. */
export async function getPatientSurveySettings(): Promise<{ settings: PatientSurveySettings; linkBase: string }> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return { settings: await PatientSurveyService.settings(organizationId), linkBase: `${publicBaseUrl()}/pesquisa/` };
}

export async function savePatientSurveySettings(input: unknown): Promise<{ success: true; value: PatientSurveySettings } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('patient_survey.save');
    const result = await PatientSurveyService.saveSettings(organizationId, input);
    if (result.success) {
        revalidatePath('/settings');
        revalidatePath('/leads/indicadores/satisfacao');
    }
    return result;
}
