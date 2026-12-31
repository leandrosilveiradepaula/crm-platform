'use server';

import { requirePermission } from '@/lib/server-authorization';
import { createAdminClient } from '@/lib/supabase/admin';
import type { PatientHealthPlan, PatientHealthPlanInput, PatientReferral, PatientReferralInput } from '@/config/patient-health-plan';
import { PatientHealthPlanService } from '@/services/PatientHealthPlanService';
import { PatientReferralService } from '@/services/PatientReferralService';
import { SchedulingService } from '@/services/SchedulingService';

type Result<T> = { success: true; value: T } | { success: false; error: string };
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
const fail = (error: unknown, fallback: string): { success: false; error: string } => ({ success: false, error: error instanceof Error && error.message ? error.message : fallback });

export interface HealthPlanOption { id: string; name: string }

/** The patient's plan and the clinic's plan list. Needs `leads:edit` (Recepção, Gerente, Administrador). */
export async function getPatientHealthPlan(leadId: string): Promise<Result<{ plan: PatientHealthPlan | null; options: HealthPlanOption[] }>> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        const [plan, settings] = await Promise.all([PatientHealthPlanService.get(organizationId, leadId), SchedulingService.settings(organizationId)]);
        return { success: true, value: { plan, options: settings.healthPlans.map((item) => ({ id: item.id, name: item.name })) } };
    } catch {
        return { success: false, error: 'Não foi possível carregar o plano de saúde ou acesso negado.' };
    }
}

export async function savePatientHealthPlan(leadId: string, input: unknown): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        const value: PatientHealthPlanInput = {
            planId: typeof raw.planId === 'string' && raw.planId ? raw.planId.slice(0, 40) : null,
            cardNumber: typeof raw.cardNumber === 'string' ? raw.cardNumber : '',
            holderName: typeof raw.holderName === 'string' ? raw.holderName : '',
            cardValidUntil: typeof raw.cardValidUntil === 'string' && raw.cardValidUntil ? raw.cardValidUntil : null,
            startedOn: typeof raw.startedOn === 'string' && raw.startedOn ? raw.startedOn : null,
            ...(raw.password === null ? { password: null } : typeof raw.password === 'string' && raw.password ? { password: raw.password } : {}),
        };
        await PatientHealthPlanService.save(organizationId, userId, leadId, value);
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível salvar o plano do paciente.');
    }
}

/** One explicit reading of the plan password; recorded in the audit log before it is shown. */
export async function revealPatientPlanPassword(leadId: string): Promise<Result<string>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        const audit = await createAdminClient().from('audit_logs').insert({
            user_name: userId, organization_id: organizationId, action: 'clinical.health_plan_password.view', details: `lead ${leadId}: senha do plano exibida`, category: 'security',
        });
        if (audit.error) return { success: false, error: 'Não foi possível registrar o acesso; tente de novo.' };
        const password = await PatientHealthPlanService.revealPassword(organizationId, leadId);
        return password ? { success: true, value: password } : { success: false, error: 'Nenhuma senha salva.' };
    } catch (error) {
        return fail(error, 'Não foi possível mostrar a senha.');
    }
}

/** The referrals of the patient (CID, doctor, date); opening them is recorded in the audit log. */
export async function listPatientReferrals(leadId: string): Promise<Result<PatientReferral[]>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        const items = await PatientReferralService.list(organizationId, leadId);
        if (items.length) await PatientReferralService.audit(organizationId, userId, leadId, 'encaminhamentos consultados na ficha');
        return { success: true, value: items };
    } catch (error) {
        return fail(error, 'Não foi possível carregar os encaminhamentos.');
    }
}

export async function savePatientReferral(id: string, input: unknown): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(id)) return { success: false, error: 'Encaminhamento inválido.' };
        const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        const value: PatientReferralInput = {
            cid: typeof raw.cid === 'string' ? raw.cid : '', doctorName: typeof raw.doctorName === 'string' ? raw.doctorName : '',
            issuedOn: typeof raw.issuedOn === 'string' && raw.issuedOn ? raw.issuedOn : null, signatureConfirmed: raw.signatureConfirmed === true,
            validUntil: typeof raw.validUntil === 'string' && raw.validUntil ? raw.validUntil : null,
            sessionsAuthorized: typeof raw.sessionsAuthorized === 'number' ? raw.sessionsAuthorized : null,
        };
        await PatientReferralService.update(organizationId, userId, id, value);
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível salvar o encaminhamento.');
    }
}

/** AI suggestion for CID, doctor and date. The image goes to the AI provider only when the user clicks this. */
export async function suggestPatientReferral(id: string): Promise<Result<{ cid: string; doctorName: string; issuedOn: string | null }>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(id)) return { success: false, error: 'Encaminhamento inválido.' };
        const leadId = await PatientReferralService.leadOf(organizationId, id);
        if (!leadId) return { success: false, error: 'Encaminhamento não encontrado.' };
        await PatientReferralService.audit(organizationId, userId, leadId, `encaminhamento ${id} enviado à IA para sugestão`);
        const result = await PatientReferralService.suggest(organizationId, id);
        if (!result.ok) return { success: false, error: result.message };
        return { success: true, value: { cid: result.value.cid ?? '', doctorName: result.value.doctorName ?? '', issuedOn: result.value.issuedOn } };
    } catch (error) {
        return fail(error, 'Não foi possível ler o encaminhamento.');
    }
}

/** Short link (90 s) to the referral file; recorded in the audit log. */
export async function getPatientReferralUrl(id: string): Promise<Result<string>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(id)) return { success: false, error: 'Encaminhamento inválido.' };
        const leadId = await PatientReferralService.leadOf(organizationId, id);
        if (!leadId) return { success: false, error: 'Encaminhamento não encontrado.' };
        await PatientReferralService.audit(organizationId, userId, leadId, `arquivo do encaminhamento ${id} aberto`);
        const signed = await PatientReferralService.signedUrl(organizationId, id);
        return signed ? { success: true, value: signed.url } : { success: false, error: 'Não foi possível abrir o arquivo.' };
    } catch (error) {
        return fail(error, 'Não foi possível abrir o arquivo.');
    }
}

export async function deletePatientReferral(id: string): Promise<Result<null>> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(id)) return { success: false, error: 'Encaminhamento inválido.' };
        await PatientReferralService.remove(organizationId, id);
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível apagar o encaminhamento.');
    }
}

/** "Salvar como encaminhamento": the file a patient sent in a conversation linked to that patient. */
export async function saveMessageAsReferral(conversationId: string, messageId: string, leadId: string): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(conversationId) || !isId(messageId) || !isId(leadId)) return { success: false, error: 'Mensagem inválida.' };
        await PatientReferralService.capture(organizationId, userId, { conversationId, messageId, leadId });
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível salvar o encaminhamento.');
    }
}
