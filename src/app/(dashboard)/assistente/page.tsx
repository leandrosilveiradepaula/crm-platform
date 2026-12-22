import { PageHeader } from '@/components/layout/PageHeader';
import { ServiceAgentSettings } from '@/components/settings/ServiceAgentSettings';
import { getOrgSettings, getServiceAgentDocuments, getServiceAgentLlm, getServiceAgentSettings } from '../settings/actions';
import { getWhatsAppConnection } from '../settings/channel-actions';
import { getSchedulingSettings } from '../settings/scheduling-actions';
import { getServiceStats } from '../atendimento/estatisticas/actions';
import { SERVICE_AGENT_AREAS, sanitizeServiceAgentSettings, type ServiceAgentArea } from '@/config/service-agent';

export const metadata = {
    title: 'Agente de IA',
};

/** Agente de IA: the virtual assistant in one place, from the overview to the simulator. */
export default async function AgentPage({ searchParams }: { searchParams?: Promise<{ area?: string | string[] }> }) {
    const requested = (await searchParams)?.area;
    const [orgSettings, settings, documents, llm, channel, scheduling, stats] = await Promise.all([
        getOrgSettings().catch(() => ({ name: '' })),
        getServiceAgentSettings().catch(() => sanitizeServiceAgentSettings(null)),
        getServiceAgentDocuments().catch(() => []),
        getServiceAgentLlm().catch(() => null),
        getWhatsAppConnection().catch(() => null),
        getSchedulingSettings().catch(() => null),
        getServiceStats('30').catch(() => null),
    ]);
    const area = typeof requested === 'string' && (SERVICE_AGENT_AREAS as readonly string[]).includes(requested) ? requested as ServiceAgentArea : 'overview';

    return (
        <div className="flex-1 space-y-4 pb-10">
            <PageHeader title="Agente de IA" description="O que o assistente virtual sabe, como ele atende e o que falta para ligar." />
            <ServiceAgentSettings layout="page" initialArea={area} initial={settings} initialDocuments={documents} initialLlm={llm} organizationName={orgSettings.name}
                facts={{
                    channelConnected: channel ? Boolean(channel.enabled && channel.hasAccessToken && channel.externalId) : null,
                    agentCanBook: Boolean(scheduling?.agentCanBook),
                    assistant: stats?.assistant ?? null,
                }} />
        </div>
    );
}
