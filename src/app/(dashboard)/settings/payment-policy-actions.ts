'use server';

import { revalidatePath } from 'next/cache';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { requirePermission } from '@/lib/server-authorization';
import { planRuleError } from '@/config/payment-plan';
import { PaymentPolicyService, type PaymentPolicyInput } from '@/services/PaymentPolicyService';

export async function getPaymentPolicies() {
    const { organizationId } = await requirePermission('settings:manage_organization');
    const [state, counts] = await Promise.all([PaymentPolicyService.state(organizationId), PaymentPolicyService.counts(organizationId)]);
    return { ...state, counts };
}

export async function previewPaymentPolicyConversion() {
    const { organizationId, userId } = await requirePermission('settings:manage_organization');
    return PaymentPolicyService.preview(organizationId, userId);
}

export async function activatePaymentPolicies(expected: Record<string, number>) {
    const { organizationId, userId } = await requireAuditedAdminAction('payment.save');
    await PaymentPolicyService.activate(organizationId, userId, expected);
    revalidatePath('/settings'); revalidatePath('/financeiro/saldos');
}

export async function savePaymentPolicy(value: PaymentPolicyInput) {
    const { organizationId, userId } = await requireAuditedAdminAction('payment.save');
    const invalid = planRuleError(value);
    if (invalid) throw new Error(invalid);
    await PaymentPolicyService.save(organizationId, userId, value);
    revalidatePath('/settings');
}

export async function assignPaymentPolicy(leadId: string, policyId: string) {
    const { organizationId, userId } = await requirePermission('billing:confirm');
    if (typeof policyId !== 'string' || !policyId) throw new Error('Escolha um plano.');
    await PaymentPolicyService.assign(organizationId, userId, leadId, policyId);
    revalidatePath('/financeiro/saldos'); revalidatePath('/leads'); revalidatePath('/atendimento');
}

export async function getPatientPaymentPolicy(leadId: string) {
    const { organizationId } = await requirePermission('leads:edit').catch(() => requirePermission('leads:view_all')).catch(() => requirePermission('billing:view'));
    const [patient, canAssign] = await Promise.all([
        PaymentPolicyService.patientPlan(organizationId, leadId),
        requirePermission('billing:confirm').then(() => true).catch(() => false),
    ]);
    return { ...patient, canAssign };
}
