import { SettingsClientPage } from './client-page';
import { getWhatsAppConnection } from './channel-actions';
import { getLeadFunnelSettings, getOrgSettings, getPipelineStages, getServiceAgentDocuments, getServiceAgentLlm, getServiceAgentSettings, getVocabularySettings } from './actions';
import { sanitizeLeadFunnelSettings } from '@/config/lead-funnel';
import { sanitizeVocabularySettings } from '@/config/vocabulary';
import { sanitizeServiceAgentSettings } from '@/config/service-agent';

export const metadata = {
    title: 'Configurações | CRM Next Gen',
};

export default async function SettingsPage() {
    const [orgSettings, initialStages, initialVocabulary, initialLeadFunnel, initialServiceAgent, initialAgentDocuments, initialAgentLlm, initialWhatsApp] = await Promise.all([
        getOrgSettings().catch(() => ({ name: '', support_email: '' })),
        getPipelineStages().catch(() => []),
        getVocabularySettings().catch(() => sanitizeVocabularySettings(null)),
        getLeadFunnelSettings().catch(() => sanitizeLeadFunnelSettings(null)),
        getServiceAgentSettings().catch(() => sanitizeServiceAgentSettings(null)),
        getServiceAgentDocuments().catch(() => []),
        getServiceAgentLlm().catch(() => null),
        getWhatsAppConnection().catch(() => null),
    ]);

    return <SettingsClientPage initialOrgSettings={orgSettings} initialStages={initialStages} initialVocabulary={initialVocabulary} initialLeadFunnel={initialLeadFunnel} initialServiceAgent={initialServiceAgent} initialAgentDocuments={initialAgentDocuments} initialAgentLlm={initialAgentLlm} initialWhatsApp={initialWhatsApp} />;
}
