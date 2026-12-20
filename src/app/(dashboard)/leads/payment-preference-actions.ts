'use server';

import { revalidatePath } from 'next/cache';
import { isMonthlyDueDay } from '@/config/payment';
import { requirePermission } from '@/lib/server-authorization';
import { PaymentService } from '@/services/PaymentService';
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
