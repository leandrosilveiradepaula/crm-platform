'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CalendarCheck2, CalendarX, Info, Loader2, Lock, UserX, Building2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { getAttendanceReport } from '@/app/(dashboard)/leads/actions';
import {
    ATTENDANCE_REPORT_PERIODS, ATTENDANCE_RULES,
    type AttendanceReport as Report, type AttendanceReportPeriod, type ProfessionalAttendanceRow, type SlotAttendanceRow,
} from '@/config/attendance-insights';
import { Bar, Empty, Panel } from './LeadJourneyReport';

const number = (value: number) => value.toLocaleString('pt-BR');
const percent = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const share = (part: number, total: number) => (total > 0 ? percent(Math.round((part / total) * 1000) / 10) : '—');

const th = 'px-4 py-3 text-left text-label-ui font-semibold text-foreground';
const thNum = 'px-4 py-3 text-right text-label-ui font-semibold text-foreground';
const td = 'px-4 py-3 ds-type-body text-foreground';
const tdNum = 'px-4 py-3 text-right ds-type-body tabular-nums text-foreground';

function ReasonList({ items, label }: { items: { reason: string; count: number }[]; label: string }) {
    const total = items.reduce((sum, item) => sum + item.count, 0);
    const max = Math.max(0, ...items.map((item) => item.count));
    return (
        <ul className="space-y-3" aria-label={label}>
            {items.map((item) => (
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
}

const stayedText = (value: ProfessionalAttendanceRow['stayed1']) => (value.started === 0 ? '—' : `${percent(value.rate)} (${value.stayed} de ${value.started})`);

/** Per professional: sessions, who cancelled, misses, dissatisfaction and who keeps coming. */
function ProfessionalTable({ rows }: { rows: ProfessionalAttendanceRow[] }) {
    if (!rows.length) return <Empty>Nenhuma sessão no período.</Empty>;
    const columns: Array<{ label: string; value: (row: ProfessionalAttendanceRow) => string }> = [
        { label: 'Pacientes', value: (row) => number(row.patients) },
        { label: 'Sessões', value: (row) => number(row.total) },
        { label: 'Paciente cancelou', value: (row) => `${number(row.patientCancelled)} (${percent(row.patientCancelRate)})` },
        { label: 'Faltou', value: (row) => `${number(row.noShow)} (${percent(row.noShowRate)})` },
        { label: 'Desmarcou', value: (row) => `${number(row.clinicCancelled)} (${percent(row.clinicCancelRate)})` },
        { label: 'Insatisfação', value: (row) => number(row.dissatisfaction) },
        { label: 'Seguem após 1 mês', value: (row) => stayedText(row.stayed1) },
        { label: 'Seguem após 3 meses', value: (row) => stayedText(row.stayed3) },
    ];
    return (
        <>
            <ul aria-label="Cancelamentos e faltas por profissional" className="space-y-3 md:hidden">
                {rows.map((row) => (
                    <li key={row.key} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                        <p className="ds-type-body font-medium text-foreground [overflow-wrap:anywhere]">{row.name}</p>
                        <dl className="grid grid-cols-2 gap-2 text-metadata-ui">
                            {columns.map((column) => (
                                <div key={column.label}><dt className="text-muted-foreground">{column.label}</dt><dd className="tabular-nums text-foreground">{column.value(row)}</dd></div>
                            ))}
                        </dl>
                    </li>
                ))}
            </ul>
            <div role="region" aria-label="Tabela: cancelamentos e faltas por profissional" tabIndex={0} className="focus-ring hidden overflow-x-auto rounded-[var(--radius-control)] border border-border md:block">
                <table className="w-full min-w-[60rem]">
                    <caption className="sr-only">Cancelamentos e faltas por profissional</caption>
                    <thead><tr className="border-b border-border bg-muted/30">
                        <th scope="col" className={th}>Profissional</th>
                        {columns.map((column) => <th key={column.label} scope="col" className={thNum}>{column.label}</th>)}
                    </tr></thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={row.key} className="border-b border-border/50 last:border-b-0">
                                <th scope="row" className={`${td} text-left font-medium`}>{row.name}</th>
                                {columns.map((column) => <td key={column.label} className={tdNum}>{column.value(row)}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </>
    );
}

/** Sessions, patient cancellations and misses per weekday, part of the day or unit. */
function SlotTable({ rows, label, caption }: { rows: SlotAttendanceRow[]; label: string; caption: string }) {
    if (!rows.length) return <Empty>Nenhuma sessão no período.</Empty>;
    return (
        <div role="region" aria-label={`Tabela: ${caption.toLowerCase()}`} tabIndex={0} className="focus-ring overflow-x-auto rounded-[var(--radius-control)] border border-border">
            <table className="w-full min-w-[22rem]">
                <caption className="sr-only">{caption}</caption>
                <thead><tr className="border-b border-border bg-muted/30">
                    <th scope="col" className={th}>{label}</th>
                    <th scope="col" className={thNum}>Sessões</th>
                    <th scope="col" className={thNum}>Cancelou</th>
                    <th scope="col" className={thNum}>Faltou</th>
                </tr></thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.key} className="border-b border-border/50 last:border-b-0">
                            <th scope="row" className={`${td} text-left font-medium`}>{row.label}</th>
                            <td className={tdNum}>{number(row.total)}</td>
                            <td className={tdNum}>{percent(row.patientCancelRate)}</td>
                            <td className={tdNum}>{percent(row.noShowRate)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/** Leads → Indicadores → Cancelamentos e faltas (administrators). */
export function AttendanceReport({ initial }: { initial: Report | null }) {
    const [report, setReport] = useState<Report | null>(initial);
    const [loading, setLoading] = useState(false);
    const changePeriod = async (period: AttendanceReportPeriod) => {
        setLoading(true);
        try { setReport(await getAttendanceReport(period)); }
        catch { toast.error('Não foi possível carregar os indicadores.'); }
        finally { setLoading(false); }
    };
    const date = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

    const header = (
        <PageHeader title="Cancelamentos e faltas" description="Por que os pacientes cancelam, faltam e param, por profissional, dia e horário.">
            <Button asChild variant="outline" size="lg">
                <Link href="/leads/indicadores"><ArrowLeft /> Voltar aos indicadores</Link>
            </Button>
        </PageHeader>
    );
    if (!report) {
        return <div className="flex-1 space-y-6 pb-10">{header}<Empty>A agenda ainda não está ligada. Um administrador liga em Configurações, Agenda.</Empty></div>;
    }
    const totals = report.totals;
    const stats: StatItem[] = [
        { label: 'Sessões no período', value: number(totals.total), description: `${number(totals.held)} aconteceram`, icon: CalendarCheck2, tone: 'primary' },
        { label: 'Paciente cancelou', value: percent(totals.patientCancelRate), description: `${number(totals.patientCancelled)} sessões`, icon: CalendarX, tone: 'warning' },
        { label: 'Faltou', value: percent(totals.noShowRate), description: `${number(totals.noShow)} sessões`, icon: UserX, tone: 'destructive' },
        { label: 'Clínica ou profissional desmarcou', value: percent(totals.clinicCancelRate), description: `${number(totals.clinicCancelled)} sessões, sem contar contra o paciente`, icon: Building2, tone: 'neutral' },
    ];

    return (
        <div className="flex-1 space-y-6 pb-10" data-qa-region="attendance-report">
            {header}

            <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="attendance-period" className="ds-type-body font-medium text-foreground">Período</label>
                <ThemeSelect id="attendance-period" value={report.period} disabled={loading} onChange={(event) => void changePeriod(event.target.value as AttendanceReportPeriod)} className="h-10 w-auto">
                    {ATTENDANCE_REPORT_PERIODS.map((period) => <option key={period.key} value={period.key}>{period.label}</option>)}
                </ThemeSelect>
                {loading && <span role="status" className="flex items-center gap-2 text-metadata-ui text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Atualizando…</span>}
                <p className="flex items-center gap-1.5 text-metadata-ui text-muted-foreground"><Lock aria-hidden="true" className="h-3.5 w-3.5" /> Só administradores veem esta página.</p>
            </div>

            {report.partialSource && (
                <p role="status" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-info bg-info-subtle p-3 ds-type-body text-foreground">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    Conta só os horários marcados, cancelados e com presença registrada no CRM. O que é feito direto na agenda oficial (Clínica Total) ainda não chega aqui.
                </p>
            )}

            <StatsGrid items={stats} />

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Panel region="cancel-groups" title="Por que cancelaram" description="Pelo motivo escolhido ao cancelar (pela recepção ou pelo assistente no WhatsApp). Remarcações não contam.">
                    {report.cancelGroups.length === 0 ? <Empty>Nenhum cancelamento no período.</Empty> : (
                        <div className="space-y-5">
                            {report.cancelGroups.map((group) => (
                                <section key={group.key} aria-label={group.label} className="space-y-2">
                                    <h3 className="flex items-baseline justify-between gap-3 ds-type-body font-semibold text-foreground">
                                        <span>{group.label}</span>
                                        <span className="tabular-nums">{number(group.count)}</span>
                                    </h3>
                                    <ReasonList items={group.reasons} label={`Motivos: ${group.label}`} />
                                </section>
                            ))}
                        </div>
                    )}
                </Panel>
                <div className="space-y-6">
                    <Panel region="no-show-reasons" title="Por que faltaram" description="Motivo registrado pela recepção na tela Hoje, depois de falar com a pessoa.">
                        {report.noShowReasons.length === 0 ? <Empty>Nenhuma falta no período.</Empty> : <ReasonList items={report.noShowReasons} label="Motivos das faltas" />}
                    </Panel>
                    <Panel region="end-reasons" title="Por que o acompanhamento terminou" description="Pessoas que foram para “Encerrado / alta” no período, pelo motivo escolhido na ficha.">
                        {report.endReasons.length === 0 ? <Empty>Ninguém encerrou no período.</Empty> : <ReasonList items={report.endReasons} label="Motivos do encerramento" />}
                    </Panel>
                </div>
            </div>

            <Panel region="attendance-professionals" title="Por profissional" description="Sessões do período. “Desmarcou” é quando a clínica ou o profissional cancelou. “Seguem” mostra, dos pacientes que começaram com o profissional há pelo menos 1 ou 3 meses, quantos continuaram vindo depois disso.">
                <ProfessionalTable rows={report.professionals} />
            </Panel>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3">
                <Panel region="weekdays" title="Por dia da semana" description="Porcentagem das sessões de cada dia.">
                    <SlotTable rows={report.weekdays} label="Dia" caption="Cancelamentos e faltas por dia da semana" />
                </Panel>
                <Panel region="day-parts" title="Por horário" description="Porcentagem das sessões de cada parte do dia.">
                    <SlotTable rows={report.dayParts} label="Horário" caption="Cancelamentos e faltas por horário" />
                </Panel>
                {report.units.length > 0 && (
                    <Panel region="units" title="Por unidade" description="Porcentagem das sessões de cada unidade.">
                        <SlotTable rows={report.units} label="Unidade" caption="Cancelamentos e faltas por unidade" />
                    </Panel>
                )}
            </div>

            <Panel region="attendance-patients" title="Pacientes que mais cancelam ou faltam" description={`Cancelaram ou faltaram em metade ou mais das sessões do período (com pelo menos ${ATTENDANCE_RULES.riskMinSessions} sessões).`}>
                {report.patients.length === 0 ? <Empty>Nenhum paciente nessa situação no período.</Empty> : (
                    <ul className="divide-y divide-border rounded-[var(--radius-control)] border border-border">
                        {report.patients.map((item) => (
                            <li key={item.leadId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-3">
                                <span className="min-w-0">
                                    <Link href={`/leads?lead=${item.leadId}`} className="focus-ring rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                                    <span className="block ds-type-label text-muted-foreground">
                                        Cancelou {item.frequency.cancelled} e faltou {item.frequency.noShow} de {item.frequency.sessions} sessões
                                        {item.professionals.length ? ` · ${item.professionals.join(', ')}` : ''}
                                    </span>
                                    {item.frequency.topReason && <span className="block ds-type-label text-muted-foreground">Motivo mais comum: {item.frequency.topReason}</span>}
                                </span>
                                <span className="ds-type-body font-semibold tabular-nums text-warning-readable">{item.frequency.missRate === null ? '—' : percent(Math.round(item.frequency.missRate * 1000) / 10)}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>

            <Panel region="patient-comments" title="O que os pacientes disseram" description="Quando o assistente cancela pelo WhatsApp, ele pergunta o motivo com gentileza. As respostas ficam só aqui, para administradores.">
                {report.comments.length === 0 ? <Empty>Nenhum comentário no período.</Empty> : (
                    <ul className="space-y-3">
                        {report.comments.map((item, index) => (
                            <li key={`${item.at}-${index}`} className="space-y-1 rounded-[var(--radius-control)] border border-border p-3">
                                <p className="ds-type-label text-muted-foreground">{date(item.at)} · {item.reason} · {item.professionalName}</p>
                                <p className="ds-type-body text-foreground [overflow-wrap:anywhere]">“{item.note}”</p>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </div>
    );
}
