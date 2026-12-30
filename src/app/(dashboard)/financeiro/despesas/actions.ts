'use server';

import { revalidatePath } from 'next/cache';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { ClinicExpenseService } from '@/services/ClinicExpenseService';

type Result = { success: true } | { success: false; error: string };
// Only messages written for people reach the screen: not codes, not the authorization error.
const fail = (error: unknown, fallback: string): Result =>
    ({ success: false, error: error instanceof Error && error.message && !/^([A-Z_]+$|Forbidden)/.test(error.message) ? error.message : fallback });

function refresh(): Result {
    revalidatePath('/financeiro/despesas');
    revalidatePath('/financeiro/resultado');
    return { success: true };
}

export async function createExpense(input: unknown): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'expense.create');
        await ClinicExpenseService.create(context.organizationId, context.userId, input);
        return refresh();
    } catch (error) {
        return fail(error, 'Não foi possível salvar a despesa.');
    }
}

export async function payExpense(id: string, paidOn: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'expense.pay', id);
        await ClinicExpenseService.pay(context.organizationId, context.userId, id, paidOn);
        return refresh();
    } catch (error) {
        return fail(error, 'Não foi possível registrar o pagamento.');
    }
}

export async function reopenExpense(id: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'expense.reopen', id);
        await ClinicExpenseService.reopen(context.organizationId, id);
        return refresh();
    } catch (error) {
        return fail(error, 'Não foi possível desfazer o pagamento.');
    }
}

export async function deleteExpense(id: string, following: boolean): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'expense.delete', id);
        await ClinicExpenseService.remove(context.organizationId, id, following);
        return refresh();
    } catch (error) {
        return fail(error, 'Não foi possível excluir a despesa.');
    }
}
