'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { PixReceiptService } from '@/services/PixReceiptService';
import { AlertService } from '@/services/AlertService';
import { EvolutionService } from '@/services/EvolutionService';
import { WhatsAppService } from '@/services/WhatsAppService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Salvar como comprovante" in a conversation: for a photo or PDF the CRM did not recognize by
 * itself. Recepção may send it to Finance; seeing the file stays with Finance.
 */
export async function saveMessageAsPixReceipt(conversationId: unknown, messageId: unknown) {
    const { organizationId } = await requirePermission('leads:edit');
    if (typeof conversationId !== 'string' || !UUID.test(conversationId) || typeof messageId !== 'string' || !UUID.test(messageId)) {
        return { success: false as const, error: 'Mensagem inválida.' };
    }
    try {
        const saved = await PixReceiptService.captureFromMessage(organizationId, conversationId, messageId,
            (channel, mediaId) => () => channel === 'whatsapp_evolution'
                ? EvolutionService.downloadMedia(organizationId, mediaId, 8 * 1024 * 1024)
                : WhatsAppService.downloadMedia(organizationId, mediaId, 8 * 1024 * 1024));
        await AlertService.tryRaise(organizationId, 'pix_receipt', { ref: saved.proofId, leadId: saved.patientId, conversationId });
        revalidatePath('/financeiro/comprovantes');
        return { success: true as const, stored: saved.stored };
    } catch (error) {
        const known = error instanceof Error && /^(Mensagem|Ligue a conversa|Esta mensagem)/.test(error.message);
        return { success: false as const, error: known ? (error as Error).message : 'Não foi possível salvar o comprovante.' };
    }
}
