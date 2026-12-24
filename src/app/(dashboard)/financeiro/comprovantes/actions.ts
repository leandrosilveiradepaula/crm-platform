'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { recordFinancialAudit } from '@/lib/financial-audit';
import { PixReceiptService } from '@/services/PixReceiptService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getMonthlyPixReceiptUrl(proofId: unknown) {
    const { organizationId } = await requirePermission('billing:confirm');
    if (typeof proofId !== 'string' || !UUID.test(proofId)) throw new Error('Comprovante inválido.');
    const url = await PixReceiptService.fileUrl(organizationId, proofId);
    if (!url) throw new Error('O arquivo do comprovante não está disponível.');
    return url;
}

export async function extractMonthlyPixReceipt(proofId: unknown, confirmedExternalProcessing: unknown) {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    if (typeof proofId !== 'string' || !UUID.test(proofId)) {
        return { ok: false as const, message: 'Comprovante inválido.' };
    }
    if (confirmedExternalProcessing !== true) {
        return { ok: false as const, message: 'Confirme antes de enviar a imagem ao provedor de IA configurado.' };
    }
    try {
        const result = await PixReceiptService.extract(organizationId, userId, proofId);
        if (result.ok) { await recordFinancialAudit(context, 'receipt.extract', proofId); revalidatePath('/financeiro/comprovantes'); }
        return result;
    } catch {
        return { ok: false as const, message: 'Não foi possível ler o comprovante. Confira-o manualmente.' };
    }
}
