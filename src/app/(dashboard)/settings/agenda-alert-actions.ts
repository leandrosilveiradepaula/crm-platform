'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { AgendaAlertService } from '@/services/AgendaAlertService';
import { publicBaseUrl } from '@/services/PatientSurveyService';
import { cronJobSql, type AgendaAlertSettings } from '../../../config/agenda-alerts';

export interface AgendaAlertSettingsView {
    settings: AgendaAlertSettings;
    /** Push keys ready on the server (CRM_SECRETS_KEY set). */
    ready: boolean;
    trigger: { hasToken: boolean; lastCheck: string | null };
}

/** Configurações → Alertas: what the professionals' phones get and the texts of each alert. */
export async function getAgendaAlertSettings(): Promise<AgendaAlertSettingsView> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    const [settings, publicKey, trigger] = await Promise.all([
        AgendaAlertService.settings(organizationId), AgendaAlertService.publicKey(), AgendaAlertService.triggerStatus(organizationId),
    ]);
    return { settings, ready: Boolean(publicKey), trigger };
}

export async function saveAgendaAlertSettings(input: unknown): Promise<{ success: true; value: AgendaAlertSettings } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('agenda_alerts.save');
    return AgendaAlertService.saveSettings(organizationId, input);
}

/** A new code for the frequent check and the SQL that schedules it in the clinic's database (shown once; the old code stops working). */
export async function createAgendaAlertTrigger(everyMinutes: number): Promise<{ success: true; sql: string } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('agenda_alerts.trigger');
    try {
        const token = await AgendaAlertService.newTriggerToken(organizationId);
        return { success: true, sql: cronJobSql(`${publicBaseUrl()}/api/cron/agenda-alerts`, token, everyMinutes) };
    } catch {
        return { success: false, error: 'Não foi possível criar o código.' };
    }
}
