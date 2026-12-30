'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { requireFinancialAudit } from '@/lib/financial-audit';
import { PlanReceivableService } from '@/services/PlanReceivableService';

type Result = { success: true } | { success: false; error: string };

/** Marks one plan session as paid (with the amount received) or refused (glosa, with the reason). Admin and finance only. */
export async function settlePlanSession(appointmentId: string, input: unknown): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        const { organizationId, userId } = context;
        const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        await requireFinancialAudit(context, 'plan.settle', appointmentId);
        await PlanReceivableService.settle(organizationId, userId, appointmentId, { status: raw.status, receivedCents: raw.receivedCents, reason: raw.reason, settledOn: raw.settledOn });
        revalidatePath('/financeiro/convenios');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error && error.message ? error.message : 'Não foi possível registrar.' };
    }
}

export async function clearPlanSession(appointmentId: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'plan.clear', appointmentId);
        await PlanReceivableService.clear(context.organizationId, context.userId, appointmentId);
        revalidatePath('/financeiro/convenios');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error && error.message ? error.message : 'Não foi possível desfazer.' };
    }
}

/** Groups the chosen sessions of one plan into the batch sent to it. */
export async function createPlanBatch(input: unknown): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        await requireFinancialAudit(context, 'plan.batch_create', typeof raw.planId === 'string' ? raw.planId : null);
        await PlanReceivableService.createBatch(context.organizationId, context.userId, {
            planId: raw.planId, sentOn: raw.sentOn, protocol: raw.protocol, appointmentIds: raw.appointmentIds,
        });
        revalidatePath('/financeiro/convenios');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error && error.message ? error.message : 'Não foi possível montar o malote.' };
    }
}

export async function deletePlanBatch(batchId: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'plan.batch_delete', batchId);
        await PlanReceivableService.deleteBatch(context.organizationId, context.userId, batchId);
        revalidatePath('/financeiro/convenios');
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error && error.message ? error.message : 'Não foi possível excluir o malote.' };
    }
}
