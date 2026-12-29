'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { AlertRuleService } from '@/services/AlertRuleService';
import type { AlertRule } from '../../../config/alert-rules';

/** Configurações → Regras de alerta: the administrator's rules (a trigger, a number, who is told). */
export async function listAlertRules(): Promise<AlertRule[]> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return AlertRuleService.list(organizationId);
}

/** "Quantos pacientes seriam avisados hoje": only a number, nothing is created. */
export async function previewAlertRule(input: unknown): Promise<{ success: true; count: number } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return AlertRuleService.preview(organizationId, input);
}

/** Creates (no id) or changes a rule. The organization and the author come from the session, never from the browser. */
export async function saveAlertRule(input: unknown): Promise<{ success: true; id: string } | { success: false; error: string }> {
    const { organizationId, userId } = await requireAuditedAdminAction('alert_rules.save');
    return AlertRuleService.save(organizationId, userId, input);
}

export async function deleteAlertRule(id: string): Promise<{ success: true } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('alert_rules.delete');
    const removed = await AlertRuleService.remove(organizationId, id).catch(() => null);
    if (removed === null) return { success: false, error: 'Não foi possível excluir a regra.' };
    return removed ? { success: true } : { success: false, error: 'Regra não encontrada.' };
}
