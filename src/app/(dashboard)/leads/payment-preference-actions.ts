'use server';

import { isMonthlyDueDay } from '@/config/payment';
import { requirePermission } from '@/lib/server-authorization';
import { PaymentService } from '@/services/PaymentService';

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

export async function getMonthlyDueDay(leadId: string): Promise<{ success: true; value: number | null } | { success: false; error: string }> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        return { success: true, value: await PaymentService.leadMonthlyDueDay(organizationId, leadId) };
    } catch {
        return { success: false, error: 'Não foi possível carregar o dia de vencimento ou acesso negado.' };
    }
}

export async function saveMonthlyDueDay(leadId: string, value: unknown): Promise<{ success: true } | { success: false; error: string }> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(leadId)) return { success: false, error: 'Ficha inválida.' };
        if (!isMonthlyDueDay(value)) return { success: false, error: 'Informe um dia inteiro de 1 a 31 ou use o padrão.' };
        await PaymentService.setLeadMonthlyDueDay(organizationId, leadId, value);
        return { success: true };
    } catch {
        return { success: false, error: 'Não foi possível salvar o dia de vencimento ou acesso negado.' };
    }
}
