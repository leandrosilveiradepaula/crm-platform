'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { MonthlyBillingPreviewService } from '@/services/MonthlyBillingPreviewService';
import { WhatsAppService } from '@/services/WhatsAppService';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID_BALANCE = { success: false as const, error: 'Saldo inválido. Atualize o relatório e tente novamente.' };

const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const isIds = (value: unknown, min: number): value is string[] => Array.isArray(value)
    && value.length >= min && value.length <= 5000 && value.every(isId) && new Set(value).size === value.length;

/** What staff saw and what they chose; the database checks both again. */
function selection(patientId: unknown, listedIds: unknown, appointmentIds: unknown, totalCents: unknown) {
    if (!isId(patientId) || !isIds(listedIds, 1) || !isIds(appointmentIds, 1)
        || appointmentIds.some((id) => !listedIds.includes(id))
        || !Number.isSafeInteger(totalCents) || (totalCents as number) < 1) return null;
    return { patientId, listedIds, appointmentIds, totalCents: totalCents as number };
}

function revalidateSettlement() {
    revalidatePath('/financeiro/saldos');
    revalidatePath('/financeiro/conciliacao');
    revalidatePath('/financeiro/revisao');
    revalidatePath('/agenda');
}

export async function getMonthlyBillingPreview() {
    const { organizationId } = await requirePermission('billing:view');
    return MonthlyBillingPreviewService.preview(organizationId);
}

export async function confirmMonthlyBalanceReceived(patientId: unknown, listedIds: unknown, appointmentIds: unknown, totalCents: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    const chosen = selection(patientId, listedIds, appointmentIds, totalCents);
    if (!chosen) return INVALID_BALANCE;
    const result = await MonthlyBillingPreviewService.confirmReceived(organizationId, userId,
        chosen.patientId, chosen.listedIds, chosen.appointmentIds, chosen.totalCents);
    if (result.success) revalidateSettlement();
    return result;
}

export async function settleMonthlyBalanceWithCredit(patientId: unknown, listedIds: unknown, appointmentIds: unknown, totalCents: unknown, replacesIds: unknown = []) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    const chosen = selection(patientId, listedIds, appointmentIds, totalCents);
    if (!chosen || !isIds(replacesIds, 0)) return INVALID_BALANCE;
    const result = await MonthlyBillingPreviewService.settleWithCredit(organizationId, userId,
        chosen.patientId, chosen.listedIds, chosen.appointmentIds, chosen.totalCents, replacesIds);
    if (result.success) revalidateSettlement();
    return result;
}

export async function issueMonthlyPixCharge(patientId: unknown, listedIds: unknown, appointmentIds: unknown, totalCents: unknown, replacesIds: unknown, expectedCredit: unknown = 0) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    const chosen = selection(patientId, listedIds, appointmentIds, totalCents);
    if (!chosen || !isIds(replacesIds, 0) || !Number.isSafeInteger(expectedCredit) || (expectedCredit as number) < 0
        || (expectedCredit as number) > chosen.totalCents) return INVALID_BALANCE;
    const result = await MonthlyBillingPreviewService.issuePixCharge(organizationId, userId,
        chosen.patientId, chosen.listedIds, chosen.appointmentIds, chosen.totalCents, replacesIds, expectedCredit as number);
    if (result.success) revalidatePath('/financeiro/saldos');
    return result;
}

export async function createMonthlyPixRequest(patientId: unknown, listedIds: unknown, appointmentIds: unknown, totalCents: unknown, profileId: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    const chosen = selection(patientId, listedIds, appointmentIds, totalCents);
    if (!chosen || typeof profileId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(profileId)) {
        return { success: false as const, error: 'Solicitação inválida. Atualize o relatório e tente novamente.' };
    }
    const result = await MonthlyBillingPreviewService.createBankPixRequest(organizationId, userId,
        chosen.patientId, chosen.listedIds, chosen.appointmentIds, chosen.totalCents, profileId);
    if (result.success) revalidatePath('/financeiro/saldos');
    return result;
}

export async function resolveBillingReview(reviewId: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (!isId(reviewId) || !await MonthlyBillingPreviewService.resolveReview(organizationId, userId, reviewId)) {
        return { success: false as const, error: 'Não foi possível concluir a revisão. Atualize a lista.' };
    }
    revalidatePath('/financeiro/saldos');
    return { success: true as const };
}

export async function registerMonthlyPixCode(requestId: unknown, payload: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof requestId !== 'string' || !ID.test(requestId) || typeof payload !== 'string' || payload.length > 512) {
        return { success: false as const, error: 'Código inválido ou acima do limite de 512 caracteres.' };
    }
    const result = await MonthlyBillingPreviewService.registerBankPixCode(organizationId, userId, requestId, payload);
    if (result.success) revalidatePath('/financeiro/saldos');
    return result;
}

export async function cancelMonthlyPixRequest(requestId: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof requestId !== 'string' || !ID.test(requestId)) return { success: false as const, error: 'Solicitação inválida.' };
    const cancelled = await MonthlyBillingPreviewService.cancelBankPixRequest(organizationId, userId, requestId);
    if (!cancelled) return { success: false as const, error: 'A solicitação não está aberta ou já tem um código registrado.' };
    revalidatePath('/financeiro/saldos');
    return { success: true as const };
}

export async function confirmMonthlyPixChargeReceived(chargeId: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (!isId(chargeId)) return { success: false as const, error: 'Pix inválido. Atualize o relatório e tente novamente.' };
    const result = await MonthlyBillingPreviewService.confirmPixChargeReceived(organizationId, userId, chargeId);
    if (!result.success) return { success: false as const, error: 'Não foi possível confirmar este Pix. Confira se o crédito integral consta no banco e atualize o relatório.' };
    revalidateSettlement();
    return result;
}

/** Sends only after a finance/admin user explicitly confirms the WhatsApp dialog. */
export async function sendMonthlyPixChargeWhatsApp(chargeId: unknown, contactAuthorized: unknown, checkedConversation: unknown = false) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof chargeId !== 'string' || !ID.test(chargeId)) {
        return { ok: false as const, message: 'Cobrança inválida. Atualize as cobranças.' };
    }
    if (contactAuthorized !== true) {
        return { ok: false as const, message: 'Confirme o número e a autorização do contato antes do envio.' };
    }
    try {
        const result = await WhatsAppService.sendPixCharge(organizationId, userId, chargeId, true, checkedConversation === true);
        if (result.ok && result.mode === 'crm') {
            revalidatePath('/financeiro/saldos');
            revalidatePath('/atendimento');
        }
        return result;
    } catch {
        return { ok: false as const, message: 'Não foi possível enviar a cobrança pelo WhatsApp.' };
    }
}

export async function confirmMonthlyPixManualDelivery(chargeId: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof chargeId !== 'string' || !ID.test(chargeId)) return { success: false as const, error: 'Cobrança inválida.' };
    const result = await WhatsAppService.confirmManualPixDelivery(organizationId, userId, chargeId);
    if (!result) return { success: false as const, error: 'Não foi possível registrar o envio manual. Confira a solicitação.' };
    revalidatePath('/financeiro/saldos');
    return { success: true as const };
}

export async function cancelMonthlyPixManualDelivery(chargeId: unknown) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof chargeId !== 'string' || !ID.test(chargeId)) return { success: false as const, error: 'Cobrança inválida.' };
    const result = await WhatsAppService.cancelManualPixDelivery(organizationId, userId, chargeId);
    if (!result) return { success: false as const, error: 'Não foi possível registrar que a mensagem não foi enviada. Atualize a cobrança.' };
    revalidatePath('/financeiro/saldos');
    return { success: true as const };
}
