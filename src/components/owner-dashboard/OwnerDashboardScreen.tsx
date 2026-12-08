'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Expand, Minus, Sparkles } from 'lucide-react';
import { getOwnerDashboard, getOwnerDashboardByToken, type OwnerDashboardResult } from '@/app/painel/actions';
import { OwnerTvLinkButton } from './OwnerTvLinkButton';
import type { LabeledCount, OwnerDashboard, Trend } from '@/config/owner-dashboard';
import type { DashboardInsights } from '@/services/OwnerDashboardService';

/** Painel da TV: two screens that take turns, refreshed on their own. */
const ROTATE_MS = 30_000;
const REFRESH_MS = 5 * 60_000;
/** After this many failed refreshes in a row the page reloads (an expired sign-in lands on the login). */
const RELOAD_AFTER_FAILURES = 3;

const number = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value.toLocaleString('pt-BR'));
const percent = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: value >= 10 ? 0 : 1 })}%`);
const decimal = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

function timeOf(iso: string, timeZone: string) {
    return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone });
}
function dateOf(iso: string, timeZone: string) {
    const text = new Date(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone });
    return text.charAt(0).toUpperCase() + text.slice(1);
}

export function OwnerDashboardScreen({ initial, dark, token = null }: { initial: OwnerDashboardResult; dark: boolean; token?: string | null }) {
    const [result, setResult] = useState(initial);
    const [screen, setScreen] = useState(0);
    const [failedAt, setFailedAt] = useState<string | null>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const failures = useRef(0);

    // The TV shows the light theme unless ?tema=escuro; the user's own choice comes back on leaving.
    useEffect(() => {
        const root = document.documentElement;
        const previous = root.classList.contains('dark');
        root.classList.toggle('dark', dark);
        return () => { root.classList.toggle('dark', previous); };
    }, [dark]);

    const refresh = useCallback(async () => {
        try {
            const next = token ? await getOwnerDashboardByToken(token) : await getOwnerDashboard();
            if (!next.ok && next.reason === 'error') throw new Error('refresh');
            setResult(next);
            setFailedAt(null);
            failures.current = 0;
        } catch {
            failures.current += 1;
            setFailedAt(new Date().toISOString());
            if (failures.current >= RELOAD_AFTER_FAILURES) window.location.reload();
        }
    }, [token]);

    useEffect(() => {
        const rotate = window.setInterval(() => setScreen((value) => (value + 1) % 2), ROTATE_MS);
        const reload = window.setInterval(refresh, REFRESH_MS);
        return () => { window.clearInterval(rotate); window.clearInterval(reload); };
    }, [refresh]);

    // Keep the TV from going to sleep while the panel is open, where the browser allows it.
    useEffect(() => {
        let lock: { release: () => Promise<void> } | null = null;
        const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
        const request = () => { nav.wakeLock?.request('screen').then((value) => { lock = value; }, () => undefined); };
        request();
        const onVisible = () => { if (document.visibilityState === 'visible') request(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => { document.removeEventListener('visibilitychange', onVisible); lock?.release().catch(() => undefined); };
    }, []);

    useEffect(() => {
        const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    if (!result.ok) {
        return (
            <main className="flex min-h-screen items-center justify-center bg-background p-8 text-foreground">
                <div className="max-w-xl space-y-4 text-center">
                    <h1 className="ds-type-page-title">Painel da TV</h1>
                    <p className="ds-type-body text-muted-foreground">
                        {result.reason === 'forbidden'
                            ? (token ? 'Este link da TV foi trocado ou desligado. Peça o link novo a quem administra o CRM.' : 'Só administradores abrem o painel, porque ele compara profissionais e unidades.')
                            : 'Não foi possível carregar os números agora. A página tenta de novo sozinha em 5 minutos.'}
                    </p>
                    {!token && <Link href="/" className="focus-ring inline-block rounded-[var(--radius-control)] ds-type-label font-semibold text-primary hover:underline">Voltar ao CRM</Link>}
                </div>
            </main>
        );
    }

    const { dashboard, insights, agendaFailed } = result;
    return (
        <main
            className="relative flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground"
            // One unit for everything on the TV: 20px on a 1920×1080 screen, scaled to any size.
            style={{ fontSize: 'min(1.0417vw, 1.852vh)' }}
            data-qa-region="owner-dashboard"
            onClick={() => setScreen((value) => (value + 1) % 2)}
        >
            <header className="flex items-end justify-between gap-[1em] px-[1.8em] pt-[1.3em]">
                <div>
                    <h1 className="text-[1.7em] font-semibold leading-tight">{screen === 0 ? 'Como a clínica está' : 'Agenda e equipe'}</h1>
                    <p className="text-[1em] text-muted-foreground">
                        {dateOf(dashboard.generatedAt, dashboard.timeZone)} · atualizado às {timeOf(dashboard.generatedAt, dashboard.timeZone)}
                        {failedAt && <span className="text-warning-readable"> · sem conexão desde {timeOf(failedAt, dashboard.timeZone)}</span>}
                    </p>
                </div>
                <div className="flex items-center gap-[0.8em]">
                    <span className="sr-only">Tela {screen + 1} de 2</span>
                    {[0, 1].map((index) => (
                        <span key={index} aria-hidden className={`h-[0.6em] w-[2.2em] rounded-full ${index === screen ? 'bg-primary' : 'bg-muted'}`} />
                    ))}
                    {!fullscreen && !token && <OwnerTvLinkButton />}
                    {!fullscreen && (
                        <button
                            type="button"
                            className="focus-ring ml-[0.6em] flex items-center gap-[0.4em] rounded-[var(--radius-control)] border border-border bg-card px-[0.8em] py-[0.4em] text-[0.8em] font-semibold"
                            onClick={(event) => { event.stopPropagation(); document.documentElement.requestFullscreen?.().catch(() => undefined); }}
                        >
                            <Expand className="size-[1.1em]" aria-hidden /> Tela cheia
                        </button>
                    )}
                </div>
            </header>
            <div className="min-h-0 flex-1 px-[1.8em] pb-[1.4em] pt-[1em]">
                {screen === 0
                    ? <BusinessScreen dashboard={dashboard} insights={insights} />
                    : <AgendaScreen dashboard={dashboard} agendaFailed={agendaFailed} />}
            </div>
        </main>
    );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function Panel({ title, note, children, className = '' }: { title: string; note?: string; children: React.ReactNode; className?: string }) {
    return (
        <section className={`flex min-h-0 flex-col rounded-[var(--radius-panel)] border border-border bg-card px-[1.1em] py-[0.9em] ${className}`}>
            <h2 className="text-[1.1em] font-semibold leading-tight">{title}</h2>
            {note && <p className="text-[0.8em] text-muted-foreground">{note}</p>}
            <div className="mt-[0.6em] min-h-0 flex-1 overflow-hidden">{children}</div>
        </section>
    );
}

function Delta({ trend, upIsGood = true }: { trend: Trend; upIsGood?: boolean }) {
    if (trend.previous === 0 && trend.value === 0) return <span className="text-muted-foreground">sem movimento</span>;
    if (trend.previous === 0) return <span className="text-muted-foreground">antes: 0</span>;
    const change = Math.round(((trend.value - trend.previous) / trend.previous) * 100);
    if (change === 0) return <span className="inline-flex items-center gap-[0.2em] text-muted-foreground"><Minus className="size-[0.9em]" aria-hidden /> igual aos 30 dias anteriores</span>;
    const good = change > 0 === upIsGood;
    const Icon = change > 0 ? ArrowUp : ArrowDown;
    return (
        <span className={`inline-flex items-center gap-[0.2em] ${good ? 'text-success-readable' : 'text-destructive-readable'}`}>
            <Icon className="size-[0.9em]" aria-hidden /> {change > 0 ? 'subiu' : 'caiu'} {Math.abs(change)}% <span className="text-muted-foreground">vs 30 dias antes</span>
        </span>
    );
}

function Kpi({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
    return (
        <div className="rounded-[var(--radius-panel)] border border-border bg-card px-[1.1em] py-[0.8em]">
            <p className="truncate text-[0.95em] text-muted-foreground">{label}</p>
            <p className="text-[2.8em] font-bold leading-[1.1] tabular-nums">{value}</p>
            <p className="mt-[0.15em] text-[0.85em]">{children}</p>
        </div>
    );
}

/** Horizontal bars with the label on the left and the value on the right (one series, no legend). */
function Bars({ rows, color, empty, labelWidth = '11em', suffix }: { rows: LabeledCount[]; color: string; empty: string; labelWidth?: string; suffix?: (row: LabeledCount) => string }) {
    const max = Math.max(0, ...rows.map((row) => row.count));
    if (!rows.length || max === 0) return <p className="text-[0.95em] text-muted-foreground">{empty}</p>;
    return (
        <ul className="space-y-[0.45em]">
            {rows.map((row) => (
                <li key={row.label} className="grid items-center gap-[0.6em] text-[0.95em]" style={{ gridTemplateColumns: `${labelWidth} 1fr 3.5em` }} title={`${row.label}: ${row.count}`}>
                    <span className="truncate">{row.label}</span>
                    <span className="h-[1.05em] overflow-hidden rounded-[0.2em] bg-muted">
                        <span className="block h-full rounded-r-[0.2em]" style={{ width: `${Math.max(1.5, (row.count / max) * 100)}%`, background: color }} />
                    </span>
                    <span className="text-right font-semibold tabular-nums">{suffix ? suffix(row) : number(row.count)}</span>
                </li>
            ))}
        </ul>
    );
}

function Big({ value, label }: { value: string; label: string }) {
    return (
        <div>
            <p className="text-[2.6em] font-bold leading-none tabular-nums">{value}</p>
            <p className="mt-[0.3em] text-[0.85em] text-muted-foreground">{label}</p>
        </div>
    );
}

// ── Screen 1: the business ──────────────────────────────────────────────────

function BusinessScreen({ dashboard, insights }: { dashboard: OwnerDashboard; insights: DashboardInsights }) {
    const { kpis, instagram, attendance } = dashboard;
    return (
        <div className="grid h-full gap-[0.9em]" style={{ gridTemplateRows: 'auto 1fr 1fr' }}>
            <div className="grid grid-cols-6 gap-[0.9em]">
                <Kpi label="Novos contatos (30 dias)" value={number(kpis.newContacts.value)}><Delta trend={kpis.newContacts} /></Kpi>
                <Kpi label="Viraram pacientes" value={number(kpis.newPatients.value)}>
                    {kpis.conversionRate === null ? <span className="text-muted-foreground">sem contatos no período</span> : <span>{percent(kpis.conversionRate)} dos contatos do período</span>}
                </Kpi>
                <Kpi label="Pacientes ativos" value={number(kpis.activePatients)}><span className="text-muted-foreground">{dashboard.wonLabel.toLocaleLowerCase('pt-BR')}</span></Kpi>
                <Kpi label="Pararam (30 dias)" value={number(kpis.stopped.value)}>
                    {kpis.churnRate === null ? <span className="text-muted-foreground">—</span> : <span>churn {percent(kpis.churnRate)} · <Delta trend={kpis.stopped} upIsGood={false} /></span>}
                </Kpi>
                <Kpi label="Agenda ocupada (7 dias)" value={percent(kpis.occupancy)}>
                    <span className="text-muted-foreground">{kpis.freeSlots === null ? 'agenda indisponível' : `${number(kpis.freeSlots)} vagas livres`}</span>
                </Kpi>
                <Kpi label="Satisfação (90 dias)" value={kpis.satisfaction ? decimal(kpis.satisfaction.average) : '—'}>
                    <span className="text-muted-foreground">{kpis.satisfaction ? `de 5 · NPS ${number(kpis.satisfaction.nps)} · ${number(kpis.satisfaction.answers)} respostas` : 'sem respostas ainda'}</span>
                </Kpi>
            </div>
            <div className="grid min-h-0 gap-[0.9em]" style={{ gridTemplateColumns: '1.25fr 1fr 1fr' }}>
                <Panel title="Funil dos últimos 30 dias" note="Quantos contatos chegaram até cada etapa">
                    <Bars rows={dashboard.funnel} color="var(--chart-3)" empty="Nenhum contato nos últimos 30 dias." labelWidth="12em" />
                </Panel>
                <Panel title="Instagram que não virou paciente" note="Contatos do Instagram nos últimos 30 dias">
                    {instagram ? (
                        <div className="space-y-[0.7em]">
                            <div className="flex gap-[2em]">
                                <Big value={number(instagram.total - instagram.converted)} label={`de ${number(instagram.total)} não viraram pacientes`} />
                                <Big value={number(instagram.stalled)} label="parados no 1º contato" />
                            </div>
                            <Bars
                                rows={[...(instagram.open ? [{ label: 'Ainda em conversa', count: instagram.open }] : []), ...instagram.lost]}
                                color="var(--chart-5)" empty="Ninguém saiu da jornada." labelWidth="10em"
                            />
                        </div>
                    ) : <p className="text-[0.95em] text-muted-foreground">Nenhum contato do Instagram nos últimos 30 dias.</p>}
                </Panel>
                <Panel title="De onde vêm os novos pacientes" note="Quem virou paciente nos últimos 90 dias">
                    <Bars rows={dashboard.origins} color="var(--chart-1)" empty="Ninguém virou paciente nos últimos 90 dias." labelWidth="10em" />
                </Panel>
            </div>
            <div className="grid min-h-0 gap-[0.9em]" style={{ gridTemplateColumns: '1fr 1fr 1.3fr' }}>
                <Panel title="Entraram x pararam (6 meses)" note="Pacientes que começaram e que encerraram, por mês · o mês atual conta até hoje">
                    <MonthsChart months={dashboard.months} />
                </Panel>
                <Panel title="Cancelamentos e faltas (30 dias)" note={attendance?.partial ? 'Conta só o que passa pela agenda do CRM' : undefined}>
                    {attendance ? (
                        <div className="space-y-[0.7em]">
                            <div className="flex gap-[1.8em]">
                                <Big value={percent(attendance.cancelRate)} label="cancelaram" />
                                <Big value={percent(attendance.noShowRate)} label="faltaram" />
                                <Big value={number(attendance.risk + attendance.gone)} label="pacientes para cuidar" />
                            </div>
                            <Bars rows={attendance.reasons} color="var(--chart-2)" empty="Sem cancelamentos ou faltas no período." labelWidth="11em" />
                        </div>
                    ) : <p className="text-[0.95em] text-muted-foreground">A agenda não está ligada ao CRM.</p>}
                </Panel>
                <Insights insights={insights} />
            </div>
        </div>
    );
}

function Insights({ insights }: { insights: DashboardInsights }) {
    return (
        <Panel title={insights.source === 'ai' ? 'O que a IA percebeu hoje' : 'O que os números mostram'}>
            {insights.items.length ? (
                <ul className="space-y-[0.6em]">
                    {insights.items.slice(0, 4).map((item) => (
                        <li key={item} className="flex gap-[0.6em] text-[0.98em] leading-snug">
                            <Sparkles className="mt-[0.2em] size-[1em] shrink-0 text-primary" aria-hidden />
                            <span>{item}</span>
                        </li>
                    ))}
                </ul>
            ) : <p className="text-[0.95em] text-muted-foreground">Ainda não há dados suficientes para comentar. Os avisos aparecem aqui conforme a clínica usa o CRM.</p>}
        </Panel>
    );
}

/** Two lines on one scale, named at their ends; every month's values in the hover title. */
function MonthsChart({ months }: { months: OwnerDashboard['months'] }) {
    const width = 520, height = 200, left = 36, right = 112, top = 14, bottom = 30;
    const max = Math.max(4, ...months.flatMap((month) => [month.newPatients, month.stopped]));
    const step = Math.pow(10, Math.floor(Math.log10(max)));
    const ceiling = Math.ceil(max / step) * step;
    const x = (index: number) => left + (index * (width - left - right)) / Math.max(1, months.length - 1);
    const y = (value: number) => top + (1 - value / ceiling) * (height - top - bottom);
    const series = [
        { key: 'newPatients' as const, label: 'Entraram', color: 'var(--chart-1)' },
        { key: 'stopped' as const, label: 'Pararam', color: 'var(--chart-5)' },
    ];
    const last = months[months.length - 1];
    const ends = series.map((item) => ({ ...item, y: y(last[item.key]) }));
    if (Math.abs(ends[0].y - ends[1].y) < 16) {
        const [high, low] = ends[0].y <= ends[1].y ? [ends[0], ends[1]] : [ends[1], ends[0]];
        high.y -= 8; low.y += 8;
    }
    return (
        <figure className="h-full">
            <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full" role="img" aria-label={`Por mês: ${months.map((month) => `${month.label} entraram ${month.newPatients}, pararam ${month.stopped}`).join('; ')}`}>
                {[0, ceiling / 2, ceiling].map((tick) => (
                    <g key={tick}>
                        <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="var(--border)" strokeWidth={1} />
                        <text x={left - 8} y={y(tick) + 5} textAnchor="end" fontSize={14} fill="var(--muted-foreground)">{tick.toLocaleString('pt-BR')}</text>
                    </g>
                ))}
                {months.map((month, index) => (
                    <g key={month.key}>
                        <title>{`${month.label}: entraram ${month.newPatients}, pararam ${month.stopped}, novos contatos ${month.newContacts}`}</title>
                        <rect x={x(index) - 20} y={top} width={40} height={height - top - bottom} fill="transparent" />
                        <text x={x(index)} y={height - 8} textAnchor="middle" fontSize={15} fill="var(--muted-foreground)">{month.label}</text>
                    </g>
                ))}
                {series.map((item) => (
                    <g key={item.key}>
                        <polyline fill="none" stroke={item.color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" points={months.map((month, index) => `${x(index)},${y(month[item.key])}`).join(' ')} />
                        {months.map((month, index) => (
                            <circle key={month.key} cx={x(index)} cy={y(month[item.key])} r={4.5} fill={item.color} stroke="var(--card)" strokeWidth={2} />
                        ))}
                    </g>
                ))}
                {ends.map((item) => (
                    <text key={item.key} x={x(months.length - 1) + 10} y={item.y + 5} fontSize={15} fontWeight={600} fill="var(--foreground)">
                        {`${item.label} ${last[item.key]}`}
                    </text>
                ))}
            </svg>
        </figure>
    );
}

// ── Screen 2: agenda and team ───────────────────────────────────────────────

function AgendaScreen({ dashboard, agendaFailed }: { dashboard: OwnerDashboard; agendaFailed: boolean }) {
    const { agenda, attendance } = dashboard;
    const units = agenda?.units ?? [];
    return (
        <div className="grid h-full gap-[0.9em]" style={{ gridTemplateRows: 'auto 1fr' }}>
            <div className="grid grid-cols-5 gap-[0.9em]">
                <Kpi label="Agenda ocupada" value={percent(agenda?.occupancy)}>
                    <span className="text-muted-foreground">{agenda ? 'nos próximos 7 dias' : agendaFailed ? 'a agenda não respondeu' : 'agenda indisponível'}</span>
                </Kpi>
                <Kpi label="Vagas livres" value={agenda ? number(agenda.freeSlots) : '—'}><span className="text-muted-foreground">nos próximos 7 dias</span></Kpi>
                <Kpi label="Vagas só naquela data" value={agenda ? number(agenda.freeSingle) : '—'}><span className="text-muted-foreground">boas para triagem e lista de espera</span></Kpi>
                <Kpi label="Horários livres toda semana" value={agenda ? number(agenda.freeWeekly) : '—'}><span className="text-muted-foreground">para um novo paciente fixo</span></Kpi>
                <Kpi label="Pacientes para cuidar" value={attendance ? number(attendance.risk + attendance.gone) : '—'}>
                    <span className="text-muted-foreground">{attendance ? `${number(attendance.risk)} em risco · ${number(attendance.gone)} sumiram` : 'agenda indisponível'}</span>
                </Kpi>
            </div>
            <div className="grid min-h-0 gap-[0.9em]" style={{ gridTemplateColumns: '1fr 2fr' }}>
                <div className="grid min-h-0 gap-[0.9em]" style={{ gridTemplateRows: '1fr 1.25fr' }}>
                <Panel title="Ocupação por unidade" note="Próximos 7 dias">
                    {units.length ? (
                        <Bars
                            rows={units.map((unit) => ({ label: unit.label, count: unit.occupancy ?? 0 }))}
                            color="var(--chart-3)" empty="Sem horários de atendimento." labelWidth="9em"
                            suffix={(row) => percent(units.find((unit) => unit.label === row.label)?.occupancy)}
                        />
                    ) : <p className="text-[0.95em] text-muted-foreground">Ligue cada profissional à sua unidade em Configurações → Agenda para ver a ocupação por unidade.</p>}
                    {units.length > 0 && (
                        <p className="mt-[0.8em] text-[0.9em] text-muted-foreground">
                            Vagas livres: {units.map((unit) => `${unit.label} ${number(unit.freeSlots)}`).join(' · ')}
                        </p>
                    )}
                </Panel>
                <Panel title="Vagas livres por dia" note="Próximos 7 dias">
                    <Bars
                        rows={(agenda?.days ?? []).map((day) => ({ label: day.label, count: day.freeSlots }))}
                        color="var(--chart-1)" empty="Sem horários de atendimento nos próximos 7 dias." labelWidth="5em"
                    />
                </Panel>
                </div>
                <Panel title="Profissionais" note="Agenda dos próximos 7 dias · sessões, cancelamentos e faltas dos últimos 30 dias · nota da pesquisa (90 dias)">
                    {dashboard.professionals.length ? (
                        <table className="w-full text-[0.95em]">
                            <thead>
                                <tr className="text-left text-[0.85em] text-muted-foreground">
                                    <th className="pb-[0.4em] font-medium">Profissional</th>
                                    <th className="pb-[0.4em] text-right font-medium">Ocupação</th>
                                    <th className="pb-[0.4em] text-right font-medium">Vagas</th>
                                    <th className="pb-[0.4em] text-right font-medium">Sessões</th>
                                    <th className="pb-[0.4em] text-right font-medium">Cancelou ou faltou</th>
                                    <th className="pb-[0.4em] text-right font-medium">Nota</th>
                                </tr>
                            </thead>
                            <tbody>
                                {dashboard.professionals.map((row) => (
                                    <tr key={row.name} className="border-t border-border">
                                        <td className="py-[0.35em] pr-[0.6em]"><span className="block max-w-[18em] truncate">{row.name}</span></td>
                                        <td className="py-[0.35em] text-right tabular-nums">
                                            <span className="inline-flex items-center justify-end gap-[0.5em]">
                                                <span className="h-[0.7em] w-[5em] overflow-hidden rounded-[0.2em] bg-muted" aria-hidden>
                                                    <span className="block h-full" style={{ width: `${row.occupancy ?? 0}%`, background: 'var(--chart-3)' }} />
                                                </span>
                                                {percent(row.occupancy)}
                                            </span>
                                        </td>
                                        <td className="py-[0.35em] text-right tabular-nums">{number(row.freeSlots)}</td>
                                        <td className="py-[0.35em] text-right tabular-nums">{number(row.held)}</td>
                                        <td className="py-[0.35em] text-right tabular-nums">{percent(row.missRate)}</td>
                                        <td className="py-[0.35em] text-right tabular-nums">{row.rating === null ? '—' : decimal(row.rating)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : <p className="text-[0.95em] text-muted-foreground">Cadastre os profissionais em Configurações → Agenda.</p>}
                </Panel>
            </div>
        </div>
    );
}
