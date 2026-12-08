import { SettingsClientPage } from './client-page';
import { getWhatsAppConnection } from './channel-actions';
import { getSchedulingSettings } from './scheduling-actions';
import { getInboxSla } from './inbox-actions';
import { redirect } from 'next/navigation';
import { getAgendaLegacyKnowledge, getLeadFunnelSettings, getOrgSettings, getPipelineStages, getVocabularySettings, getWorkspaceSettings } from './actions';
import { DEFAULT_WORKSPACE } from '@/config/workspace';
import { sanitizeLeadFunnelSettings } from '@/config/lead-funnel';
import { sanitizeVocabularySettings } from '@/config/vocabulary';

export const metadata = {
    title: 'Configurações',
};

export default async function SettingsPage({ searchParams }: { searchParams?: Promise<{ tab?: string | string[]; area?: string | string[] }> }) {
    const params = await searchParams;
    const tab = params?.tab;
    const area = params?.area;
    // The assistant has one place: Agente de IA.
    if (tab === 'assistant') redirect('/assistente');
    const [legacyKnowledge, orgSettings, initialStages, initialVocabulary, initialLeadFunnel, initialWhatsApp, initialScheduling, initialSla, initialWorkspace] = await Promise.all([
        getAgendaLegacyKnowledge().catch(() => null),
        getOrgSettings().catch(() => ({ name: '', support_email: '' })),
        getPipelineStages().catch(() => []),
        getVocabularySettings().catch(() => sanitizeVocabularySettings(null)),
        getLeadFunnelSettings().catch(() => sanitizeLeadFunnelSettings(null)),
        getWhatsAppConnection().catch(() => null),
        getSchedulingSettings().catch(() => null),
        getInboxSla().catch(() => null),
        getWorkspaceSettings().catch(() => DEFAULT_WORKSPACE),
    ]);

    return <SettingsClientPage initialOrgSettings={orgSettings} initialStages={initialStages} initialVocabulary={initialVocabulary} initialLeadFunnel={initialLeadFunnel} initialWhatsApp={initialWhatsApp} initialScheduling={initialScheduling} initialSla={initialSla} initialTab={typeof tab === 'string' ? tab : null} initialArea={typeof area === 'string' ? area : null} initialWorkspace={initialWorkspace} legacyKnowledge={legacyKnowledge} />;
}
