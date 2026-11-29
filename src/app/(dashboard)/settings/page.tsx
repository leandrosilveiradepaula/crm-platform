import { SettingsClientPage } from './client-page';
import { getOrgSettings, getPipelineStages, getVocabularySettings } from './actions';
import { sanitizeVocabularySettings } from '@/config/vocabulary';

export const metadata = {
    title: 'Configurações | CRM Next Gen',
};

export default async function SettingsPage() {
    const [orgSettings, initialStages, initialVocabulary] = await Promise.all([
        getOrgSettings().catch(() => ({ name: '', support_email: '' })),
        getPipelineStages().catch(() => []),
        getVocabularySettings().catch(() => sanitizeVocabularySettings(null)),
    ]);

    return <SettingsClientPage initialOrgSettings={orgSettings} initialStages={initialStages} initialVocabulary={initialVocabulary} />;
}
