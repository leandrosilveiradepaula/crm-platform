'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { AlertService } from '@/services/AlertService';
import type { AlertCenterSettings } from '../../../config/alert-center';

/** Configurações → Alertas no celular: quiet hours, escalation times and retention of the alert center. */
export async function getAlertCenterSettings(): Promise<AlertCenterSettings> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return AlertService.settings(organizationId);
}

export async function saveAlertCenterSettings(input: unknown): Promise<{ success: true; value: AlertCenterSettings } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('alert_center.save');
    return AlertService.saveSettings(organizationId, input);
}
