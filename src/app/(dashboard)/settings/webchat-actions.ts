'use server';

import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { WebChatService } from '@/services/WebChatService';
import type { WebChatSettings } from '../../../config/webchat';

type Result<T> = { success: true; value: T } | { success: false; error: string };

/** Configurações → Canais → Chat do site. Same people who manage the WhatsApp connection. */
export async function getWebChatSettings(): Promise<WebChatSettings> {
    const { organizationId } = await requirePermission('integrations:manage');
    return WebChatService.settings(organizationId);
}

/** Saves the chat; `newKey` replaces the public key (the old embed code stops working). Audited. */
export async function saveWebChatSettings(input: unknown, newKey = false): Promise<Result<WebChatSettings>> {
    const { organizationId } = await requireAuditedAdminAction('channels.webchat.manage');
    try {
        return { success: true, value: await WebChatService.saveSettings(organizationId, input, { newKey: newKey === true }) };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Não foi possível salvar o chat do site.' };
    }
}
