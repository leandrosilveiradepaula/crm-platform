'use server';

import { revalidatePath } from 'next/cache';
import { isMonthlyDueDay } from '@/config/payment';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { isValidCpf } from '@/lib/cpf';
import { PaymentService } from '@/services/PaymentService';
import { FinancialGuardianService } from '@/services/FinancialGuardianService';
import { GUARDIAN_RELATIONSHIPS, type FinancialGuardian, type GuardianRelationship } from '@/config/financial-guardian';
import { PaymentPolicyService } from '@/services/PaymentPolicyService';

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

export async function getMonthlyDueDay(leadId: string): Promise<{ success: true; value: number | null; canEdit: boolean; defaultDay: number | null } | { success: false; error: string }> {
    try {
        const { organizationId } = await requirePermission('leads:edit').catch(() => requirePermission('leads:view_all')).catch(() => requirePermission('billing:view'));
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        const [value, canEdit, policy] = await Promise.all([PaymentService.leadMonthlyDueDay(organizationId, leadId), requirePermission('billing:confirm').then(() => true).catch(() => false), PaymentPolicyService.patient(organizationId, leadId).catch(() => null)]);
        const selected = policy?.policies.find((item) => item.id === policy.policyId);
        return { success: true, value, canEdit, defaultDay: policy ? (policy.active ? selected?.monthly_day ?? null : 5) : null };
    } catch {
        return { success: false, error: 'Não foi possível carregar o dia de vencimento ou acesso negado.' };
    }
}

export async function saveMonthlyDueDay(leadId: string, value: unknown): Promise<{ success: true } | { success: false; error: string }> {
    try {
        const { organizationId, userId } = await requirePermission('billing:confirm');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        if (!isMonthlyDueDay(value)) return { success: false, error: 'Informe um dia inteiro de 1 a 31 ou use o padrão.' };
        await PaymentService.setLeadMonthlyDueDay(organizationId, userId, leadId, value);
        return { success: true };
    } catch {
        return { success: false, error: 'Não foi possível salvar o dia de vencimento ou acesso negado.' };
    }
}

export async function savePlanWeekday(leadId: string, value: unknown): Promise<{ success: true } | { success: false; error: string }> {
    try {
        const { organizationId, userId } = await requirePermission('billing:confirm');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        if (value !== null && !(typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 7)) {
            return { success: false, error: 'Escolha um dia da semana ou use o do plano.' };
        }
        await PaymentService.setLeadPlanWeekday(organizationId, userId, leadId, value);
        return { success: true };
    } catch {
        return { success: false, error: 'Não foi possível salvar o dia da semana ou acesso negado.' };
    }
}

export async function getMonthlyWhatsAppConsent(leadId: string): Promise<{
    success: true; value: Awaited<ReturnType<typeof PaymentService.monthlyWhatsAppConsent>>;
} | { success: false; error: string }> {
    try {
        const { organizationId } = await requirePermission('billing:confirm');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        return { success: true, value: await PaymentService.monthlyWhatsAppConsent(organizationId, leadId) };
    } catch {
        return { success: false, error: 'Não foi possível carregar a autorização de WhatsApp ou acesso negado.' };
    }
}

export async function saveMonthlyWhatsAppConsent(leadId: string, optedIn: unknown): Promise<{ success: true } | { success: false; error: string }> {
    try {
        const { organizationId, userId } = await requirePermission('billing:confirm');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        if (typeof optedIn !== 'boolean') return { success: false, error: 'Estado de autorização inválido.' };
        await PaymentService.setMonthlyWhatsAppConsent(organizationId, userId, leadId, optedIn);
        revalidatePath('/financeiro/saldos');
        revalidatePath('/leads');
        revalidatePath('/atendimento');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível salvar a autorização.' };
    }
}

type GuardianResult<T> = { success: true; value: T } | { success: false; error: string };

/** The patient's financial guardian; needs `billing:view`. `canEdit` tells whether the user may change it. */
export async function getFinancialGuardian(leadId: string): Promise<GuardianResult<{ guardian: FinancialGuardian; canEdit: boolean }>> {
    try {
        const { organizationId } = await requirePermission('billing:view');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        const [guardian, canEdit] = await Promise.all([
            FinancialGuardianService.get(organizationId, leadId),
            requirePermission('billing:confirm').then(() => true, () => false),
        ]);
        return { success: true, value: { guardian, canEdit } };
    } catch {
        return { success: false, error: 'Não foi possível carregar o responsável financeiro ou acesso negado.' };
    }
}

const clean = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export async function saveFinancialGuardian(leadId: string, input: unknown): Promise<{ success: true } | { success: false; error: string }> {
    try {
        const { organizationId, userId } = await requirePermission('billing:confirm');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        if (typeof raw.enabled !== 'boolean') return { success: false, error: 'Dados inválidos.' };
        const relationship = (GUARDIAN_RELATIONSHIPS as readonly string[]).includes(raw.relationship as string) ? raw.relationship as GuardianRelationship : null;
        const cpf = clean(raw.cpf, 20);
        // A company guardian informs a CNPJ, which the DMED does not take.
        if (cpf && relationship !== 'company' && !isValidCpf(cpf)) return { success: false, error: 'CPF do responsável inválido: confira os números.' };
        await FinancialGuardianService.save(organizationId, userId, leadId, {
            enabled: raw.enabled, name: clean(raw.name, 200), relationship, cpf, phone: clean(raw.phone, 30), email: clean(raw.email, 200),
        });
        revalidatePath('/leads');
        revalidatePath('/financeiro/saldos');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível salvar o responsável financeiro.' };
    }
}

export async function saveFinancialGuardianConsent(leadId: string, optedIn: unknown): Promise<{ success: true } | { success: false; error: string }> {
    try {
        const { organizationId, userId } = await requirePermission('billing:confirm');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        if (typeof optedIn !== 'boolean') return { success: false, error: 'Estado de autorização inválido.' };
        await FinancialGuardianService.setConsent(organizationId, userId, leadId, optedIn);
        revalidatePath('/financeiro/saldos');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível salvar a autorização.' };
    }
}

/** LGPD request of the guardian: erases their data and keeps the patient. Audited; admins and managers only. */
export async function eraseFinancialGuardian(leadId: string): Promise<{ success: true } | { success: false; error: string }> {
    try {
        const { organizationId, userId } = await requireAuditedAdminAction('leads.guardian_erase');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        await FinancialGuardianService.erase(organizationId, userId, leadId);
        revalidatePath('/leads');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error && !error.message.startsWith('Forbidden') ? error.message : 'Acesso negado ou não foi possível excluir.' };
    }
}
