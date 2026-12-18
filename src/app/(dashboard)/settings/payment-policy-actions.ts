'use server';

import { revalidatePath } from 'next/cache';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { requirePermission } from '@/lib/server-authorization';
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
    await PaymentPolicyService.save(organizationId, userId, value);
    revalidatePath('/settings');
}

export async function assignPaymentPolicy(leadId: string, policyId: string | null) {
    const { organizationId, userId } = await requirePermission('leads:edit');
    await PaymentPolicyService.assign(organizationId, userId, leadId, policyId);
    revalidatePath('/financeiro/saldos'); revalidatePath('/leads'); revalidatePath('/atendimento');
}

export async function getPatientPaymentPolicy(leadId: string) {
    const { organizationId } = await requirePermission('leads:edit');
    return PaymentPolicyService.patient(organizationId, leadId);
}
