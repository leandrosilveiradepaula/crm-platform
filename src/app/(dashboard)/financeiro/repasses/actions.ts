'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { recordFinancialAudit, requireFinancialAudit } from '@/lib/financial-audit';
import { ProfessionalPayoutService, type PayoutStatementLine } from '@/services/ProfessionalPayoutService';

type Result<T = object> = ({ success: true } & T) | { success: false; error: string };
const fail = (error: unknown, fallback: string): { success: false; error: string } =>
    ({ success: false, error: error instanceof Error && error.message && !/^[A-Z_]+$/.test(error.message) ? error.message : fallback });

/** Closing day, default percentage and one percentage per professional. Admin and finance only. */
export async function savePayoutSettings(input: unknown): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'payout.settings_save');
        await ProfessionalPayoutService.saveSettings(context.organizationId, input);
        revalidatePath('/financeiro/repasses');
        return { success: true };
    } catch (error) {
        return fail(error, 'Não foi possível salvar.');
    }
}

export async function resendPayoutAlert(id: string): Promise<Result<{ alert: string }>> {
    try {
        const context = await requirePermission('billing:confirm');
        const alert = await ProfessionalPayoutService.resendAlert(context.organizationId, id);
        await recordFinancialAudit(context, 'payout.alert_resend', id);
        revalidatePath('/financeiro/repasses');
        return { success: true, alert };
    } catch (error) {
        return fail(error, 'Não foi possível avisar o profissional.');
    }
}

/** The sessions behind one payout (no patient on any line). */
export async function loadPayoutStatement(id: string): Promise<Result<{ lines: PayoutStatementLine[]; timeZone: string }>> {
    try {
        const { organizationId } = await requirePermission('billing:view');
        const statement = await ProfessionalPayoutService.statement(organizationId, id);
        if (!statement) return { success: false, error: 'Repasse não encontrado.' };
        return { success: true, lines: statement.lines, timeZone: statement.timeZone };
    } catch (error) {
        return fail(error, 'Não foi possível abrir o demonstrativo.');
    }
}

/** Sends the statement to the professional's WhatsApp as text. */
export async function sendPayoutStatement(id: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await ProfessionalPayoutService.sendStatement(context.organizationId, id);
        await recordFinancialAudit(context, 'payout.statement_send', id);
        return { success: true };
    } catch (error) {
        return fail(error, 'Não foi possível enviar o demonstrativo.');
    }
}

export async function markPayoutPaid(id: string, note: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'payout.mark_paid', id);
        await ProfessionalPayoutService.markPaid(context.organizationId, context.userId, id, note);
        revalidatePath('/financeiro/repasses');
        return { success: true };
    } catch (error) {
        return fail(error, 'Não foi possível marcar como paga.');
    }
}

/** The Financeiro decides about a session the plan refused: the clinic absorbs it, or it is deducted from the next payout. */
export async function decidePayoutGlosa(appointmentId: string, decision: string, note?: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'payout.glosa_decide', appointmentId);
        await ProfessionalPayoutService.decideGlosa(context.organizationId, context.userId, appointmentId, decision, note);
        revalidatePath('/financeiro/repasses');
        return { success: true };
    } catch (error) {
        return fail(error, 'Não foi possível registrar a decisão.');
    }
}

export async function clearPayoutGlosa(appointmentId: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'payout.glosa_clear', appointmentId);
        await ProfessionalPayoutService.clearGlosa(context.organizationId, context.userId, appointmentId);
        revalidatePath('/financeiro/repasses');
        return { success: true };
    } catch (error) {
        return fail(error, 'Não foi possível desfazer a decisão.');
    }
}

export async function openPayoutInvoice(id: string): Promise<Result<{ url: string }>> {
    try {
        const { organizationId } = await requirePermission('billing:view');
        return { success: true, url: await ProfessionalPayoutService.invoiceUrl(organizationId, id) };
    } catch (error) {
        return fail(error, 'Não foi possível abrir a nota.');
    }
}
