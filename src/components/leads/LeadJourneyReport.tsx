'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, CalendarX, CheckCircle2, Clock, Info, Loader2, LogOut, Tv, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { getLeadJourneyReport } from '@/app/(dashboard)/leads/actions';
import { LEAD_REPORT_PERIODS, type CareReportRow, type LeadJourneyReport as Report, type LeadReportPeriod, type LeadReportRow } from '@/config/lead-journey-report';
import { LOAD_DAYS, type ProfessionalLoadRow } from '@/config/agenda-insights';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { leadSourceLabel } from '@/config/lead-journey';

/** The care layout counts people; the sales layout counts leads. */
function useNoun() {
    return useWorkspaceLayout() === 'care'
        ? { one: 'pessoa', many: 'pessoas', Many: 'Pessoas', none: 'Ninguém chegou no período.', noneLeft: 'Ninguém saiu no período.' }
        : { one: 'lead', many: 'leads', Many: 'Leads', none: 'Nenhum lead no período.', noneLeft: 'Nenhum lead saiu no período.' };
}

const number = (value: number) => value.toLocaleString('pt-BR');
const percent = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const days = (value: number | null) => (value === null ? '—' : value < 1 ? 'menos de 1 dia' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${value === 1 ? 'dia' : 'dias'}`);

const th = 'px-4 py-3 text-left text-label-ui font-semibold text-foreground';
const thNum = 'px-4 py-3 text-right text-label-ui font-semibold text-foreground';
const td = 'px-4 py-3 ds-type-body text-foreground';
const tdNum = 'px-4 py-3 text-right ds-type-body tabular-nums text-foreground';

export function Panel({ title, description, children, region }: { title: string; description: string; children: ReactNode; region: string }) {
    return (
        <section aria-labelledby={`report-${region}`} data-qa-report-section={region} className="min-w-0 space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <div>
                <h2 id={`report-${region}`} className="ds-type-body font-semibold text-foreground">{title}</h2>
                <p className="text-metadata-ui text-muted-foreground">{description}</p>
            </div>
            {children}
        </section>
    );
}

/** A horizontal bar inside a table cell; the number beside it carries the value. */
export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
    const width = max > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / max) * 100)) : 0;
    return (
        <div className="flex min-w-[8rem] items-center gap-2" title={label}>
            <div aria-hidden="true" className="h-2 flex-1 rounded-full bg-muted">
                <div className="h-2 rounded-full bg-primary" style={{ width: `${width}%` }} />
            </div>
        </div>
    );
}

export function Empty({ children }: { children: ReactNode }) {
    return <p className="rounded-[var(--radius-control)] border border-dashed border-border p-4 text-center text-metadata-ui text-muted-foreground">{children}</p>;
}

function GroupTable({ rows, label, wonLabel, caption }: { rows: LeadReportRow[]; label: string; wonLabel: string; caption: string }) {
    const noun = useNoun();
    if (!rows.length) return <Empty>{noun.none}</Empty>;
    const max = Math.max(...rows.map((row) => row.leads));
    return (
        <>
        {/* Phones get a list: a wide table would scroll and clip its columns. */}
        <ul aria-label={caption} className="space-y-3 sm:hidden">
            {rows.map((row) => (
                <li key={row.key || row.label} className="space-y-1 rounded-[var(--radius-control)] border border-border p-3">
                    <div className="flex items-baseline justify-between gap-3">
                        <span className="ds-type-body font-medium text-foreground [overflow-wrap:anywhere]">{row.label}</span>
                        <span className="ds-type-body tabular-nums text-foreground">{number(row.leads)} {row.leads === 1 ? noun.one : noun.many}</span>
                    </div>
                    <Bar value={row.leads} max={max} label={`${row.label}: ${number(row.leads)} ${noun.many}`} />
                    <p className="text-metadata-ui text-muted-foreground">Chegaram a “{wonLabel}”: {number(row.won)} ({percent(row.rate)})</p>
                </li>
            ))}
        </ul>
        <div role="region" aria-label={`Tabela: ${caption.toLowerCase()}`} tabIndex={0} className="focus-ring hidden overflow-x-auto rounded-[var(--radius-control)] border border-border sm:block">
            <table className="w-full min-w-[32rem]">
                <caption className="sr-only">{caption}</caption>
                <thead><tr className="border-b border-border bg-muted/30">
                    <th scope="col" className={th}>{label}</th>
                    <th scope="col" className={thNum}>{noun.Many}</th>
                    <th scope="col" className={th}><span className="sr-only">Proporção</span></th>
                    <th scope="col" className={thNum}>Chegaram a “{wonLabel}”</th>
                    <th scope="col" className={thNum}>Taxa</th>
                </tr></thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.key || row.label} className="border-b border-border/50 last:border-b-0">
                            <th scope="row" className={`${td} text-left font-medium`}>{row.label}</th>
                            <td className={tdNum}>{number(row.leads)}</td>
                            <td className="px-4 py-3"><Bar value={row.leads} max={max} label={`${row.label}: ${number(row.leads)} ${noun.many}`} /></td>
                            <td className={tdNum}>{number(row.won)}</td>
                            <td className={tdNum}>{percent(row.rate)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
        </>
    );
}

const share = (part: number, total: number) => (total > 0 ? percent(Math.round((part / total) * 1000) / 10) : '—');

const hours = (minutes: number) => {
    const h = Math.floor(minutes / 60), m = minutes % 60;
    return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};

/** Booked and free time in the next days and misses in the period, per professional. */
function ProfessionalTable({ rows, detailed }: { rows: ProfessionalLoadRow[]; detailed: boolean }) {
    if (!rows.length) return <Empty>Nenhum profissional cadastrado na Agenda.</Empty>;
    return (
        <>
        <ul aria-label="Agenda por profissional" className="space-y-3 sm:hidden">
            {rows.map((row) => (
                <li key={row.key} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                    <div className="flex items-baseline justify-between gap-3">
                        <span className="ds-type-body font-medium text-foreground [overflow-wrap:anywhere]">{row.name}</span>
                        <span className="ds-type-body tabular-nums text-foreground">{row.occupancy === null ? '—' : percent(row.occupancy)} ocupada</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-2 text-metadata-ui">
                        <div><dt className="text-muted-foreground">Marcado</dt><dd className="tabular-nums text-foreground">{hours(row.bookedMinutes)}</dd></div>
                        <div><dt className="text-muted-foreground">Livre</dt><dd className="tabular-nums text-foreground">{hours(row.freeMinutes)}</dd></div>
                        {detailed && <div><dt className="text-muted-foreground">Vieram</dt><dd className="tabular-nums text-foreground">{number(row.attended)}</dd></div>}
                        {detailed && <div><dt className="text-muted-foreground">Faltaram</dt><dd className="tabular-nums text-foreground">{number(row.noShow)} <span className="text-muted-foreground">({row.noShowRate === null ? '—' : percent(row.noShowRate)})</span></dd></div>}
                    </dl>
                </li>
            ))}
        </ul>
        <div role="region" aria-label="Tabela: agenda por profissional" tabIndex={0} className="focus-ring hidden overflow-x-auto rounded-[var(--radius-control)] border border-border sm:block">
            <table className="w-full min-w-[36rem]">
                <caption className="sr-only">Agenda por profissional</caption>
                <thead><tr className="border-b border-border bg-muted/30">
                    <th scope="col" className={th}>Profissional</th>
                    <th scope="col" className={thNum}>Marcado</th>
                    <th scope="col" className={thNum}>Livre</th>
                    <th scope="col" className={thNum}>Ocupação</th>
                    {detailed && <th scope="col" className={thNum}>Vieram</th>}
                    {detailed && <th scope="col" className={thNum}>Faltaram</th>}
                </tr></thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.key} className="border-b border-border/50 last:border-b-0">
                            <th scope="row" className={`${td} text-left font-medium`}>{row.name}</th>
                            <td className={tdNum}>{hours(row.bookedMinutes)}</td>
                            <td className={tdNum}>{hours(row.freeMinutes)}</td>
                            <td className={tdNum}>{row.occupancy === null ? '—' : percent(row.occupancy)}</td>
                            {detailed && <td className={tdNum}>{number(row.attended)}</td>}
                            {detailed && <td className={tdNum}>{number(row.noShow)} <span className="text-metadata-ui text-muted-foreground">{row.noShowRate === null ? '' : percent(row.noShowRate)}</span></td>}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
        </>
    );
}

/** Care funnel by channel: arrived, booked, came, missed, no answer, final stage. */
function CareTable({ rows, wonLabel }: { rows: CareReportRow[]; wonLabel: string }) {
    const noun = useNoun();
    if (!rows.length) return <Empty>{noun.none}</Empty>;
    const columns: Array<{ key: keyof CareReportRow; label: string; of: 'leads' | 'booked' }> = [
        { key: 'booked', label: 'Agendaram', of: 'leads' },
        { key: 'attended', label: 'Vieram', of: 'booked' },
        { key: 'noShow', label: 'Faltaram', of: 'booked' },
        { key: 'noAnswer', label: 'Sem resposta', of: 'leads' },
        { key: 'won', label: `Em “${wonLabel}”`, of: 'leads' },
    ];
    return (
        <>
        <ul aria-label="Atendimento por canal de chegada" className="space-y-3 sm:hidden">
            {rows.map((row) => (
                <li key={row.key} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                    <div className="flex items-baseline justify-between gap-3">
                        <span className="ds-type-body font-medium text-foreground [overflow-wrap:anywhere]">{row.label}</span>
                        <span className="ds-type-body tabular-nums text-foreground">{number(row.leads)} {row.leads === 1 ? 'chegou' : 'chegaram'}</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-2 text-metadata-ui">
                        {columns.map((column) => (
                            <div key={column.key}><dt className="text-muted-foreground">{column.label}</dt><dd className="tabular-nums text-foreground">{number(row[column.key] as number)} <span className="text-muted-foreground">({share(row[column.key] as number, row[column.of])})</span></dd></div>
                        ))}
                    </dl>
                </li>
            ))}
        </ul>
        <div role="region" aria-label="Tabela: atendimento por canal de chegada" tabIndex={0} className="focus-ring hidden overflow-x-auto rounded-[var(--radius-control)] border border-border sm:block">
            <table className="w-full min-w-[44rem]">
                <caption className="sr-only">Atendimento por canal de chegada</caption>
                <thead><tr className="border-b border-border bg-muted/30">
                    <th scope="col" className={th}>Canal</th>
                    <th scope="col" className={thNum}>Chegaram</th>
                    {columns.map((column) => <th key={column.key} scope="col" className={thNum}>{column.label}</th>)}
                </tr></thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.key} className="border-b border-border/50 last:border-b-0">
                            <th scope="row" className={`${td} text-left font-medium`}>{row.label}</th>
                            <td className={tdNum}>{number(row.leads)}</td>
                            {columns.map((column) => (
                                <td key={column.key} className={tdNum}>{number(row[column.key] as number)} <span className="text-metadata-ui text-muted-foreground">{share(row[column.key] as number, row[column.of])}</span></td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
        </>
    );
}

/** Leads → Indicadores: where leads come from, how far they go and why they leave. */
export function LeadJourneyReport({ initial }: { initial: Report }) {
    const [report, setReport] = useState<Report>(initial);
    const [loading, setLoading] = useState(false);
    const noun = useNoun();
    const care = noun.one === 'pessoa';
    const wonStage = report.stages.find((stage) => stage.kind === 'won');
    const lostStage = report.stages.find((stage) => stage.kind === 'lost');
    const wonLabel = wonStage?.label || 'Convertido';

    const changePeriod = async (period: LeadReportPeriod) => {
        setLoading(true);
        try { setReport(await getLeadJourneyReport(period)); }
        catch { toast.error('Não foi possível carregar os indicadores.'); }
        finally { setLoading(false); }
    };

    const stats: StatItem[] = [
        { label: `${noun.Many} no período`, value: number(report.total), description: 'Chegaram no período escolhido', icon: Users, tone: 'primary' },
        { label: 'Em andamento', value: number(report.open), description: 'Ainda em etapas abertas', icon: Clock, tone: 'info' },
        { label: `Chegaram a “${wonLabel}”`, value: number(report.won), description: `${percent(report.wonRate)} ${care ? 'das' : 'dos'} ${noun.many} do período`, icon: CheckCircle2, tone: 'success' },
        { label: lostStage ? `Saíram (“${lostStage.label}”)` : 'Saíram', value: number(report.lost), description: `${percent(report.lostRate)} ${care ? 'das' : 'dos'} ${noun.many} do período`, icon: LogOut, tone: 'neutral' },
    ];
    const maxReached = Math.max(0, ...report.stages.map((stage) => stage.reached));
    const maxReason = Math.max(0, ...report.reasons.map((reason) => reason.count));

    return (
        <div className="flex-1 space-y-6 pb-10" data-qa-region="lead-journey-report">
            <PageHeader title={care ? 'Pacientes' : 'Indicadores de leads'} description={care ? 'De onde as pessoas vêm, até onde chegam na jornada e por que saem.' : 'De onde os leads vêm, até onde chegam na jornada e por que saem.'}>
                {/* In the service layout these links are the tabs of Relatórios. */}
                {!care && report.ownerDashboard && (
                    <Button asChild variant="outline" size="lg">
                        <Link href="/painel" target="_blank" rel="noopener"><Tv /> Painel da TV</Link>
                    </Button>
                )}
                {!care && report.attendanceReport && (
                    <Button asChild variant="outline" size="lg">
                        <Link href="/leads/indicadores/cancelamentos"><CalendarX /> Cancelamentos e faltas</Link>
                    </Button>
                )}
                {!care && (
                    <Button asChild variant="outline" size="lg">
                        <Link href="/leads"><ArrowLeft /> Voltar ao quadro</Link>
                    </Button>
                )}
            </PageHeader>

            <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="report-period" className="ds-type-body font-medium text-foreground">Período</label>
                <ThemeSelect id="report-period" value={report.period} disabled={loading} onChange={(event) => void changePeriod(event.target.value as LeadReportPeriod)} className="h-10 w-auto">
                    {LEAD_REPORT_PERIODS.map((period) => <option key={period.key} value={period.key}>{period.label}</option>)}
                </ThemeSelect>
                {loading && <span role="status" className="flex items-center gap-2 text-metadata-ui text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Atualizando…</span>}
                <p className="text-metadata-ui text-muted-foreground">Conta pela data de chegada.</p>
            </div>

            {report.historyMissing && (
                <p role="status" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-info bg-info-subtle p-3 ds-type-body text-foreground">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    Estes cadastros chegaram antes do histórico de etapas existir. A jornada e os tempos mostram só a etapa atual; os próximos já entram completos.
                </p>
            )}

            <StatsGrid items={stats} />

            <Panel region="stages" title="Jornada por etapa" description={`${care ? 'Quantas' : 'Quantos'} ${noun.many} do período passaram por cada etapa, quantos estão nela agora e o tempo típico que ficam ali.`}>
                {report.total === 0 ? <Empty>{noun.none}</Empty> : (<>
                    <ul aria-label="Leads por etapa da jornada" className="space-y-3 sm:hidden">
                        {report.stages.map((stage) => (
                            <li key={stage.key} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                                <div className="flex items-baseline justify-between gap-3">
                                    <span className="ds-type-body font-medium text-foreground [overflow-wrap:anywhere]">{stage.label}</span>
                                    <span className="ds-type-body tabular-nums text-foreground">{number(stage.reached)} <span className="text-muted-foreground">({percent(stage.share)})</span></span>
                                </div>
                                <Bar value={stage.reached} max={maxReached} label={`${stage.label}: ${number(stage.reached)} ${noun.many}`} />
                                <dl className="grid grid-cols-2 gap-2 text-metadata-ui">
                                    <div><dt className="text-muted-foreground">Estão agora</dt><dd className="tabular-nums text-foreground">{number(stage.current)}</dd></div>
                                    <div><dt className="text-muted-foreground">Tempo típico</dt><dd className="tabular-nums text-foreground">{days(stage.medianDays)}</dd></div>
                                </dl>
                            </li>
                        ))}
                    </ul>
                    <div role="region" aria-label="Tabela da jornada por etapa" tabIndex={0} className="focus-ring hidden overflow-x-auto rounded-[var(--radius-control)] border border-border sm:block">
                        <table className="w-full min-w-[40rem]">
                            <caption className="sr-only">Leads por etapa da jornada</caption>
                            <thead><tr className="border-b border-border bg-muted/30">
                                <th scope="col" className={th}>Etapa</th>
                                <th scope="col" className={thNum}>Passaram</th>
                                <th scope="col" className={th}><span className="sr-only">Proporção</span></th>
                                <th scope="col" className={thNum}>% do período</th>
                                <th scope="col" className={thNum}>Estão agora</th>
                                <th scope="col" className={thNum}>Tempo típico na etapa</th>
                            </tr></thead>
                            <tbody>
                                {report.stages.map((stage) => (
                                    <tr key={stage.key} className="border-b border-border/50 last:border-b-0">
                                        <th scope="row" className={`${td} text-left font-medium`}>{stage.label}</th>
                                        <td className={tdNum}>{number(stage.reached)}</td>
                                        <td className="px-4 py-3"><Bar value={stage.reached} max={maxReached} label={`${stage.label}: ${number(stage.reached)} ${noun.many}`} /></td>
                                        <td className={tdNum}>{percent(stage.share)}</td>
                                        <td className={tdNum}>{number(stage.current)}</td>
                                        <td className={tdNum} title={stage.measured ? `Mediana de ${number(stage.measured)} passagens` : undefined}>{days(stage.medianDays)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>)}
                <p className="text-metadata-ui text-muted-foreground">Passaram é quantos do período estiveram na etapa em algum momento. Tempo típico é a mediana entre entrar e sair da etapa; só conta passagens já concluídas.</p>
            </Panel>

            {report.care !== undefined && (
                <Panel region="care" title="Do primeiro contato à consulta, por canal" description="De quem chegou por cada canal: quantos agendaram, vieram, faltaram, saíram sem responder e seguem em acompanhamento.">
                    {report.care === null ? <Empty>Não foi possível carregar os agendamentos agora.</Empty> : <CareTable rows={report.care.map((row) => ({ ...row, label: leadSourceLabel(row.label, true) }))} wonLabel={wonLabel} />}
                    <p className="text-metadata-ui text-muted-foreground">Vieram e Faltaram contam as marcações feitas na Agenda e aparecem em relação a quem agendou; as outras colunas, em relação a quem chegou.</p>
                </Panel>
            )}

            {report.agenda !== undefined && (
                <div className={`grid grid-cols-1 gap-6 ${report.agenda?.detailed === false ? '' : 'xl:grid-cols-[1.4fr_1fr]'}`}>
                    <Panel region="professionals" title="Agenda por profissional" description={report.agenda?.detailed === false ? `Horas marcadas e livres nos próximos ${LOAD_DAYS} dias.` : `Ocupação nos próximos ${LOAD_DAYS} dias e faltas no período, entre as presenças marcadas na Agenda.`}>
                        {report.agenda === null ? <Empty>Não foi possível carregar os agendamentos agora.</Empty> : <ProfessionalTable rows={report.agenda.professionals} detailed={report.agenda.detailed} />}
                    </Panel>
                    {report.agenda?.detailed !== false && <Panel region="cancel-reasons" title="Por que cancelaram" description="Horários cancelados no período, pelo motivo escolhido ao cancelar. Remarcações não contam.">
                        {report.agenda === null ? <Empty>Não foi possível carregar os agendamentos agora.</Empty>
                            : report.agenda.cancelReasons.length === 0 ? <Empty>Nenhum cancelamento no período.</Empty> : (() => {
                                const reasons = report.agenda.cancelReasons;
                                const total = reasons.reduce((sum, item) => sum + item.count, 0);
                                const max = Math.max(...reasons.map((item) => item.count));
                                return (
                                    <ul className="space-y-3" aria-label="Motivos de cancelamento">
                                        {reasons.map((item) => (
                                            <li key={item.reason} className="space-y-1">
                                                <div className="flex items-baseline justify-between gap-3">
                                                    <span className="ds-type-body text-foreground [overflow-wrap:anywhere]">{item.reason}</span>
                                                    <span className="ds-type-body tabular-nums text-foreground">{number(item.count)} <span className="text-muted-foreground">({share(item.count, total)})</span></span>
                                                </div>
                                                <Bar value={item.count} max={max} label={`${item.reason}: ${number(item.count)}`} />
                                            </li>
                                        ))}
                                    </ul>
                                );
                            })()}
                    </Panel>}
                </div>
            )}

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Panel region="sources" title={care ? 'Origem das pessoas' : 'Origem dos leads'} description={`Quantos vieram de cada canal e quantos chegaram a “${wonLabel}”.`}>
                    <GroupTable rows={care ? report.sources.map((row) => ({ ...row, label: leadSourceLabel(row.label, true) })) : report.sources} label="Origem" wonLabel={wonLabel} caption={`${noun.Many} por origem`} />
                </Panel>

                <Panel region="reasons" title="Motivos de saída" description={lostStage ? `Por que ${care ? 'as pessoas foram' : 'os leads foram'} para “${lostStage.label}”.` : 'Por que saíram.'}>
                    {report.reasons.length === 0 ? <Empty>{noun.noneLeft}</Empty> : (
                        <ul className="space-y-3" aria-label="Motivos de saída">
                            {report.reasons.map((item) => (
                                <li key={item.reason} className="space-y-1">
                                    <div className="flex items-baseline justify-between gap-3">
                                        <span className="ds-type-body text-foreground [overflow-wrap:anywhere]">{item.reason}</span>
                                        <span className="ds-type-body tabular-nums text-foreground">{number(item.count)} <span className="text-muted-foreground">({percent(Math.round((item.count / report.lost) * 1000) / 10)})</span></span>
                                    </div>
                                    <Bar value={item.count} max={maxReason} label={`${item.reason}: ${number(item.count)}`} />
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </div>

            <Panel region="owners" title="Por responsável" description={`${noun.Many} de cada pessoa da equipe e quantos chegaram ao fim da jornada.`}>
                <GroupTable rows={report.owners} label="Responsável" wonLabel={wonLabel} caption={`${noun.Many} por responsável`} />
            </Panel>
        </div>
    );
}
