'use client';

import Link from 'next/link';
import { ArrowRight, BarChart3, CalendarCheck, CheckCircle2, Circle, FlaskConical, Info, MessagesSquare, Radio, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ServiceAgentLlmView } from '@/config/service-agent-llm';
import {
    SERVICE_AGENT_AREA_LABELS, serviceAgentReadiness, type ServiceAgentArea, type ServiceAgentDocument, type ServiceAgentSettings,
} from '@/config/service-agent';
import type { ServiceStats } from '@/config/service-stats';


/** Items edited outside the Agente de IA page: the channel, and services and units (one list, in the Agenda). */
const ITEM_LINKS: Partial<Record<string, string>> = {
    channel: '/settings?tab=channels',
    services: '/settings?tab=scheduling&area=services',
    units: '/settings?tab=scheduling&area=units',
};

export interface ServiceAgentOverviewFacts {
    channelConnected: boolean | null;
    agentCanBook: boolean;
    /** The assistant's numbers in the last 30 days, when they could be loaded. */
    assistant?: ServiceStats['assistant'] | null;
}

function ReadinessRing({ percent }: { percent: number }) {
    const radius = 34;
    const length = 2 * Math.PI * radius;
    // The number stays beside the ring, never over it: contrast checkers cannot measure text over SVG.
    return (
        <div className="flex shrink-0 items-center gap-3">
            <svg viewBox="0 0 80 80" className="size-16" aria-hidden="true">
                <circle cx="40" cy="40" r={radius} fill="none" strokeWidth="10" className="stroke-muted" />
                <circle cx="40" cy="40" r={radius} fill="none" strokeWidth="10" strokeLinecap="round" className="stroke-primary"
                    strokeDasharray={`${(percent / 100) * length} ${length}`} transform="rotate(-90 40 40)" />
            </svg>
            <p className="leading-none">
                <span className="block ds-type-page-title font-semibold tabular-nums text-foreground">{percent}%</span>
                <span className="ds-type-label text-muted-foreground">prontidão</span>
            </p>
        </div>
    );
}

function Figure({ icon: Icon, label, value }: { icon: typeof MessagesSquare; label: string; value: number }) {
    return (
        <div className="flex items-center gap-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Icon className="size-4" /></span>
            <div>
                <p className="ds-type-section-title font-semibold tabular-nums text-foreground">{value.toLocaleString('pt-BR')}</p>
                <p className="ds-type-label text-muted-foreground">{label}</p>
            </div>
        </div>
    );
}

/** Agente de IA → Visão geral: status, how ready it is and what to do next. */
export function ServiceAgentOverview({ settings, documents, llm, facts, onOpen }: {
    settings: ServiceAgentSettings; documents: ServiceAgentDocument[]; llm: ServiceAgentLlmView | null;
    facts?: ServiceAgentOverviewFacts; onOpen: (area: ServiceAgentArea) => void;
}) {
    const llmReady = Boolean(llm?.hasKey && llm.encryptionReady);
    const { items, percent } = serviceAgentReadiness({
        settings, documents, llmReady, llmTested: Boolean(llm?.lastTest?.ok),
        channelConnected: facts?.channelConnected ?? null, agentCanBook: Boolean(facts?.agentCanBook),
    });
    const done = items.filter((item) => item.done).length;
    const channelConnected = facts?.channelConnected ?? null;
    const next = items.find((item) => !item.done);

    return (
        <div className="space-y-4" data-qa-region="agent-overview">
            <section aria-labelledby="agent-status-title" className="flex flex-col gap-4 rounded-[var(--radius-panel)] border border-border bg-card p-4 sm:flex-row sm:items-center">
                <ReadinessRing percent={percent} />
                <div className="min-w-0 flex-1 space-y-1">
                    <p className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 ds-type-label font-semibold ${channelConnected === true ? 'bg-success/10 text-success-readable' : channelConnected === null ? 'bg-muted text-muted-foreground' : 'bg-warning/10 text-warning-readable'}`}>
                        {channelConnected === true ? <Radio aria-hidden="true" className="size-3.5" /> : channelConnected === null ? <Info aria-hidden="true" className="size-3.5" /> : <FlaskConical aria-hidden="true" className="size-3.5" />}
                        {channelConnected === true ? 'WhatsApp oficial configurado' : channelConnected === false ? 'WhatsApp oficial inativo ou incompleto' : 'Estado da conexão indisponível'}
                    </p>
                    <h2 id="agent-status-title" className="ds-type-section-title font-semibold text-foreground">{settings.assistantName || 'Assistente virtual'}</h2>
                    <p className="ds-type-body text-muted-foreground">Prontidão: {done} de {items.length} itens ({percent}%).{next ? ` Próximo passo: ${next.label.toLowerCase()}.` : ' Checklist completo.'}</p>
                </div>
                {next && <Button onClick={() => onOpen(next.area)} className="shrink-0">Continuar <ArrowRight /></Button>}
            </section>

            <section aria-labelledby="agent-checklist-title" className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                <h2 id="agent-checklist-title" className="ds-type-body font-semibold text-foreground">Configuração e prontidão do agente</h2>
                <ul className="mt-3 divide-y divide-border">
                    {items.map((item) => (
                        <li key={item.key} data-qa-agent-ready={item.key} className="flex items-center gap-3 py-2.5">
                            {item.done
                                ? <CheckCircle2 aria-hidden="true" className="size-5 shrink-0 text-success-readable" />
                                : <Circle aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />}
                            <div className="min-w-0 flex-1">
                                <p className="ds-type-body font-medium text-foreground">{item.label}<span className="sr-only">{item.done ? ': pronto' : ': falta'}</span></p>
                                <p className="ds-type-label text-muted-foreground">{item.hint}</p>
                            </div>
                            {!item.done && (
                                ITEM_LINKS[item.key]
                                    ? <Button asChild variant="ghost" size="sm"><Link href={ITEM_LINKS[item.key]!}>Configurar</Link></Button>
                                    : <Button variant="ghost" size="sm" onClick={() => onOpen(item.area)}>{SERVICE_AGENT_AREA_LABELS[item.area]}</Button>
                            )}
                        </li>
                    ))}
                </ul>
            </section>

            {facts?.assistant && (
                <section aria-labelledby="agent-numbers-title" className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
                    <div className="flex items-center gap-2">
                        <h2 id="agent-numbers-title" className="flex-1 ds-type-body font-semibold text-foreground">Últimos 30 dias</h2>
                        <Button asChild variant="ghost" size="sm"><Link href="/atendimento/estatisticas"><BarChart3 /> Estatísticas</Link></Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <Figure icon={MessagesSquare} label="Conversas atendidas" value={facts.assistant.conversations} />
                        <Figure icon={CheckCircle2} label="Resolvidas sozinho" value={facts.assistant.resolvedAlone} />
                        <Figure icon={UserCheck} label="Passadas para a equipe" value={facts.assistant.handoffs} />
                        <Figure icon={CalendarCheck} label="Agendamentos feitos" value={facts.assistant.booked} />
                    </div>
                </section>
            )}
        </div>
    );
}
