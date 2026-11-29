import { SettingsClientPage } from './client-page';
import { getLeadFunnelSettings, getOrgSettings, getPipelineStages, getVocabularySettings } from './actions';
import { sanitizeLeadFunnelSettings } from '@/config/lead-funnel';
import { sanitizeVocabularySettings } from '@/config/vocabulary';

export const metadata = {
    title: 'Configurações | CRM Next Gen',
};

export default async function SettingsPage() {
    const [orgSettings, initialStages, initialVocabulary, initialLeadFunnel] = await Promise.all([
        getOrgSettings().catch(() => ({ name: '', support_email: '' })),
        getPipelineStages().catch(() => []),
        getVocabularySettings().catch(() => sanitizeVocabularySettings(null)),
        getLeadFunnelSettings().catch(() => sanitizeLeadFunnelSettings(null)),
    ]);

    return <SettingsClientPage initialOrgSettings={orgSettings} initialStages={initialStages} initialVocabulary={initialVocabulary} initialLeadFunnel={initialLeadFunnel} />;
}
