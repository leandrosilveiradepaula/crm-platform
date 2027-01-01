'use server';

import { statementText } from '@/lib/finance/statement';
import { BILLING_SEND_REFUSALS } from '@/lib/finance/billing-send';
import { financialAuditBlock } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import { PatientReceivableService } from '@/services/PatientReceivableService';
import { WhatsAppService } from '@/services/WhatsAppService';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REFUSALS = { ...BILLING_SEND_REFUSALS, message_too_long: 'O extrato excede o limite de uma mensagem. Baixe o PDF.' };

export type SendStatementResult =
    | { ok: true; mode: 'crm' }
    | { ok: true; mode: 'manual'; url: string; notice: string }
    | { ok: false; message: string };

/** Sends the open balance to who is billed, only when a person asks. */
export async function sendPatientStatement(patientId: unknown): Promise<SendStatementResult> {
    const context = await requirePermission('billing:confirm');
    if (typeof patientId !== 'string' || !ID.test(patientId)) return { ok: false, message: 'Paciente inválido.' };
    const blocked = await financialAuditBlock(context, 'statement.send', patientId);
    if (blocked) return { ok: false, message: blocked.error };
    try {
        const statement = await PatientReceivableService.statement(context.organizationId, patientId);
        if (!statement) return { ok: false, message: 'Paciente não encontrado.' };
        if (statement.inReview || !statement.complete) return { ok: false, message: 'Há dados a revisar. Resolva em Cobranças antes de enviar o extrato.' };
        if (!statement.balance.totalCents) return { ok: false, message: 'Não há valor em aberto para enviar.' };
        const result = await WhatsAppService.sendBillingMessage(context.organizationId, patientId,
            (contact) => ({ text: statementText(statement, contact), template: null }),
            { userId: context.userId, metadata: { automation: 'patient_statement' } });
        if (result.ok) return { ok: true, mode: 'crm' };
        const reason = REFUSALS[result.code];
        if (!result.manual) return { ok: false, message: reason };
        return {
            ok: true, mode: 'manual', notice: `${reason} Abra o WhatsApp, confira a mensagem e envie por lá.`,
            url: `https://wa.me/${result.manual.phone}?text=${encodeURIComponent(result.manual.text)}`,
        };
    } catch {
        return { ok: false, message: 'Não foi possível enviar o extrato.' };
    }
}
