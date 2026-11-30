'use server';

import { revalidatePath } from 'next/cache';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission } from '@/lib/server-authorization';
import { InboxService } from '@/services/InboxService';
import { INBOX_SLA_SETTINGS_KEY, sanitizeInboxSla, type InboxSlaSettings } from '../../../config/service-inbox';

/** Settings → Canais: how long a contact may wait for the team before the conversation is late. */
export async function saveInboxSla(input: unknown): Promise<{ success: true; value: InboxSlaSettings } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('service_inbox.save');
    const value = sanitizeInboxSla(input);
    const supabase = createAdminClient();
    const { error } = await supabase.from('app_settings').upsert({
        key: INBOX_SLA_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
    }, { onConflict: 'organization_id,key' });
    if (error) return { success: false, error: 'Não foi possível salvar o prazo.' };
    revalidatePath('/atendimento');
    revalidatePath('/settings');
    return { success: true, value };
}

export async function getInboxSla(): Promise<InboxSlaSettings> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return InboxService.slaSettings(organizationId);
}
