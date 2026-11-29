import { SettingsClientPage } from './client-page';
import { getLeadFunnelSettings, getOrgSettings, getPipelineStages, getServiceAgentDocuments, getServiceAgentSettings, getVocabularySettings } from './actions';
import { sanitizeLeadFunnelSettings } from '@/config/lead-funnel';
import { sanitizeVocabularySettings } from '@/config/vocabulary';
import { sanitizeServiceAgentSettings } from '@/config/service-agent';

export const metadata = {
    title: 'Configurações | CRM Next Gen',
};

export default async function SettingsPage() {
    const [orgSettings, initialStages, initialVocabulary, initialLeadFunnel, initialServiceAgent, initialAgentDocuments] = await Promise.all([
        getOrgSettings().catch(() => ({ name: '', support_email: '' })),
        getPipelineStages().catch(() => []),
        getVocabularySettings().catch(() => sanitizeVocabularySettings(null)),
        getLeadFunnelSettings().catch(() => sanitizeLeadFunnelSettings(null)),
        getServiceAgentSettings().catch(() => sanitizeServiceAgentSettings(null)),
        getServiceAgentDocuments().catch(() => []),
    ]);

    return <SettingsClientPage initialOrgSettings={orgSettings} initialStages={initialStages} initialVocabulary={initialVocabulary} initialLeadFunnel={initialLeadFunnel} initialServiceAgent={initialServiceAgent} initialAgentDocuments={initialAgentDocuments} />;
}
