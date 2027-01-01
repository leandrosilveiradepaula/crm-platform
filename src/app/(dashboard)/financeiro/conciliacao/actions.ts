'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { financialAuditBlock, recordFinancialAudit } from '@/lib/financial-audit';
import {
    PIX_OFX_MAX_FILE_BYTES, PixBankStatementService, type PixOfxConfirmFailure, type PixOfxMatchResult, type PixOfxUnlinkFailure,
} from '@/services/PixBankStatementService';
import { MonthlyBillingPreviewService, type RebuildResult } from '@/services/MonthlyBillingPreviewService';
import { PixProofAlertService } from '@/services/PixProofAlertService';

const PAGE = '/financeiro/conciliacao';

const MESSAGES: Record<string, string> = {
    PIX_OFX_MIGRATION_REQUIRED: 'A atualização do banco de dados para extratos OFX ainda não foi aplicada.',
    PIX_OFX_INVALID_ACCOUNT: 'Informe o banco e um apelido para a conta, com até 80 caracteres.',
    PIX_OFX_DUPLICATE_ACCOUNT: 'Já existe uma conta com esse banco e apelido.',
    PIX_OFX_ACCOUNT_NOT_AVAILABLE: 'A conta não está ativa ou não pertence à sua organização.',
    PIX_OFX_ACTOR_NOT_AVAILABLE: 'Seu usuário não pode registrar esta operação.',
    PIX_OFX_FILE_IN_OTHER_ACCOUNT: 'Este arquivo já foi importado em outra conta. Confira de qual conta é o extrato.',
    PIX_OFX_INVALID_FILENAME: 'Use um arquivo com extensão .ofx ou .qfx.',
    PIX_OFX_INVALID_SIZE: 'O arquivo deve ter conteúdo e no máximo 2 MB.',
    PIX_OFX_INVALID_FORMAT: 'Este arquivo não parece ser um extrato OFX válido.',
    PIX_OFX_CURRENCY_UNKNOWN: 'O arquivo não informa a moeda. Não é possível comparar valores sem confirmar que estão em reais.',
    PIX_OFX_UNSUPPORTED_CURRENCY: 'O extrato não está em reais (BRL).',
    PIX_OFX_MULTIPLE_STATEMENTS: 'O arquivo contém mais de um extrato. Exporte um arquivo por conta.',
    PIX_OFX_TOO_MANY_TRANSACTIONS: 'O arquivo tem mais de 500 lançamentos. Exporte um período menor.',
    PIX_OFX_NO_TRANSACTIONS: 'Não há lançamentos OFX neste arquivo.',
};

const CONFIRM_MESSAGES: Record<PixOfxConfirmFailure, string> = {
    matched: 'Este crédito já foi usado em uma cobrança.',
    account_inactive: 'A conta deste crédito está desativada.',
    same_fitid: 'Outro crédito com o mesmo identificador do banco já foi conciliado. Confira no extrato antes de registrar.',
    other_account: 'Um crédito igual já foi conciliado em outra conta. Confira se o extrato foi importado na conta certa.',
    day_amount_limit: 'Todos os créditos desse dia e valor já foram conciliados. Se houver outro no banco, importe um extrato que contenha o dia inteiro.',
    review_required: 'Este crédito tem um alerta que precisa da sua conferência. Atualize a tela e confira antes de confirmar.',
    before_charge: 'O crédito é anterior à cobrança. Ele só vale se chegou até 30 dias antes e você marcar que conferiu.',
    amount_mismatch: 'O valor do crédito não é igual ao saldo restante da cobrança. Confira o extrato e os recebimentos parciais já registrados.',
    not_partial: 'O crédito não é menor que o saldo restante da cobrança.',
    charge_not_open: 'Esta cobrança não está mais em aberto. Atualize o relatório.',
    sale_not_open: 'Este pacote não está mais aguardando pagamento. Atualize a tela.',
    not_found: 'Crédito ou cobrança não encontrados. Atualize a tela.',
    unavailable: 'Não foi possível registrar a conciliação. Confira o crédito no banco e atualize o relatório.',
};

const UNLINK_MESSAGES: Record<PixOfxUnlinkFailure, string> = {
    invalid: 'Escreva o motivo, com 3 a 200 caracteres.',
    final_first: 'A cobrança já foi quitada com outro crédito. Desfaça primeiro o último recebimento dela.',
    not_allowed: 'Este vínculo não pode ser desfeito: a cobrança já tem devolução, crédito, revisão ou código substituído. Trate na Revisão financeira.',
    not_linked: 'Este crédito não está vinculado a uma cobrança. Atualize a tela.',
    not_found: 'Crédito não encontrado. Atualize a tela.',
    unavailable: 'Não foi possível desfazer o vínculo. Atualize a tela e tente novamente.',
};

function failure(error: unknown, fallback: string) {
    return { success: false, message: (error instanceof Error && MESSAGES[error.message]) || fallback };
}

export async function createPixBankAccount(form: FormData): Promise<{ success: boolean; message: string }> {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    try {
        await PixBankStatementService.createAccount(organizationId, userId, {
            institution: form.get('institution'), accountLabel: form.get('accountLabel'),
        });
    } catch (error) {
        return failure(error, 'Não foi possível salvar a conta bancária.');
    }
    await recordFinancialAudit(context, 'ofx.account_create');
    revalidatePath(PAGE);
    return { success: true, message: 'Conta bancária adicionada.' };
}

export async function setPixBankAccountActive(accountId: unknown, active: unknown): Promise<{ success: boolean; message: string }> {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    try {
        if (!await PixBankStatementService.setAccountActive(organizationId, userId, accountId, active)) {
            return { success: false, message: 'Conta não encontrada. Atualize a tela.' };
        }
    } catch (error) {
        return failure(error, 'Não foi possível atualizar a conta.');
    }
    await recordFinancialAudit(context, 'ofx.account_toggle', String(accountId));
    revalidatePath(PAGE);
    return { success: true, message: active ? 'Conta reativada.' : 'Conta desativada. O histórico foi preservado.' };
}

export async function importPixBankStatement(form: FormData): Promise<{ success: boolean; message: string }> {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    const accountId = form.get('accountId');
    const file = form.get('statement');
    if (typeof accountId !== 'string' || !(file instanceof File)) {
        return { success: false, message: 'Escolha uma conta e um arquivo OFX.' };
    }
    // Checked before reading the bytes into memory; the service checks again.
    if (file.size < 1 || file.size > PIX_OFX_MAX_FILE_BYTES) {
        return { success: false, message: MESSAGES.PIX_OFX_INVALID_SIZE };
    }
    try {
        const result = await PixBankStatementService.importStatement(
            organizationId, userId, accountId, file.name, new Uint8Array(await file.arrayBuffer()),
        );
        await recordFinancialAudit(context, 'ofx.import', accountId);
        // Warns Finance about proofs this statement should have shown; never fails the import.
        const missing = await PixProofAlertService.check(organizationId, result.statementStartOn, result.statementEndOn);
        revalidatePath(PAGE);
        return {
            success: true,
            message: (result.duplicate
                ? 'Este arquivo já tinha sido importado nesta conta. Nada foi duplicado.'
                : `Extrato importado: ${result.newCreditCount} crédito(s) novo(s) de ${result.creditCount} no arquivo. O arquivo não é armazenado.`
                    + (result.reusedFitIdCount
                        ? ` Atenção: ${result.reusedFitIdCount} crédito(s) repetiam o identificador do banco com dados diferentes e foram lidos sem ele; confira no banco.`
                        : ''))
                + (missing ? ` Há ${missing} comprovante(s) deste período sem crédito no extrato: veja os avisos.` : ''),
        };
    } catch (error) {
        return failure(error, 'Não foi possível importar o extrato. Nenhum lançamento foi gravado.');
    }
}

/** The audit row is written first: a credit is never matched to a charge without its record. */
const OFX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function matched(run: () => Promise<PixOfxMatchResult>, context: { organizationId: string; userId: string }, action: 'ofx.confirm' | 'ofx.partial', chargeId: unknown) {
    // A malformed id is refused before anything is written, so the log holds real attempts only.
    if (typeof chargeId !== 'string' || !OFX_ID.test(chargeId)) return { success: false as const, error: CONFIRM_MESSAGES.not_found };
    const blocked = await financialAuditBlock(context, action, chargeId);
    if (blocked) return blocked;
    const since = Date.now();
    const result = await run();
    if (!result.ok) return { success: false as const, error: CONFIRM_MESSAGES[result.reason] };
    // Paying a replaced code leaves what is still owed to be charged again.
    const charges: RebuildResult = await MonthlyBillingPreviewService.rebuildReplaced(context.organizationId, since);
    revalidateSettlement();
    return { success: true as const, ...(charges.rebuilt || charges.pending || charges.unavailable ? { charges } : {}) };
}

function revalidateSettlement() {
    revalidatePath('/financeiro/saldos');
    revalidatePath(PAGE);
    revalidatePath('/financeiro/revisao');
    revalidatePath('/agenda');
}

export async function confirmMonthlyPixChargeFromOfx(chargeId: unknown, creditId: unknown, acknowledged: unknown = []) {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    return matched(() => PixBankStatementService.confirmCredit(organizationId, userId, creditId, chargeId, acknowledged), context, 'ofx.confirm', chargeId);
}

export async function unlinkPixOfxCredit(creditId: unknown, reason: unknown) {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    if (typeof creditId !== 'string' || !OFX_ID.test(creditId)) return { success: false as const, error: UNLINK_MESSAGES.not_found };
    const blocked = await financialAuditBlock(context, 'ofx.unlink', creditId);
    if (blocked) return blocked;
    const result = await PixBankStatementService.unlink(organizationId, userId, creditId, reason);
    if (!result.ok) return { success: false as const, error: UNLINK_MESSAGES[result.reason] };
    revalidateSettlement();
    return { success: true as const };
}

export async function recordPartialPixFromOfx(chargeId: unknown, creditId: unknown, acknowledged: unknown = []) {
    const context = await requirePermission('billing:confirm');
    const { organizationId, userId } = context;
    return matched(() => PixBankStatementService.recordPartialOrRemainder(organizationId, userId, creditId, chargeId, acknowledged), context, 'ofx.partial', chargeId);
}
