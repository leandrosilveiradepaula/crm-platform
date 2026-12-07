'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Info, Loader2, MessageSquareQuote, Smile, Sparkles, Star, ThumbsUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { cn } from '@/lib/utils';
import { getSurveyReport, summarizeSurveyMonth, type SurveyReportResult } from '@/app/(dashboard)/leads/survey-actions';
import { SURVEY_REPORT_PERIODS, type SurveyQuestionStat, type SurveyReportPeriod, type SurveyGroupStat } from '@/config/patient-survey';

const number = (value: number) => value.toLocaleString('pt-BR');
const score = (value: number | null) => (value === null ? '—' : value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const signed = (value: number | null) => (value === null ? '—' : value > 0 ? `+${value}` : String(value));
const date = (iso: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso));
const monthLabel = (month: string) => {
    const [year, value] = month.split('-').map(Number);
    const text = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, value - 1, 15)));
    return text.charAt(0).toUpperCase() + text.slice(1);
};

const th = 'px-4 py-3 text-left text-label-ui font-semibold text-foreground';
const thNum = 'px-4 py-3 text-right text-label-ui font-semibold text-foreground';
const td = 'px-4 py-3 ds-type-body text-foreground';
const tdNum = 'px-4 py-3 text-right ds-type-body tabular-nums text-foreground';

function Panel({ title, description, children, region }: { title: string; description?: string; children: ReactNode; region: string }) {
    return (
        <section aria-labelledby={`satisfaction-${region}`} data-qa-report-section={region} className="min-w-0 space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <div>
                <h2 id={`satisfaction-${region}`} className="ds-type-body font-semibold text-foreground">{title}</h2>
                {description && <p className="text-metadata-ui text-muted-foreground">{description}</p>}
            </div>
            {children}
        </section>
    );
}

function Empty({ children }: { children: ReactNode }) {
    return <p className="rounded-[var(--radius-control)] border border-dashed border-border p-4 text-center text-metadata-ui text-muted-foreground">{children}</p>;
}

const SCORE_TONES = ['bg-destructive', 'bg-destructive/60', 'bg-warning', 'bg-success/60', 'bg-success'] as const;

/** How the 1-to-5 answers of one question split, as one stacked bar; the counts are written below it. */
function Distribution({ stat }: { stat: Pick<SurveyQuestionStat, 'distribution' | 'answers'> }) {
    if (!stat.answers) return <div aria-hidden="true" className="h-2.5 rounded-full bg-muted" />;
    return (
        <div className="space-y-1">
            <div aria-hidden="true" className="flex h-2.5 overflow-hidden rounded-full bg-muted">
                {stat.distribution.map((count, index) => count > 0 && (
                    <div key={index} className={SCORE_TONES[index]} style={{ width: `${(count / stat.answers) * 100}%` }} />
                ))}
            </div>
            <p className="flex flex-wrap gap-x-3 text-metadata-ui text-muted-foreground">
                {stat.distribution.map((count, index) => (
                    <span key={index} className="tabular-nums"><span className={cn('mr-1 inline-block size-2 rounded-full align-middle', SCORE_TONES[index])} aria-hidden="true" />{`nota ${index + 1}: ${count}`}</span>
                ))}
            </p>
        </div>
    );
}

function Questions({ questions }: { questions: Array<Pick<SurveyQuestionStat, 'id' | 'text' | 'answers' | 'average' | 'distribution'> & { about?: string }> }) {
    if (!questions.length) return <Empty>Nenhuma pergunta de 1 a 5 configurada.</Empty>;
    return (
        <ul className="space-y-4">
            {questions.map((question) => (
                <li key={question.id} className="space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="min-w-0 ds-type-body font-medium text-foreground [overflow-wrap:anywhere]">{question.text.replace(/\{profissional\}/g, 'o profissional')}</span>
                        <span className="shrink-0 ds-type-body tabular-nums text-foreground">
                            <span className="font-semibold">{score(question.average)}</span><span className="text-muted-foreground"> / 5 · {number(question.answers)} {question.answers === 1 ? 'resposta' : 'respostas'}</span>
                        </span>
                    </div>
                    <Distribution stat={question} />
                </li>
            ))}
        </ul>
    );
}

function GroupTable({ rows, label, averageLabel, minAnswers, caption }: { rows: SurveyGroupStat[]; label: string; averageLabel: string; minAnswers: number; caption: string }) {
    return (
        <div role="region" aria-label={caption} tabIndex={0} className="focus-ring overflow-x-auto rounded-[var(--radius-control)] border border-border">
            <table className="w-full min-w-[34rem]">
                <caption className="sr-only">{caption}</caption>
                <thead><tr className="border-b border-border bg-muted/30">
                    <th scope="col" className={th}>{label}</th>
                    <th scope="col" className={thNum}>Respostas</th>
                    <th scope="col" className={thNum}>{averageLabel}</th>
                    <th scope="col" className={thNum}>Recomendação</th>
                    <th scope="col" className={thNum}>Notas baixas</th>
                </tr></thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.key} className="border-b border-border/50 last:border-b-0">
                            <th scope="row" className={`${td} text-left font-medium`}>
                                {row.label}
                                {row.answers < minAnswers && <span className="ml-2 rounded-full bg-muted px-2 ds-type-metadata font-normal text-muted-foreground">poucas respostas</span>}
                            </th>
                            <td className={tdNum}>{number(row.answers)}</td>
                            <td className={tdNum}>{score(row.average)}</td>
                            <td className={tdNum}>{signed(row.nps)}</td>
                            <td className={cn(tdNum, row.low > 0 && 'font-semibold text-destructive-readable')}>{number(row.low)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/**
 * Indicadores → Satisfação. Administrators see everything, including who
 * answered and the comparison between professionals; the rest of the team
 * sees only the averages of the questions marked for the team.
 */
export function SatisfactionReport({ initial }: { initial: SurveyReportResult }) {
    const [data, setData] = useState<SurveyReportResult>(initial);
    const [loading, setLoading] = useState(false);

    const changePeriod = async (period: SurveyReportPeriod) => {
        setLoading(true);
        try { setData(await getSurveyReport(period)); }
        catch { toast.error('Não foi possível carregar a satisfação.'); }
        finally { setLoading(false); }
    };

    return (
        <div className="flex-1 space-y-6 pb-10" data-qa-region="satisfaction-report">
            <PageHeader title="Satisfação" description="O que os pacientes responderam na pesquisa de satisfação.">
                <Button asChild variant="outline" size="lg">
                    <Link href="/leads/indicadores"><ArrowLeft /> Voltar aos indicadores</Link>
                </Button>
            </PageHeader>

            <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="satisfaction-period" className="ds-type-body font-medium text-foreground">Período</label>
                <ThemeSelect id="satisfaction-period" value={data.period} disabled={loading} onChange={(event) => void changePeriod(event.target.value as SurveyReportPeriod)} className="h-10 w-auto">
                    {SURVEY_REPORT_PERIODS.map((period) => <option key={period.key} value={period.key}>{period.label}</option>)}
                </ThemeSelect>
                {loading && <span role="status" className="flex items-center gap-2 text-metadata-ui text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Atualizando…</span>}
                <p className="text-metadata-ui text-muted-foreground">Conta as pesquisas enviadas no período.</p>
            </div>

            {!data.enabled && (
                <p role="status" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-info bg-info-subtle p-3 ds-type-body text-foreground">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                        O envio automático da pesquisa está desligado.
                        {data.kind === 'admin' ? <> Ligue em <Link className="font-semibold text-primary hover:underline" href="/settings?tab=survey">Configurações → Pesquisa</Link>.</> : ' Um administrador liga em Configurações → Pesquisa.'}
                    </span>
                </p>
            )}

            {data.kind === 'team' ? <TeamView data={data} /> : <AdminView data={data} onSummary={(month, summary, comments) => setData({
                ...data, summaries: [{ month, summary, comments, generatedAt: new Date().toISOString() }, ...data.summaries.filter((item) => item.month !== month)],
            })} />}
        </div>
    );
}

function TeamView({ data }: { data: Extract<SurveyReportResult, { kind: 'team' }> }) {
    return (
        <>
            <StatsGrid items={[{ label: 'Respostas no período', value: number(data.report.answered), description: 'Pacientes que responderam', icon: Smile, tone: 'primary' }]} />
            <Panel region="team-questions" title="Notas da recepção e da clínica" description="Média das perguntas que a administração liberou para a equipe. Nomes e comentários ficam só com os administradores.">
                <Questions questions={data.report.questions} />
            </Panel>
        </>
    );
}

function AdminView({ data, onSummary }: { data: Extract<SurveyReportResult, { kind: 'admin' }>; onSummary: (month: string, summary: string, comments: number) => void }) {
    const { report } = data;
    const [onlyLow, setOnlyLow] = useState(false);
    const [professional, setProfessional] = useState('');
    const professionalScores = report.questions.filter((question) => question.about === 'professional');
    const clinicScores = report.questions.filter((question) => question.about !== 'professional');
    const comments = useMemo(() => report.comments.filter((item) =>
        (!onlyLow || item.alert !== null) && (!professional || item.professionalName === professional)), [report.comments, onlyLow, professional]);
    const professionalNames = Array.from(new Set(report.comments.map((item) => item.professionalName).filter((name): name is string => Boolean(name)))).sort((a, b) => a.localeCompare(b, 'pt-BR'));

    const stats: StatItem[] = [
        { label: 'Respostas', value: number(report.answered), description: report.responseRate === null ? 'Nenhuma pesquisa enviada' : `${report.responseRate}% de ${number(report.sent)} enviadas`, icon: Smile, tone: 'primary' },
        { label: 'Nota média', value: report.average === null ? '—' : `${score(report.average)} / 5`, description: 'Todas as perguntas de 1 a 5', icon: Star, tone: 'info' },
        {
            label: 'Recomendação', value: signed(report.nps), icon: ThumbsUp, tone: report.nps !== null && report.nps < 0 ? 'warning' : 'success',
            description: report.npsAnswers ? `${report.npsBreakdown.promoters} deram 9-10 · ${report.npsBreakdown.detractors} deram 0-6` : 'Sem respostas de 0 a 10',
        },
        { label: 'Notas baixas', value: number(report.lowAnswers), description: report.openAlerts ? `${report.openAlerts} esperando retorno na tela Hoje` : 'Nenhuma esperando retorno', icon: AlertTriangle, tone: report.openAlerts ? 'warning' : 'neutral' },
    ];

    return (
        <>
            <StatsGrid items={stats} />
            <p className="text-metadata-ui text-muted-foreground">
                Recomendação vai de -100 a +100: a parte de quem deu 9 ou 10 menos a parte de quem deu de 0 a 6. Acima de 0 há mais fãs que críticos.
            </p>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Panel region="clinic" title="A clínica" description="Recepção, parte administrativa e o que mais a clínica perguntou.">
                    <Questions questions={clinicScores} />
                </Panel>
                <Panel region="professional-questions" title="Os profissionais (todos juntos)" description="Só administradores veem. Os profissionais não veem as próprias notas.">
                    <Questions questions={professionalScores} />
                </Panel>
            </div>

            <Panel region="professionals" title="Por profissional" description={`Média das perguntas sobre o profissional, recomendação e notas baixas de quem foi atendido por cada um. Com menos de ${data.minGroupAnswers} respostas, uma pessoa muda muito a média.`}>
                {report.professionals.length === 0 ? <Empty>Nenhuma resposta no período.</Empty>
                    : <GroupTable rows={report.professionals} label="Profissional" averageLabel="Média do profissional" minAnswers={data.minGroupAnswers} caption="Satisfação por profissional" />}
            </Panel>

            {report.units.length > 1 && (
                <Panel region="units" title="Por unidade" description="Média de todas as perguntas de 1 a 5 de quem foi atendido em cada unidade.">
                    <GroupTable rows={report.units} label="Unidade" averageLabel="Média geral" minAnswers={data.minGroupAnswers} caption="Satisfação por unidade" />
                </Panel>
            )}

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.4fr]">
                <Panel region="months" title="Mês a mês" description="Pela data da resposta.">
                    {report.months.length === 0 ? <Empty>Nenhuma resposta no período.</Empty> : (
                        <div role="region" aria-label="Satisfação mês a mês" tabIndex={0} className="focus-ring overflow-x-auto rounded-[var(--radius-control)] border border-border">
                            <table className="w-full min-w-[24rem]">
                                <caption className="sr-only">Satisfação mês a mês</caption>
                                <thead><tr className="border-b border-border bg-muted/30">
                                    <th scope="col" className={th}>Mês</th><th scope="col" className={thNum}>Respostas</th><th scope="col" className={thNum}>Nota média</th><th scope="col" className={thNum}>Recomendação</th>
                                </tr></thead>
                                <tbody>
                                    {report.months.map((month) => (
                                        <tr key={month.month} className="border-b border-border/50 last:border-b-0">
                                            <th scope="row" className={`${td} text-left font-medium`}>{monthLabel(month.month)}</th>
                                            <td className={tdNum}>{number(month.answers)}</td><td className={tdNum}>{score(month.average)}</td><td className={tdNum}>{signed(month.nps)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Panel>
                <SummaryPanel data={data} onSummary={onSummary} />
            </div>

            <Panel region="comments" title="Comentários" description="O que os pacientes escreveram, do mais recente ao mais antigo.">
                <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 ds-type-body text-foreground">
                        <input type="checkbox" className="h-4 w-4 accent-[var(--color-primary)]" checked={onlyLow} onChange={(event) => setOnlyLow(event.target.checked)} />
                        Só com nota baixa
                    </label>
                    {professionalNames.length > 1 && (
                        <>
                            <label htmlFor="satisfaction-professional" className="sr-only">Profissional</label>
                            <ThemeSelect id="satisfaction-professional" value={professional} onChange={(event) => setProfessional(event.target.value)} className="h-10 w-auto">
                                <option value="">Todos os profissionais</option>
                                {professionalNames.map((name) => <option key={name} value={name}>{name}</option>)}
                            </ThemeSelect>
                        </>
                    )}
                    <span className="text-metadata-ui text-muted-foreground" aria-live="polite">{`${comments.length} ${comments.length === 1 ? 'comentário' : 'comentários'}`}</span>
                </div>
                {comments.length === 0 ? <Empty>Nenhum comentário com estes filtros.</Empty> : (
                    <ul className="space-y-2">
                        {comments.map((item) => (
                            <li key={item.id} className={cn('space-y-1.5 rounded-[var(--radius-control)] border p-3', item.alert === 'open' ? 'border-destructive/40' : 'border-border')}>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    {item.leadId
                                        ? <Link href={`/leads?lead=${item.leadId}`} className="focus-ring rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName || 'Paciente'}</Link>
                                        : <span className="ds-type-body font-semibold text-foreground">{item.leadName || 'Paciente'}</span>}
                                    <span className="text-metadata-ui text-muted-foreground">{[date(item.answeredAt), item.professionalName, item.unit].filter(Boolean).join(' · ')}</span>
                                    <span className="ml-auto flex flex-wrap gap-1.5">
                                        {item.lowest !== null && <span className={cn('rounded-full px-2 ds-type-metadata font-semibold', item.alert ? 'bg-destructive-subtle text-destructive-readable' : 'bg-muted text-muted-foreground')}>{`menor nota ${item.lowest}`}</span>}
                                        {item.nps !== null && <span className="rounded-full bg-muted px-2 ds-type-metadata text-muted-foreground">{`recomendação ${item.nps}`}</span>}
                                        {item.alert === 'open' && <span className="rounded-full bg-warning-subtle px-2 ds-type-metadata font-semibold text-warning-readable">sem retorno</span>}
                                        {item.alert === 'handled' && <span className="rounded-full bg-success-subtle px-2 ds-type-metadata font-semibold text-success-readable">retorno feito</span>}
                                    </span>
                                </div>
                                <p className="flex gap-2 ds-type-body text-foreground"><MessageSquareQuote aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" /><span className="whitespace-pre-line [overflow-wrap:anywhere]">{item.comment}</span></p>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </>
    );
}

function lastMonths(count: number): string[] {
    const now = new Date();
    return Array.from({ length: count }, (_, index) => {
        const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 15));
        return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
    });
}

function SummaryPanel({ data, onSummary }: { data: Extract<SurveyReportResult, { kind: 'admin' }>; onSummary: (month: string, summary: string, comments: number) => void }) {
    const months = lastMonths(6);
    const [month, setMonth] = useState(data.summaries[0]?.month && months.includes(data.summaries[0].month) ? data.summaries[0].month : months[1]);
    const [busy, setBusy] = useState(false);
    const stored = data.summaries.find((item) => item.month === month) ?? null;

    const generate = async () => {
        setBusy(true);
        const result = await summarizeSurveyMonth(month).catch(() => ({ success: false as const, error: 'Não foi possível gerar o resumo agora.' }));
        setBusy(false);
        if (!result.success) { toast.error(result.error); return; }
        onSummary(month, result.summary, result.comments);
        toast.success('Resumo pronto.');
    };

    return (
        <Panel region="summary" title="Resumo dos comentários pela IA" description={data.aiSummary ? 'Feito sozinho no começo de cada mês, com o mês anterior. Só os comentários e as notas vão para a IA, sem nomes.' : 'O resumo automático está desligado em Configurações → Pesquisa; dá para pedir aqui.'}>
            <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="satisfaction-summary-month" className="sr-only">Mês do resumo</label>
                <ThemeSelect id="satisfaction-summary-month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-10 w-auto">
                    {months.map((item) => <option key={item} value={item}>{monthLabel(item)}</option>)}
                </ThemeSelect>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void generate()}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {stored ? 'Refazer resumo' : 'Gerar resumo'}
                </Button>
            </div>
            {stored ? (
                <div className="space-y-1 rounded-[var(--radius-control)] bg-surface-subtle p-3">
                    <p className="whitespace-pre-line ds-type-body text-foreground">{stored.summary}</p>
                    <p className="text-metadata-ui text-muted-foreground">{`${stored.comments} ${stored.comments === 1 ? 'comentário' : 'comentários'} · feito em ${date(stored.generatedAt)}. Confira os comentários abaixo antes de decidir algo.`}</p>
                </div>
            ) : <Empty>Ainda sem resumo deste mês.</Empty>}
        </Panel>
    );
}
