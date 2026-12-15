'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { PixBankStatementService } from '@/services/PixBankStatementService';

function accountErrorMessage(error: unknown): string {
    const code = error instanceof Error ? error.message : '';
    if (code === 'PIX_OFX_MIGRATION_REQUIRED') return 'A migration do OFX ainda não foi aplicada ao banco.';
    if (code === 'PIX_OFX_INVALID_ACCOUNT') return 'Informe o banco e um apelido para esta conta.';
    if (code === 'PIX_OFX_DUPLICATE_ACCOUNT') return 'Já existe uma conta com esse banco e apelido.';
    return 'Não foi possível salvar a conta bancária.';
}

export async function createPixBankAccount(form: FormData): Promise<{ success: boolean; message: string }> {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    try {
        await PixBankStatementService.createAccount(organizationId, userId, {
            institution: form.get('institution'), accountLabel: form.get('accountLabel'),
        });
        revalidatePath('/financeiro/conciliacao');
        return { success: true, message: 'Conta bancária adicionada.' };
    } catch (error) {
        return { success: false, message: accountErrorMessage(error) };
    }
}

export async function setPixBankAccountActive(accountId: string, active: boolean): Promise<{ success: boolean; message?: string }> {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    try {
        const updated = await PixBankStatementService.setAccountActive(organizationId, userId, accountId, active);
        if (!updated) return { success: false, message: 'Conta não encontrada. Atualize a tela.' };
        revalidatePath('/financeiro/conciliacao');
        return { success: true };
    } catch (error) {
        return { success: false, message: accountErrorMessage(error) };
    }
}

export async function importPixBankStatement(form: FormData): Promise<{
    success: boolean; message: string; duplicate?: boolean; importId?: string; creditCount?: number;
}> {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    const accountId = form.get('accountId');
    const file = form.get('statement');
    if (typeof accountId !== 'string' || !(file instanceof File)) {
        return { success: false, message: 'Escolha uma conta e um arquivo OFX.' };
    }
    if (file.size < 1 || file.size > 2 * 1024 * 1024) {
        return { success: false, message: 'O arquivo deve ter entre 1 byte e 2 MB.' };
    }
    try {
        const result = await PixBankStatementService.importStatement(
            organizationId, userId, accountId, file.name, new Uint8Array(await file.arrayBuffer()),
        );
        revalidatePath('/financeiro/conciliacao');
        return {
            success: true,
            message: result.duplicate
                ? 'Este mesmo arquivo já foi importado para essa conta.'
                : 'Extrato OFX armazenado em área privada. Revise as sugestões antes de confirmar pagamentos.',
            duplicate: result.duplicate, importId: result.importId, creditCount: result.creditCount,
        };
    } catch (error) {
        const code = error instanceof Error ? error.message : '';
        const messages: Record<string, string> = {
            PIX_OFX_MIGRATION_REQUIRED: 'A migration do OFX ainda não foi aplicada ao banco.',
            PIX_OFX_INVALID_FILE: 'O arquivo OFX é inválido ou excede 2 MB.',
            PIX_OFX_INVALID_FILENAME: 'Use um arquivo com extensão .ofx ou .qfx.',
            PIX_OFX_INVALID_FORMAT: 'Este arquivo não parece ser um extrato OFX válido.',
            PIX_OFX_CURRENCY_UNKNOWN: 'O arquivo não informa a moeda. Não vou comparar os valores sem confirmar reais.',
            PIX_OFX_UNSUPPORTED_CURRENCY: 'O extrato não está em reais (BRL). Não vou comparar esses valores com cobranças Pix.',
            PIX_OFX_MULTIPLE_STATEMENTS: 'O arquivo contém mais de um extrato. Exporte um arquivo por conta bancária.',
            PIX_OFX_TOO_MANY_TRANSACTIONS: 'O arquivo tem mais de 500 lançamentos. Exporte um período menor.',
            PIX_OFX_NO_TRANSACTIONS: 'Não encontrei lançamentos OFX neste arquivo.',
            PIX_OFX_ACCOUNT_NOT_AVAILABLE: 'A conta não está ativa ou não pertence à sua organização.',
            PIX_OFX_PRIVATE_FILE_STORE_FAILED: 'Não foi possível guardar o extrato privado. Nenhum lançamento foi importado.',
        };
        return { success: false, message: messages[code] ?? 'Não foi possível importar o extrato OFX.' };
    }
}

export async function getPixOfxFileUrl(importId: string): Promise<{ success: boolean; url?: string; message?: string }> {
    const { organizationId } = await requirePermission('billing:confirm');
    try {
        const url = await PixBankStatementService.fileUrl(organizationId, importId);
        return url ? { success: true, url } : { success: false, message: 'O arquivo não está disponível. Atualize a lista de extratos.' };
    } catch {
        return { success: false, message: 'Não foi possível abrir o extrato privado.' };
    }
}

export async function confirmMonthlyPixChargeFromOfx(chargeId: string, transactionId: string): Promise<{ success: boolean; error?: string }> {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    try {
        const confirmed = await PixBankStatementService.confirmTransaction(organizationId, userId, transactionId, chargeId);
        if (!confirmed) return { success: false, error: 'Não foi possível registrar a conciliação. Confira o crédito integral e atualize a tela.' };
        revalidatePath('/financeiro/saldos');
        revalidatePath('/financeiro/conciliacao');
        revalidatePath('/financeiro/revisao');
        revalidatePath('/agenda');
        return { success: true };
    } catch {
        return { success: false, error: 'Não foi possível registrar a conciliação. Confira o crédito integral e atualize a tela.' };
    }
}
