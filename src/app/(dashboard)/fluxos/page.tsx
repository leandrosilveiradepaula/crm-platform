import { PageHeader } from '@/components/layout/PageHeader';
import { CareFlowsView } from '@/components/flows/CareFlowsView';
import { dailyRunLabel } from '@/config/care-flows';
import { resolveLeadFunnel, sanitizeLeadFunnelSettings } from '@/config/lead-funnel';
import { schedulingIssues } from '@/config/scheduling';
import { getLeadFunnelSettings, getServiceAgentLlm, getServiceAgentSettings } from '../settings/actions';
import { getWhatsAppConnection } from '../settings/channel-actions';
import { getSchedulingSettings } from '../settings/scheduling-actions';

export const metadata = {
    title: 'Fluxos',
};

/** Hour (UTC) of the daily job that sends reminders, as set in vercel.json. */
const REMINDER_RUN_UTC_HOUR = 12;

/** Fluxos: what the clinic does on its own, drawn as flows, with the switches that drive them. */
export default async function FlowsPage() {
    const [scheduling, funnelSettings, llm, channel, agent] = await Promise.all([
        getSchedulingSettings().catch(() => null),
        getLeadFunnelSettings().catch(() => sanitizeLeadFunnelSettings({})),
        getServiceAgentLlm().catch(() => null),
        getWhatsAppConnection().catch(() => null),
        getServiceAgentSettings().catch(() => null),
    ]);
    const funnel = resolveLeadFunnel(funnelSettings);
    // Settings of the organization can only be read by administrators.
    const canEdit = Boolean(scheduling && agent);

    return (
        <div className="flex-1 space-y-4 pb-10">
            <PageHeader title="Fluxos" description="O que a clínica faz sozinha: confirmar presença, responder primeiro, tirar da fila e trazer de volta." />
            <CareFlowsView
                scheduling={scheduling}
                funnelSettings={funnelSettings}
                canEdit={canEdit}
                facts={{
                    agendaReady: Boolean(scheduling && scheduling.provider !== 'none' && schedulingIssues(scheduling).length === 0),
                    inactivityWatched: funnel.stages.filter((stage) => stage.kind === 'open' && (stage.phase ?? 'arrival') === 'arrival').map((stage) => stage.label),
                    inactivityExit: funnel.stages.find((stage) => stage.kind === 'lost')?.label ?? null,
                    returnMonths: funnel.returnMonths,
                    assistantReady: Boolean(llm?.hasKey && llm.encryptionReady),
                    agentCanBook: Boolean(scheduling?.agentCanBook),
                    channelConnected: Boolean(channel?.enabled && channel.hasAccessToken && channel.externalId),
                    dailyRunLabel: dailyRunLabel(REMINDER_RUN_UTC_HOUR, scheduling?.timeZone || 'America/Sao_Paulo'),
                }}
            />
        </div>
    );
}
