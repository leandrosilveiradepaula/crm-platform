'use server';

import { revalidatePath } from 'next/cache';
import { financialAuditBlock, requireFinancialAudit } from '@/lib/financial-audit';
import { requirePermission } from '@/lib/server-authorization';
import type { PackageCatalogItem } from '@/config/patient-packages';
import { PatientPackageService, type PackageSale, type SendPackagePixResult } from '@/services/PatientPackageService';
import type { PixOfxConfirmFailure } from '@/services/PixBankStatementService';

export type { SendPackagePixResult };
type Result<T = object> = ({ success: true } & T) | { success: false; error: string };
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: unknown, fallback: string): { success: false; error: string } =>
    ({ success: false, error: error instanceof Error && error.message && !/^[A-Z_]+$/.test(error.message) ? error.message : fallback });

const CONFIRM_MESSAGES: Record<PixOfxConfirmFailure, string> = {
    matched: 'Este crédito já foi usado em uma cobrança ou em outro pacote.',
    account_inactive: 'A conta deste crédito está desativada.',
    same_fitid: 'Outro crédito com o mesmo identificador do banco já foi usado. Confira no extrato antes de registrar.',
    other_account: 'Um crédito igual já foi usado em outra conta. Confira se o extrato foi importado na conta certa.',
    day_amount_limit: 'Todos os créditos desse dia e valor já foram usados. Se houver outro no banco, importe um extrato que contenha o dia inteiro.',
    review_required: 'Este crédito tem um alerta que precisa da sua conferência. Atualize a tela e confira antes de confirmar.',
    before_charge: 'O crédito é anterior à venda do pacote. Só vale um crédito que chegou no dia da venda ou depois.',
    amount_mismatch: 'O valor do crédito não é igual ao valor do pacote. Confira o extrato.',
    not_partial: 'O crédito não corresponde ao pacote.',
    charge_not_open: 'Este pacote não está mais aguardando pagamento. Atualize a tela.',
    sale_not_open: 'Este pacote não está mais aguardando pagamento. Atualize a tela.',
    not_found: 'Crédito ou pacote não encontrados. Atualize a tela.',
    unavailable: 'Não foi possível confirmar o pagamento. Confira o crédito no banco e atualize a tela.',
};

function refresh() {
    revalidatePath('/financeiro/pacotes');
    revalidatePath('/financeiro/conciliacao');
    revalidatePath('/financeiro/saldos');
}

/** The packages of one patient, for the record. Reading needs the financial view. */
export async function listPatientPackages(patientId: string): Promise<Result<{ sales: PackageSale[] }>> {
    try {
        const { organizationId } = await requirePermission('billing:view');
        return { success: true, sales: await PatientPackageService.forPatient(organizationId, patientId) };
    } catch (error) {
        return fail(error, 'Não foi possível carregar os pacotes do paciente.');
    }
}

/** Sells a package. Admin and finance only; the audit row is written first. */
export async function sellPackage(patientId: string, label: string, amount: string): Promise<Result<{ sale: PackageSale }>> {
    try {
        const context = await requirePermission('billing:confirm');
        if (typeof patientId !== 'string' || !ID.test(patientId)) return { success: false, error: 'Paciente não encontrado.' };
        await requireFinancialAudit(context, 'package.sell', patientId);
        const sale = await PatientPackageService.create(context.organizationId, context.userId, patientId, { label, amount });
        refresh();
        return { success: true, sale };
    } catch (error) {
        return fail(error, 'Não foi possível vender o pacote.');
    }
}

/** A bank statement credit paid this package: the amount becomes credit of the patient. */
export async function confirmPackagePayment(saleId: string, creditId: string, acknowledged: string[] = []): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        if (typeof saleId !== 'string' || !ID.test(saleId) || typeof creditId !== 'string' || !ID.test(creditId)) {
            return { success: false, error: CONFIRM_MESSAGES.not_found };
        }
        const blocked = await financialAuditBlock(context, 'package.confirm', saleId);
        if (blocked) return blocked;
        const result = await PatientPackageService.confirm(context.organizationId, context.userId, saleId, creditId, acknowledged);
        if (!result.ok) return { success: false, error: CONFIRM_MESSAGES[result.reason] };
        refresh();
        return { success: true };
    } catch (error) {
        return fail(error, CONFIRM_MESSAGES.unavailable);
    }
}

export async function cancelPackage(saleId: string): Promise<Result> {
    try {
        const context = await requirePermission('billing:confirm');
        if (typeof saleId !== 'string' || !ID.test(saleId)) return { success: false, error: 'Pacote não encontrado.' };
        await requireFinancialAudit(context, 'package.cancel', saleId);
        if (!await PatientPackageService.cancel(context.organizationId, context.userId, saleId)) {
            return { success: false, error: 'Este pacote não está mais aguardando pagamento. Atualize a tela.' };
        }
        refresh();
        return { success: true };
    } catch (error) {
        return fail(error, 'Não foi possível cancelar o pacote.');
    }
}

/** The catalog that fills in the sale form. Reading needs the financial view. */
export async function getPackageCatalog(): Promise<Result<{ items: PackageCatalogItem[] }>> {
    try {
        const { organizationId } = await requirePermission('billing:view');
        return { success: true, items: await PatientPackageService.catalog(organizationId) };
    } catch (error) {
        return fail(error, 'Não foi possível carregar o catálogo de pacotes.');
    }
}

/** Replaces the catalog. Admin and finance only; the audit row is written first. */
export async function savePackageCatalog(items: Array<{ label: string; amount: string }>): Promise<Result<{ items: PackageCatalogItem[] }>> {
    try {
        const context = await requirePermission('billing:confirm');
        await requireFinancialAudit(context, 'package.catalog_save');
        const saved = await PatientPackageService.saveCatalog(context.organizationId, items);
        refresh();
        return { success: true, items: saved };
    } catch (error) {
        return fail(error, 'Não foi possível salvar o catálogo de pacotes.');
    }
}

/** Sends the Pix of a package waiting for payment to who is billed. Nothing is sent without a person asking. */
export async function sendPackagePix(saleId: string): Promise<SendPackagePixResult> {
    const context = await requirePermission('billing:confirm');
    if (typeof saleId !== 'string' || !ID.test(saleId)) return { ok: false, message: 'Pacote não encontrado.' };
    const blocked = await financialAuditBlock(context, 'package.send_whatsapp', saleId);
    if (blocked) return { ok: false, message: blocked.error };
    try {
        return await PatientPackageService.sendPix(context.organizationId, context.userId, saleId);
    } catch {
        return { ok: false, message: 'Não foi possível enviar o Pix do pacote.' };
    }
}
