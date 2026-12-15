import { resolveLeadFunnel } from '@/config/lead-funnel';
import { resolveWorkspace, WORKSPACE_SETTINGS_KEY } from '@/config/workspace';
import { createAdminClient } from '@/lib/supabase/admin';

const LEAD_FUNNEL_SETTINGS_KEY = 'lead_funnel';

/** Raw clinical text and audio cannot be reliably de-identified in this app yet. */
export const CLINICAL_AI_PRIVACY_BLOCK = 'Por proteção de dados de saúde, esta organização não envia conversas, áudio ou texto livre para IA externa até existir uma etapa de desidentificação verificável.';

export async function blocksExternalAiForOrganization(organizationId: string): Promise<boolean> {
    const db = createAdminClient();
    const { data, error } = await db.from('app_settings').select('key,value')
        .eq('organization_id', organizationId).in('key', [WORKSPACE_SETTINGS_KEY, LEAD_FUNNEL_SETTINGS_KEY]);
    // Fail closed if vertical settings cannot be read: a missing policy check
    // must never cause patient conversation or audio to reach an external model.
    if (error || !Array.isArray(data)) return true;
    const settings = new Map((data as { key: string; value: unknown }[]).map((row) => [row.key, row.value]));
    const funnel = resolveLeadFunnel(settings.get(LEAD_FUNNEL_SETTINGS_KEY));
    return funnel.preset === 'psychology_clinic'
        || resolveWorkspace(settings.get(WORKSPACE_SETTINGS_KEY), funnel.preset).layout === 'care';
}
