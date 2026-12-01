import { SettingsClientPage } from './client-page';
import { getWhatsAppConnection } from './channel-actions';
import { getSchedulingSettings } from './scheduling-actions';
import { getInboxSla } from './inbox-actions';
import { getLeadFunnelSettings, getOrgSettings, getPipelineStages, getServiceAgentDocuments, getServiceAgentLlm, getServiceAgentSettings, getVocabularySettings, getWorkspaceSettings } from './actions';
import { DEFAULT_WORKSPACE } from '@/config/workspace';
import { sanitizeLeadFunnelSettings } from '@/config/lead-funnel';
import { sanitizeVocabularySettings } from '@/config/vocabulary';
import { sanitizeServiceAgentSettings } from '@/config/service-agent';

export const metadata = {
    title: 'Configurações',
};

export default async function SettingsPage({ searchParams }: { searchParams?: Promise<{ tab?: string | string[] }> }) {
    const tab = (await searchParams)?.tab;
    const [orgSettings, initialStages, initialVocabulary, initialLeadFunnel, initialServiceAgent, initialAgentDocuments, initialAgentLlm, initialWhatsApp, initialScheduling, initialSla, initialWorkspace] = await Promise.all([
        getOrgSettings().catch(() => ({ name: '', support_email: '' })),
        getPipelineStages().catch(() => []),
        getVocabularySettings().catch(() => sanitizeVocabularySettings(null)),
        getLeadFunnelSettings().catch(() => sanitizeLeadFunnelSettings(null)),
        getServiceAgentSettings().catch(() => sanitizeServiceAgentSettings(null)),
        getServiceAgentDocuments().catch(() => []),
        getServiceAgentLlm().catch(() => null),
        getWhatsAppConnection().catch(() => null),
        getSchedulingSettings().catch(() => null),
        getInboxSla().catch(() => null),
        getWorkspaceSettings().catch(() => DEFAULT_WORKSPACE),
    ]);

    return <SettingsClientPage initialOrgSettings={orgSettings} initialStages={initialStages} initialVocabulary={initialVocabulary} initialLeadFunnel={initialLeadFunnel} initialServiceAgent={initialServiceAgent} initialAgentDocuments={initialAgentDocuments} initialAgentLlm={initialAgentLlm} initialWhatsApp={initialWhatsApp} initialScheduling={initialScheduling} initialSla={initialSla} initialTab={typeof tab === 'string' ? tab : null} initialWorkspace={initialWorkspace} />;
}
