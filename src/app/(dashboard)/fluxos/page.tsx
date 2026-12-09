import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { CareFlowsView } from '@/components/flows/CareFlowsView';
import { dailyRunLabel } from '@/config/care-flows';
import { resolveLeadFunnel, sanitizeLeadFunnelSettings } from '@/config/lead-funnel';
import { schedulingIssues } from '@/config/scheduling';
import { getLeadFunnelSettings, getServiceAgentLlm, getServiceAgentSettings, getServiceFlowsSettings } from '../settings/actions';
import { FlowsTabs } from '@/components/flows/FlowsTabs';
import { ServiceFlowsEditor } from '@/components/flows/ServiceFlowsEditor';
import { getWhatsAppConnection } from '../settings/channel-actions';
import { getSchedulingSettings } from '../settings/scheduling-actions';

export const metadata = {
    title: 'Fluxos',
};

/** Hour (UTC) of the daily job that sends reminders, as set in vercel.json. */
const REMINDER_RUN_UTC_HOUR = 12;

/** Fluxos: what the clinic does on its own, drawn as flows, with the switches that drive them. */
export default async function FlowsPage({ searchParams }: { searchParams?: Promise<{ aba?: string | string[] }> }) {
    const initialTab = (await searchParams)?.aba === 'automaticos' ? 'automatic' as const : 'attendance' as const;
    const [scheduling, funnelSettings, llm, channel, agent, serviceFlows] = await Promise.all([
        getSchedulingSettings().catch(() => null),
        getLeadFunnelSettings().catch(() => sanitizeLeadFunnelSettings({})),
        getServiceAgentLlm().catch(() => null),
        getWhatsAppConnection().catch(() => null),
        getServiceAgentSettings().catch(() => null),
        getServiceFlowsSettings().catch(() => null),
    ]);
    const funnel = resolveLeadFunnel(funnelSettings);
    // Settings of the organization can only be read by administrators.
    const canEdit = Boolean(scheduling && agent);
    const assistantReady = Boolean(llm?.hasKey && llm.encryptionReady);
    const serviceNames = new Map((scheduling?.services ?? []).map((service) => [service.id, service.name]));

    return (
        <div className="flex-1 space-y-4 pb-10">
            <PageHeader title="Fluxos" description="Parte do Agente IA: como o assistente conduz cada atendimento, etapa por etapa, e o que a clínica faz sozinha.">
                <Button asChild variant="outline" size="sm"><Link href="/assistente"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Agente IA</Link></Button>
            </PageHeader>
            <FlowsTabs
                initial={initialTab}
                attendance={serviceFlows && agent ? (
                    <ServiceFlowsEditor
                        initial={serviceFlows}
                        canEdit={canEdit}
                        context={{
                            stages: funnel.stages.map((stage) => ({ key: stage.key, label: stage.label })),
                            insurance: agent.insurance,
                            services: agent.services.map((service) => service.name),
                            units: scheduling?.units.length ? scheduling.units.map((unit) => unit.name) : agent.units.map((unit) => unit.name),
                            professionals: (scheduling?.professionals ?? []).map((professional) => ({
                                id: professional.id, name: professional.name, units: professional.units, ageMin: professional.ageMin, ageMax: professional.ageMax,
                                services: professional.serviceIds.map((id) => serviceNames.get(id)).filter((name): name is string => Boolean(name)),
                            })),
                            agentCanBook: Boolean(scheduling?.agentCanBook),
                            assistantReady,
                        }}
                    />
                ) : (
                    <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">
                        Só administradores veem e mudam os fluxos de atendimento.
                    </p>
                )}
                automatic={(
                    <CareFlowsView
                        scheduling={scheduling}
                        funnelSettings={funnelSettings}
                        canEdit={canEdit}
                        hasClosedStage={funnel.stages.some((stage) => stage.kind === 'closed')}
                        facts={{
                            agendaReady: Boolean(scheduling && scheduling.provider !== 'none' && schedulingIssues(scheduling).length === 0),
                            inactivityWatched: funnel.stages.filter((stage) => stage.kind === 'open' && (stage.phase ?? 'arrival') === 'arrival').map((stage) => stage.label),
                            inactivityExit: funnel.stages.find((stage) => stage.kind === 'lost')?.label ?? null,
                            assistantReady,
                            agentCanBook: Boolean(scheduling?.agentCanBook),
                            channelConnected: Boolean(channel?.enabled && channel.hasAccessToken && channel.externalId),
                            dailyRunLabel: dailyRunLabel(REMINDER_RUN_UTC_HOUR, scheduling?.timeZone || 'America/Sao_Paulo'),
                        }}
                    />
                )}
            />
        </div>
    );
}
