'use server';

import { requirePermission } from '@/lib/server-authorization';
import { MINOR_AUTHORIZATION_MAX_BYTES, type PatientMinorRecord } from '@/config/patient-minor';
import { PatientMinorService } from '@/services/PatientMinorService';
import { localDay } from '@/services/PatientReceivableService';
import { SchedulingService } from '@/services/SchedulingService';

type Result<T> = { success: true; value: T } | { success: false; error: string };
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
const fail = (error: unknown, fallback: string): { success: false; error: string } => ({ success: false, error: error instanceof Error && error.message ? error.message : fallback });
const INVALID = { success: false as const, error: 'Ficha inválida.' };

const today = async (organizationId: string) => localDay((await SchedulingService.settings(organizationId)).timeZone, Date.now());

/** Birth date and guardian authorization. Needs `leads:edit` (Recepção, Gerente, Administrador). */
export async function getPatientMinorRecord(leadId: string): Promise<Result<{ record: PatientMinorRecord | null; today: string }>> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return INVALID;
        const [record, day] = await Promise.all([PatientMinorService.get(organizationId, leadId), today(organizationId)]);
        return { success: true, value: { record, today: day } };
    } catch {
        return { success: false, error: 'Não foi possível carregar a data de nascimento ou acesso negado.' };
    }
}

export async function savePatientBirthDate(leadId: string, birthDate: string | null): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return INVALID;
        await PatientMinorService.saveBirthDate(organizationId, userId, leadId, birthDate, await today(organizationId));
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível salvar a data de nascimento.');
    }
}

export async function saveGuardianAuthorization(form: FormData): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        const leadId = form.get('leadId');
        if (!isId(leadId)) return INVALID;
        const file = form.get('file');
        const upload = file instanceof File && file.size > 0 ? file : null;
        if (upload && upload.size > MINOR_AUTHORIZATION_MAX_BYTES) return { success: false, error: 'O arquivo precisa ter até 4 MB.' };
        await PatientMinorService.saveAuthorization(organizationId, userId, leadId, {
            guardianName: form.get('guardianName'), relationship: form.get('relationship'), signedOn: form.get('signedOn'),
            file: upload ? new Uint8Array(await upload.arrayBuffer()) : null,
        }, await today(organizationId));
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível registrar a autorização.');
    }
}

export async function removeGuardianAuthorization(leadId: string): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return INVALID;
        await PatientMinorService.removeAuthorization(organizationId, userId, leadId);
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível remover a autorização.');
    }
}

/** Short link (90 s) to the signed document; recorded in the audit log. */
export async function getGuardianAuthorizationUrl(leadId: string): Promise<Result<string>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return INVALID;
        const url = await PatientMinorService.signedUrl(organizationId, userId, leadId);
        return url ? { success: true, value: url } : { success: false, error: 'Não foi possível abrir o documento.' };
    } catch (error) {
        return fail(error, 'Não foi possível abrir o documento.');
    }
}
