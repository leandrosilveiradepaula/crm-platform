import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { AGE_BUCKETS, AGE_BUCKET_LABELS, ageBucket, filterDelinquency, type DelinquencyFilter } from '@/lib/finance/receivables';
import { calendarDate } from '@/lib/finance/statement';
import type { Delinquency, DelinquencyRow } from '@/services/PatientReceivableService';

const cardClass = 'rounded-[var(--radius-panel)] border border-border bg-card p-4';
const fieldClass = 'mt-1 block rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';
const money = (cents: number) => formatPrice(cents / 100);
const total = (rows: DelinquencyRow[]) => rows.reduce((sum, row) => sum + row.overdueCents, 0);

const REMINDER_PROBLEMS: Record<string, string> = {
    consent_missing_or_revoked: 'sem autorização', phone_changed_since_consent: 'telefone mudou desde a autorização', phone_missing: 'sem telefone',
    whatsapp_not_connected: 'WhatsApp desconectado', approved_template_required_outside_24h: 'falta o modelo aprovado',
};

function reminderText(row: DelinquencyRow, date: Intl.DateTimeFormat): string | null {
    const reminder = row.lastReminder;
    if (!reminder) return null;
    const when = date.format(new Date(reminder.attemptedAt));
    if (reminder.status === 'sent') return `Último lembrete em ${when}.`;
    if (reminder.status === 'sending') return 'Lembrete em envio.';
    if (reminder.status === 'failed') return `Lembrete de ${when} falhou: confira a conversa.`;
    return `Lembrete não enviado em ${when}: ${REMINDER_PROBLEMS[reminder.detail ?? ''] ?? 'confira o cadastro e o canal'}.`;
}

export function DelinquencyContent({ report, filter }: { report: Delinquency | null; filter: DelinquencyFilter }) {
    const rows = report ? filterDelinquency(report.rows, filter) : [];
    const plans = [...new Set((report?.rows ?? []).flatMap((row) => row.planName ? [row.planName] : []))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const date = report ? new Intl.DateTimeFormat('pt-BR', { timeZone: report.timeZone, dateStyle: 'short', timeStyle: 'short' }) : null;
    const query = new URLSearchParams({
        ...(filter.bucket ? { faixa: filter.bucket } : {}), ...(filter.plan ? { plano: filter.plan } : {}), ...(filter.search ? { busca: filter.search } : {}),
    });
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Inadimplência" description="Pacientes com valor vencido: quanto devem e há quantos dias.">
            {report && <Button asChild variant="outline" size="sm"><a href={`/api/financeiro/inadimplencia?${query}`}>Baixar CSV</a></Button>}
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/saldos">Cobranças</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/conciliacao">Conciliação Pix</Link></Button>
        </PageHeader>
        {!report ? <p role="alert" className={`${cardClass} ds-type-body`}>Não foi possível carregar a inadimplência.</p> : <>
            <p role="note" className={`${cardClass} ds-type-body text-muted-foreground`}>
                A baixa depende do extrato bancário. {report.statementThrough ? `Extrato importado até ${calendarDate(report.statementThrough)}; depois dessa data um paciente listado pode já ter pago.` : 'Não há extrato importado em todas as contas; um paciente listado pode já ter pago.'} O atraso conta do vencimento do Pix; consultas sem Pix seguem o vencimento atual do plano.
            </p>
            {!report.complete && <p role="alert" className={`${cardClass} ds-type-body text-warning-readable`}>A lista pode estar incompleta: há registros a revisar em Cobranças.</p>}
            {!report.startsOn && <p role="note" className={`${cardClass} ds-type-body text-muted-foreground`}>A data de início das cobranças ainda não foi definida: só aparecem cobranças Pix já emitidas.</p>}
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {AGE_BUCKETS.map((bucket) => {
                    const own = report.rows.filter((row) => ageBucket(row.daysLate) === bucket);
                    return <div key={bucket} className={cardClass}>
                        <dt className="ds-type-label text-muted-foreground">{AGE_BUCKET_LABELS[bucket]}</dt>
                        <dd className="ds-type-body font-semibold text-foreground">{money(total(own))} <span className="ds-type-label font-normal text-muted-foreground">{own.length} paciente(s)</span></dd>
                    </div>;
                })}
            </dl>
            <form method="get" className={`${cardClass} flex flex-wrap items-end gap-3`}>
                <label className="ds-type-label">Atraso
                    <select name="faixa" defaultValue={filter.bucket ?? ''} className={fieldClass}>
                        <option value="">Qualquer</option>
                        {AGE_BUCKETS.map((bucket) => <option key={bucket} value={bucket}>{AGE_BUCKET_LABELS[bucket]}</option>)}
                    </select>
                </label>
                <label className="ds-type-label">Plano
                    <select name="plano" defaultValue={filter.plan ?? ''} className={fieldClass}>
                        <option value="">Todos</option>
                        {plans.map((plan) => <option key={plan} value={plan}>{plan}</option>)}
                    </select>
                </label>
                <label className="ds-type-label">Paciente ou responsável<input type="search" name="busca" defaultValue={filter.search} maxLength={80} className={fieldClass} /></label>
                <Button type="submit" size="sm">Filtrar</Button>
                {query.size > 0 && <Button asChild variant="outline" size="sm"><Link href="/financeiro/inadimplencia">Limpar</Link></Button>}
            </form>
            <p className="ds-type-label text-muted-foreground">{rows.length} paciente(s), {money(total(rows))} em atraso.</p>
            {!rows.length ? <p className={`${cardClass} ds-type-body text-muted-foreground`}>{report.rows.length ? 'Ninguém neste filtro.' : 'Nenhum valor vencido.'}</p>
                : <ul aria-label="Pacientes em atraso" className="space-y-2">
                    {rows.map((row) => <li key={row.patientId} className={cardClass}>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                            <p className="ds-type-body font-semibold text-foreground">{row.patientName}
                                {row.guardianName && <span className="ml-2 font-normal text-muted-foreground">Responsável: {row.guardianName}</span>}
                            </p>
                            <strong className="ds-type-body text-destructive-readable">{money(row.overdueCents)} · {row.daysLate} dia(s)</strong>
                        </div>
                        <p className="mt-1 ds-type-label text-muted-foreground">
                            {row.planName ?? 'Sem plano identificado'} · vencimento mais antigo {calendarDate(row.oldestDueOn)}
                            {row.pixCount > 0 && ` · ${row.pixCount} Pix vencido(s)`}{row.unsentPixCount > 0 && `, ${row.unsentPixCount} não enviado(s)`}
                            {row.looseSessions > 0 && ` · ${row.looseSessions} consulta(s) sem Pix`}
                            {row.oldestSessionAt && ` · consulta mais antiga ${date!.format(new Date(row.oldestSessionAt))}`}
                        </p>
                        {(row.proofReceived || row.creditToConfirm) && <p className="mt-1 ds-type-label text-warning-readable">
                            {row.proofReceived && 'Comprovante aguardando o extrato. '}{row.creditToConfirm && 'Há crédito de mesmo valor no extrato: confira na Conciliação Pix.'}
                        </p>}
                        {(row.inReview || row.unpricedSessions > 0 || row.creditCents > 0) && <p className="mt-1 ds-type-label text-warning-readable">
                            {row.inReview && 'Em revisão em Cobranças. '}{row.unpricedSessions > 0 && `${row.unpricedSessions} consulta(s) sem preço. `}{row.creditCents > 0 && `Crédito não aplicado: ${money(row.creditCents)}.`}
                        </p>}
                        {reminderText(row, date!) && <p className="mt-1 ds-type-label text-muted-foreground">{reminderText(row, date!)}</p>}
                        <p className="mt-2 ds-type-label"><Link className="text-primary underline-offset-2 hover:underline" href={`/financeiro/extrato?paciente=${row.patientId}`}>Ver extrato</Link></p>
                    </li>)}
                </ul>}
        </>}
    </div>;
}
