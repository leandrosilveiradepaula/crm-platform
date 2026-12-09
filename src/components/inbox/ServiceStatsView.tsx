'use client';

import { useState, type ReactNode } from 'react';
import { Bot, CalendarCheck, CheckCircle2, Clock, Download, Hourglass, Inbox, Loader2, MessagesSquare, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { PageHeader } from '@/components/layout/PageHeader';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { getServiceStats } from '@/app/(dashboard)/atendimento/estatisticas/actions';
import {
    SERVICE_STATS_PERIODS, SERVICE_STATS_PERIOD_LABELS, formatMinutes, serviceStatsCsv, type ServiceStats, type ServiceStatsPeriod,
} from '@/config/service-stats';

type Stats = ServiceStats & { partial?: boolean };

const number = (value: number) => value.toLocaleString('pt-BR');
const percent = (value: number | null) => (value === null ? '—' : `${value}%`);

function Panel({ title, description, children, region, action }: { title: string; description: string; children: ReactNode; region: string; action?: ReactNode }) {
    return (
        <section aria-labelledby={`stats-${region}`} data-qa-stats-section={region} className="min-w-0 space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                    <h2 id={`stats-${region}`} className="ds-type-body font-semibold text-foreground">{title}</h2>
                    <p className="text-metadata-ui text-muted-foreground">{description}</p>
                </div>
                {action}
            </div>
            {children}
        </section>
    );
}

const dayLabel = (day: string) => {
    const [, month, date] = day.split('-');
    return `${date}/${month}`;
};

/** Received and closed per day, two thin bars per day with a legend and a hover title. */
function DailyBars({ days }: { days: ServiceStats['days'] }) {
    const max = Math.max(1, ...days.map((day) => Math.max(day.received, day.closed)));
    const step = days.length > 31 ? 7 : days.length > 10 ? 3 : 1;
    return (
        <div>
            <ul className="mb-3 flex flex-wrap gap-4 ds-type-label text-muted-foreground" aria-label="Legenda">
                <li className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-full bg-primary" />Recebidas</li>
                <li className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-full bg-muted-foreground/45" />Encerradas</li>
            </ul>
            <div role="img" aria-label="Conversas recebidas e encerradas por dia; os números estão na tabela abaixo." className="flex h-40 items-end gap-[2px] border-b border-border">
                {days.map((day) => (
                    <div key={day.day} title={`${dayLabel(day.day)}: ${day.received} recebidas, ${day.closed} encerradas`} className="group flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-t-[calc(var(--radius-control)/3)] hover:bg-muted/60">
                        <span className="w-full max-w-3 rounded-t-[calc(var(--radius-control)/3)] bg-primary" style={{ height: `${(day.received / max) * 100}%` }} />
                        <span className="w-full max-w-3 rounded-t-[calc(var(--radius-control)/3)] bg-muted-foreground/45" style={{ height: `${(day.closed / max) * 100}%` }} />
                    </div>
                ))}
            </div>
            <div aria-hidden="true" className="mt-1 flex gap-[2px] ds-type-label text-muted-foreground">
                {days.map((day, index) => (
                    <span key={day.day} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">{index % step === 0 ? dayLabel(day.day) : ''}</span>
                ))}
            </div>
            <details className="mt-3">
                <summary className="focus-ring cursor-pointer rounded-[var(--radius-control)] ds-type-label font-semibold text-foreground">Ver os números por dia</summary>
                <div className="mt-2 max-h-64 overflow-auto rounded-[var(--radius-control)] border border-border">
                    <table className="w-full text-left ds-type-body">
                        <caption className="sr-only">Conversas por dia</caption>
                        <thead className="bg-surface-subtle ds-type-label text-muted-foreground"><tr><th scope="col" className="px-3 py-2">Dia</th><th scope="col" className="px-3 py-2 text-right">Recebidas</th><th scope="col" className="px-3 py-2 text-right">Encerradas</th></tr></thead>
                        <tbody className="divide-y divide-border">
                            {days.map((day) => <tr key={day.day}><td className="px-3 py-1.5">{dayLabel(day.day)}</td><td className="px-3 py-1.5 text-right tabular-nums">{day.received}</td><td className="px-3 py-1.5 text-right tabular-nums">{day.closed}</td></tr>)}
                        </tbody>
                    </table>
                </div>
            </details>
        </div>
    );
}

function AssistantFigure({ icon: Icon, label, value, hint }: { icon: typeof Bot; label: string; value: string; hint: string }) {
    return (
        <div className="flex items-start gap-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Icon className="size-4" /></span>
            <div className="min-w-0">
                <p className="ds-type-label text-muted-foreground">{label}</p>
                <p className="ds-type-section-title font-semibold tabular-nums text-foreground">{value}</p>
                <p className="ds-type-label text-muted-foreground">{hint}</p>
            </div>
        </div>
    );
}

/**
 * Conversas → Estatísticas: volume, resolution, backlog, response times, the
 * assistant's share and each team member, for 7, 30 or 90 days, with a
 * spreadsheet export.
 */
export function ServiceStatsView({ initial }: { initial: Stats | null }) {
    const care = useWorkspaceLayout() === 'care';
    const [stats, setStats] = useState<Stats | null>(initial);
    const [period, setPeriod] = useState<ServiceStatsPeriod>(initial?.period || '30');
    const [loading, setLoading] = useState(false);

    const changePeriod = async (next: ServiceStatsPeriod) => {
        setPeriod(next);
        setLoading(true);
        try { setStats(await getServiceStats(next)); } catch { toast.error('Não foi possível carregar as estatísticas.'); } finally { setLoading(false); }
    };

    const exportCsv = () => {
        if (!stats) return;
        const blob = new Blob([serviceStatsCsv(stats)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `estatisticas-atendimento-${stats.period}-dias.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    };

    const items: StatItem[] = stats ? [
        { label: 'Conversas recebidas', value: number(stats.received), description: SERVICE_STATS_PERIOD_LABELS[stats.period], icon: Inbox, tone: 'primary' },
        { label: 'Encerradas', value: number(stats.closed), description: `Resolução de ${percent(stats.resolutionRate)}`, icon: CheckCircle2, tone: 'success' },
        { label: 'Esperando a equipe', value: number(stats.waitingTeam), description: `${number(stats.open)} em aberto agora`, icon: Hourglass, tone: stats.waitingTeam ? 'warning' : 'neutral' },
        { label: 'Primeira resposta', value: formatMinutes(stats.medianFirstResponseMinutes), description: `Equipe: ${formatMinutes(stats.medianTeamResponseMinutes)} (mediana)`, icon: Clock, tone: 'info' },
    ] : [];

    return (
        <div className="flex-1 space-y-4 pb-10" data-qa-region="service-stats">
            <PageHeader title={care ? 'Conversas' : 'Estatísticas'} description="Como está o atendimento: volume, prazos, assistente virtual e equipe.">
                <ThemeSelect aria-label="Período" value={period} onChange={(event) => void changePeriod(event.target.value as ServiceStatsPeriod)} fullWidth={false} className="h-10 w-auto">
                    {SERVICE_STATS_PERIODS.map((item) => <option key={item} value={item}>{SERVICE_STATS_PERIOD_LABELS[item]}</option>)}
                </ThemeSelect>
                <Button variant="outline" size="lg" onClick={exportCsv} disabled={!stats}><Download /> Exportar planilha</Button>
            </PageHeader>

            {loading && <p role="status" className="flex items-center gap-2 ds-type-label text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> Atualizando…</p>}
            {!stats ? (
                <p className="rounded-[var(--radius-panel)] border border-dashed border-border p-6 text-center ds-type-body text-muted-foreground">Não foi possível carregar as estatísticas agora.</p>
            ) : (
                <>
                    {stats.partial && <p role="note" className="ds-type-label text-muted-foreground">Muitas conversas no período: os números consideram as mais recentes.</p>}
                    <StatsGrid items={items} />

                    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                        <Panel region="daily" title="Conversas por dia" description="Recebidas (primeira mensagem no período) e encerradas em cada dia.">
                            <DailyBars days={stats.days} />
                        </Panel>
                        <Panel region="queues" title="Por fila" description="Conversas recebidas no período, por fila.">
                            {stats.queues.length ? (
                                <ul className="space-y-2">
                                    {stats.queues.map((queue) => {
                                        const max = stats.queues[0]?.count || 1;
                                        return (
                                            <li key={queue.name} className="space-y-1">
                                                <div className="flex justify-between ds-type-body"><span className="text-foreground">{queue.name}</span><span className="tabular-nums text-muted-foreground">{queue.count}</span></div>
                                                <div aria-hidden="true" className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(4, (queue.count / max) * 100)}%` }} /></div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            ) : <p className="ds-type-body text-muted-foreground">Nenhuma conversa no período.</p>}
                        </Panel>
                    </div>

                    <Panel region="assistant" title="Assistente virtual" description="O que o assistente resolveu sozinho e quando passou para a equipe.">
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            <AssistantFigure icon={MessagesSquare} label="Conversas atendidas" value={number(stats.assistant.conversations)} hint={`${percent(stats.assistant.share)} das conversas do período`} />
                            <AssistantFigure icon={CheckCircle2} label="Resolvidas sozinho" value={number(stats.assistant.resolvedAlone)} hint="Encerradas sem resposta da equipe" />
                            <AssistantFigure icon={UserCheck} label="Passadas para a equipe" value={number(stats.assistant.handoffs)} hint="Valores, convênios, casos sensíveis" />
                            <AssistantFigure icon={CalendarCheck} label="Agendamentos feitos" value={number(stats.assistant.booked)} hint="Marcados pelo assistente na agenda" />
                        </div>
                    </Panel>

                    <Panel region="members" title="Equipe" description="Respostas de cada pessoa no período e o tempo que o contato esperou por elas (mediana).">
                        {stats.members.length ? (
                            <div className="focus-ring overflow-x-auto rounded-[var(--radius-control)]" role="region" aria-label="Tabela da equipe" tabIndex={0}>
                                <table className="w-full min-w-[34rem] text-left">
                                    <caption className="sr-only">Atendimento por pessoa da equipe</caption>
                                    <thead className="border-b border-border ds-type-label text-muted-foreground">
                                        <tr><th scope="col" className="px-3 py-2">Pessoa</th><th scope="col" className="px-3 py-2 text-right">Conversas</th><th scope="col" className="px-3 py-2 text-right">Respostas</th><th scope="col" className="px-3 py-2 text-right">Encerradas</th><th scope="col" className="px-3 py-2 text-right">Tempo de resposta</th></tr>
                                    </thead>
                                    <tbody className="divide-y divide-border ds-type-body">
                                        {stats.members.map((member) => (
                                            <tr key={member.id || member.name}>
                                                <td className="px-3 py-2 font-medium text-foreground">{member.name}</td>
                                                <td className="px-3 py-2 text-right tabular-nums">{number(member.conversations)}</td>
                                                <td className="px-3 py-2 text-right tabular-nums">{number(member.replies)}</td>
                                                <td className="px-3 py-2 text-right tabular-nums">{number(member.closed)}</td>
                                                <td className="px-3 py-2 text-right tabular-nums">{formatMinutes(member.medianResponseMinutes)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ) : <p className="ds-type-body text-muted-foreground">A equipe ainda não respondeu conversas no período.</p>}
                    </Panel>
                </>
            )}
        </div>
    );
}
