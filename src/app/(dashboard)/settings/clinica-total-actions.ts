'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { isSecretBoxReady } from '@/lib/secret-box';
import { ClinicaTotalService, describeClinicaTotalError } from '@/services/ClinicaTotalService';
import { looksLikeClinicaTotalKey, type ClinicaTotalConnectionView, type ClinicaTotalProfessional } from '../../../config/clinica-total';

type Result<T> = { success: true; value: T } | { success: false; error: string };

/** Configurações → Agenda: whether the Clínica Total key is saved and the last test. Never the key. */
export async function getClinicaTotalConnection(): Promise<ClinicaTotalConnectionView> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return ClinicaTotalService.getView(organizationId);
}

/** Saves (encrypted) the key sent by the Clínica Total support and tests it at once, reading the professionals. */
export async function saveClinicaTotalKey(apiKey: string): Promise<Result<{ view: ClinicaTotalConnectionView; test: { ok: boolean; message: string } }>> {
    const { organizationId, userId } = await requireAuditedAdminAction('scheduling.clinica_total.manage');
    if (!looksLikeClinicaTotalKey(apiKey)) return { success: false, error: 'Cole a chave exatamente como o suporte do Clínica Total enviou, sem espaços.' };
    if (!isSecretBoxReady()) return { success: false, error: 'O servidor ainda não tem a chave de criptografia (CRM_SECRETS_KEY).' };
    try {
        await ClinicaTotalService.saveKey(organizationId, userId, apiKey);
    } catch {
        return { success: false, error: 'Não foi possível salvar a chave.' };
    }
    const test = await ClinicaTotalService.test(organizationId);
    return { success: true, value: { view: await ClinicaTotalService.getView(organizationId), test } };
}

export async function removeClinicaTotalKey(): Promise<Result<ClinicaTotalConnectionView>> {
    const { organizationId, userId } = await requireAuditedAdminAction('scheduling.clinica_total.manage');
    try {
        await ClinicaTotalService.removeKey(organizationId, userId);
        return { success: true, value: await ClinicaTotalService.getView(organizationId) };
    } catch {
        return { success: false, error: 'Não foi possível remover a chave.' };
    }
}

export async function testClinicaTotalConnection(): Promise<Result<{ view: ClinicaTotalConnectionView; test: { ok: boolean; message: string } }>> {
    const { organizationId } = await requireAuditedAdminAction('scheduling.clinica_total.manage');
    const test = await ClinicaTotalService.test(organizationId);
    return { success: true, value: { view: await ClinicaTotalService.getView(organizationId), test } };
}

/** The Clínica Total professionals, to link each CRM professional to its code there. */
export async function listClinicaTotalProfessionals(): Promise<Result<ClinicaTotalProfessional[]>> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    try {
        return { success: true, value: await ClinicaTotalService.professionalsToLink(organizationId) };
    } catch (error) {
        return { success: false, error: describeClinicaTotalError(error) };
    }
}

/** People of the Clínica Total whose name has this text, for someone missing from the list. */
export async function findClinicaTotalProfessionals(name: unknown): Promise<Result<ClinicaTotalProfessional[]>> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    const text = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    if (text.length < 3) return { success: false, error: 'Digite ao menos 3 letras do nome.' };
    try {
        return { success: true, value: await ClinicaTotalService.findByName(organizationId, text) };
    } catch (error) {
        return { success: false, error: describeClinicaTotalError(error) };
    }
}
