'use client';

import { useState } from 'react';
import Link from 'next/link';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';
import { clearPayoutGlosa, decidePayoutGlosa, loadPayoutStatement, markPayoutPaid, openPayoutInvoice, resendPayoutAlert, savePayoutSettings, sendPayoutStatement } from '@/app/(dashboard)/financeiro/repasses/actions';
import { PAYOUT_ALERT_LABELS, PAYOUT_COVERAGE_LABELS, PAYOUT_STATUS_LABELS, PAYOUT_PLACES, PAYOUT_PLACE_LABELS, dateLabel, percentFor, periodLabel } from '@/config/professional-payouts';
import { formatPrice } from '@/config/scheduling';
import type { GlosaItem, PayoutRow, PayoutStatementLine, ProfessionalPayoutService } from '@/services/ProfessionalPayoutService';

type Report = Awaited<ReturnType<typeof ProfessionalPayoutService.report>>;
const money = (cents: number) => formatPrice(cents / 100);
const input = 'rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';

/** Monthly payouts of the professionals: closing rules, the alert on WhatsApp, the invoice received and the payment. */
export function PayoutsContent({ report, error }: { report: Report | null; error: string | null }) {
    const { can } = usePermissions();
    const canChange = can('billing:confirm');
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Repasses" description="No fechamento do mês, o profissional recebe o aviso no WhatsApp para emitir a nota fiscal e enviá-la de volta. Depois de conferir a nota, o Financeiro marca o repasse como pago." />
        {error && <p role="alert" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body">{error}</p>}
        {report && <>
            <Settings report={report} canChange={canChange} />
            <Unpriced unpriced={report.unpriced} closingDay={Math.min(report.settings.closingDay, report.settings.planClosingDay ?? report.settings.closingDay)} />
            <Glosas items={report.glosas} canChange={canChange} />
            {report.rows.length === 0
                ? <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">Nenhum repasse ainda. O primeiro é criado no dia de fechamento, com as sessões atendidas no mês anterior.</p>
                : <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
                    <table className="w-full ds-type-label">
                        <caption className="sr-only">Repasses por profissional e mês</caption>
                        <thead><tr className="text-left text-muted-foreground">
                            <th scope="col" className="p-2">Mês</th><th scope="col" className="p-2">Profissional</th><th scope="col" className="p-2">Tipo</th><th scope="col" className="p-2 text-right">Sessões</th>
                            <th scope="col" className="p-2 text-right">Base</th><th scope="col" className="p-2 text-right">Repasse</th><th scope="col" className="p-2">Situação</th><th scope="col" className="p-2">Demonstrativo</th>{canChange && <th scope="col" className="p-2">Ação</th>}
                        </tr></thead>
                        <tbody>{report.rows.map((row) => <Row key={row.id} row={row} canChange={canChange} />)}</tbody>
                    </table>
                </div>}
        </>}
    </div>;
}

function Settings({ report, canChange }: { report: Report; canChange: boolean }) {
    const [enabled, setEnabled] = useState(report.settings.enabled);
    const [day, setDay] = useState(String(report.settings.closingDay));
    const [planDay, setPlanDay] = useState(report.settings.planClosingDay === null ? '' : String(report.settings.planClosingDay));
    const [dueDays, setDueDays] = useState(String(report.settings.invoiceDueDays));
    const [remindDays, setRemindDays] = useState(String(report.settings.reminderEveryDays));
    const [payDays, setPayDays] = useState(String(report.settings.paymentDays));
    const [base, setBase] = useState(String(report.settings.defaultPercent).replace('.', ','));
    const [own, setOwn] = useState<Record<string, string>>(Object.fromEntries(Object.entries(report.settings.percents).map(([id, value]) => [id, String(value).replace('.', ',')])));
    const [table, setTable] = useState<Record<string, Record<string, string>>>(Object.fromEntries(Object.entries(report.settings.servicePercents)
        .map(([id, cells]) => [id, Object.fromEntries(Object.entries(cells).map(([place, value]) => [place, String(value).replace('.', ',')]))])));
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const save = async () => {
        setBusy(true); setMessage('');
        try {
            const percents = Object.fromEntries(Object.entries(own).filter(([, value]) => value.trim()).map(([id, value]) => [id, Number(value.replace(',', '.'))]));
            const servicePercents = Object.fromEntries(Object.entries(table).map(([id, cells]) => [id, Object.fromEntries(Object.entries(cells).filter(([, value]) => value.trim()).map(([place, value]) => [place, Number(value.replace(',', '.'))]))]));
            const result = await savePayoutSettings({
                enabled, closingDay: Number(day), planClosingDay: planDay.trim() ? Number(planDay) : null, invoiceDueDays: Number(dueDays),
                reminderEveryDays: Number(remindDays), paymentDays: Number(payDays), defaultPercent: Number(base.replace(',', '.')), percents, servicePercents,
            });
            setMessage(result.success ? 'Salvo.' : result.error);
        } catch { setMessage('Não foi possível salvar.'); } finally { setBusy(false); }
    };
    const missingPhone = report.professionals.filter((item) => !item.hasPhone);
    return <section className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4" aria-labelledby="payout-rules">
        <h2 id="payout-rules" className="ds-type-body font-semibold">Regras do repasse</h2>
        <label className="flex items-center gap-2 ds-type-body"><input type="checkbox" checked={enabled} disabled={!canChange} onChange={(event) => setEnabled(event.target.checked)} className="accent-[var(--primary)]" />Avisar os profissionais no fechamento do mês</label>
        <div className="flex flex-wrap gap-3">
            <label className="ds-type-label">Dia do fechamento (1 a 28)<input inputMode="numeric" value={day} disabled={!canChange} onChange={(event) => setDay(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
            <label className="ds-type-label">Fechamento do convênio (vazio = igual ao particular)<input inputMode="numeric" value={planDay} disabled={!canChange} onChange={(event) => setPlanDay(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
            <label className="ds-type-label">Prazo para enviar a nota (dias)<input inputMode="numeric" value={dueDays} disabled={!canChange} onChange={(event) => setDueDays(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
            <label className="ds-type-label">Repetir o aviso a cada (dias, 0 = não)<input inputMode="numeric" value={remindDays} disabled={!canChange} onChange={(event) => setRemindDays(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
            <label className="ds-type-label">Pagar em até (dias após a nota)<input inputMode="numeric" value={payDays} disabled={!canChange} onChange={(event) => setPayDays(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
            <label className="ds-type-label">Percentual padrão (%)<input inputMode="decimal" value={base} disabled={!canChange} onChange={(event) => setBase(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
        </div>
        {report.services.length > 0 && <div className="space-y-2">
            <p className="ds-type-label text-muted-foreground">Percentual por serviço e local do atendimento (clínica, consultório do profissional ou online). Campo vazio usa o percentual padrão. O percentual próprio de um profissional, se existir, vale no lugar desta tabela.</p>
            <div className="overflow-x-auto"><table className="w-full ds-type-label">
                <caption className="sr-only">Percentual do repasse por serviço e local</caption>
                <thead><tr className="text-left text-muted-foreground"><th scope="col" className="p-1">Serviço</th>{PAYOUT_PLACES.map((place) => <th key={place} scope="col" className="p-1">{PAYOUT_PLACE_LABELS[place]} (%)</th>)}</tr></thead>
                <tbody>{report.services.map((service) => <tr key={service.id}>
                    <th scope="row" className="p-1 text-left font-medium">{service.name}</th>
                    {PAYOUT_PLACES.map((place) => <td key={place} className="p-1">
                        <input inputMode="decimal" aria-label={`${service.name}, ${PAYOUT_PLACE_LABELS[place]} (%)`} placeholder={String(report.settings.defaultPercent).replace('.', ',')} value={table[service.id]?.[place] ?? ''} disabled={!canChange}
                            onChange={(event) => setTable((current) => ({ ...current, [service.id]: { ...current[service.id], [place]: event.target.value } }))} className={`block w-24 ${input}`} /></td>)}
                </tr>)}</tbody>
            </table></div>
        </div>}
        {report.professionals.length > 0 && <div className="space-y-2">
            <p className="ds-type-label text-muted-foreground">Por profissional (opcional): percentual único que vale no lugar da tabela acima. Campo vazio usa a tabela.</p>
            {report.professionals.map((item) => <fieldset key={item.id} className="grid gap-2 rounded-[var(--radius-control)] border border-border p-2">
                <legend className="px-1 ds-type-label font-medium">{item.name}</legend>
                <label className="ds-type-label">Percentual (%)
                    <input inputMode="decimal" placeholder={`Padrão: ${String(percentFor(report.settings, item.id)).replace('.', ',')}`} value={own[item.id] ?? ''} disabled={!canChange}
                        onChange={(event) => setOwn((current) => ({ ...current, [item.id]: event.target.value }))} className={`mt-1 block w-full ${input}`} /></label>
            </fieldset>)}
        </div>}
        {missingPhone.length > 0 && <p role="note" className="text-metadata-ui text-warning-readable">Sem WhatsApp cadastrado (Configurações → Agenda → Profissionais): {missingPhone.map((item) => item.name).join(', ')}.</p>}
        <p role="note" className="text-metadata-ui text-muted-foreground">O valor é o percentual sobre as sessões atendidas do mês: o valor particular de cada sessão ou, em convênio, o valor do plano registrado em “Valor da consulta”. Sessões sem valor registrado ficam de fora e são mostradas na linha. O dia de fechamento é o mesmo para todos os profissionais, com um dia próprio opcional para o convênio (por exemplo, depois que o plano paga). O aviso informa o prazo da nota e é repetido até 3 vezes enquanto a nota não chegar; ao receber a nota, o profissional é informado da data prevista de pagamento. O aviso sai pelo WhatsApp conectado da clínica. Com o número oficial, só vai se o profissional escreveu nas últimas 24 horas; com a linha Evolution, sai sempre. A nota deve ser enviada em PDF ou foto.</p>
        {canChange && <div className="flex items-center gap-3"><Button type="button" size="sm" disabled={busy} onClick={() => void save()}>Salvar regras</Button>{message && <span role="status" className="ds-type-label">{message}</span>}</div>}
    </section>;
}

/** Attended sessions with no value yet: they can still be priced in the Agenda; once the payout closes its values are frozen. */
function Unpriced({ unpriced, closingDay }: { unpriced: Report['unpriced']; closingDay: number }) {
    const { can } = usePermissions();
    const inAgenda = can('leads:edit');
    if (!unpriced.total) return null;
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
    return <section className="space-y-2 rounded-[var(--radius-panel)] border border-border bg-card p-4" aria-labelledby="payout-unpriced">
        <h2 id="payout-unpriced" className="ds-type-body font-semibold">Sessões atendidas sem valor ({unpriced.total})</h2>
        <p className="text-metadata-ui text-muted-foreground">Estas sessões ainda não têm valor registrado e ficariam fora do repasse. {inAgenda ? 'Abra a consulta na Agenda e registre o valor' : 'Peça à Recepção para registrar o valor na Agenda'} antes do fechamento (dia {closingDay} de cada mês): depois que o repasse é fechado, os valores ficam congelados e uma sessão com valor registrado depois não entra nele.</p>
        <div className="overflow-x-auto"><table className="w-full ds-type-label">
            <caption className="sr-only">Sessões atendidas sem valor registrado</caption>
            <thead><tr className="text-left text-muted-foreground">
                <th scope="col" className="p-2">Sessão</th><th scope="col" className="p-2">Profissional</th><th scope="col" className="p-2">Motivo</th>{inAgenda && <th scope="col" className="p-2">Agenda</th>}
            </tr></thead>
            <tbody>{unpriced.sessions.map((item) => <tr key={item.appointmentId} className="border-t border-border align-top">
                <td className="p-2">{date.format(new Date(`${item.day}T00:00:00Z`))}<span className="block text-muted-foreground">{item.patientName}{item.serviceName ? ` · ${item.serviceName}` : ''}</span></td>
                <td className="p-2">{item.professionalName}</td>
                <td className="p-2 text-warning-readable">{item.reason === 'plan_without_value' ? 'Plano sem o valor da consulta' : 'Sem valor registrado'}</td>
                {inAgenda && <td className="p-2"><Link className="underline" href={`/agenda?semana=${item.day}&dia=${item.day}`}>Abrir o dia<span className="sr-only"> de {item.patientName}, {item.professionalName}</span></Link></td>}
            </tr>)}</tbody>
        </table></div>
        {unpriced.total > unpriced.sessions.length && <p role="note" className="text-metadata-ui text-muted-foreground">Mostrando {unpriced.sessions.length} de {unpriced.total}.</p>}
    </section>;
}

/** Sessions a health plan refused (glosa): the payout of the professional does not change by itself; the Financeiro decides. */
function Glosas({ items, canChange }: { items: GlosaItem[]; canChange: boolean }) {
    if (!items.length) return null;
    const pending = items.filter((item) => !item.decision).length;
    return <section className="space-y-2 rounded-[var(--radius-panel)] border border-border bg-card p-4" aria-labelledby="payout-glosas">
        <h2 id="payout-glosas" className="ds-type-body font-semibold">Glosas do convênio{pending > 0 ? ` (${pending} para decidir)` : ''}</h2>
        <p className="text-metadata-ui text-muted-foreground">O profissional recebe pela sessão realizada, mesmo que o plano não pague. Para cada sessão que o plano recusou, decida: a clínica assume a perda, ou o valor que o profissional recebeu por ela é descontado do próximo repasse (o que não couber em um repasse passa para o seguinte).</p>
        <div className="overflow-x-auto"><table className="w-full ds-type-label">
            <caption className="sr-only">Sessões de convênio recusadas pelo plano</caption>
            <thead><tr className="text-left text-muted-foreground">
                <th scope="col" className="p-2">Sessão</th><th scope="col" className="p-2">Profissional</th><th scope="col" className="p-2">Motivo da glosa</th>
                <th scope="col" className="p-2 text-right">Repasse da sessão</th><th scope="col" className="p-2">Decisão</th>{canChange && <th scope="col" className="p-2">Ação</th>}
            </tr></thead>
            <tbody>{items.map((item) => <GlosaRow key={item.appointmentId} item={item} canChange={canChange} />)}</tbody>
        </table></div>
    </section>;
}

function GlosaRow({ item, canChange }: { item: GlosaItem; canChange: boolean }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const run = async (action: () => Promise<{ success: boolean; error?: string }>) => {
        setBusy(true); setError('');
        try {
            const result = await action();
            if (!result.success) { setError(result.error || 'Não foi possível concluir.'); return; }
            window.location.reload();
        } catch { setError('Não foi possível concluir.'); } finally { setBusy(false); }
    };
    const day = item.startsAt.slice(0, 10);
    const applied = item.appliedCents > 0;
    return <tr className="border-t border-border align-top">
        <td className="p-2">{dateLabel(day)}<span className="block text-muted-foreground">{item.patientName} · {item.serviceName}</span></td>
        <td className="p-2">{item.professionalName}</td>
        <td className="p-2">{item.reason || '—'}</td>
        <td className="p-2 text-right">{item.payoutCents === null ? 'sem valor' : money(item.payoutCents)}</td>
        <td className="p-2">
            {!item.decision && <span className="text-warning-readable">Para decidir</span>}
            {item.decision === 'clinic_absorbs' && <span className="font-medium">A clínica assume</span>}
            {item.decision === 'deduct' && <>
                <span className="font-medium">Descontar do profissional</span>
                <span className="block text-muted-foreground">{applied ? `${money(item.appliedCents)} de ${money(item.deductCents)} já descontado` : `${money(item.deductCents)} no próximo repasse`}</span>
            </>}
        </td>
        {canChange && <td className="space-y-1 p-2">
            {!item.decision && <div className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => decidePayoutGlosa(item.appointmentId, 'clinic_absorbs'))}>A clínica assume</Button>
                <Button type="button" size="sm" disabled={busy || !item.payoutCents} onClick={() => void run(() => decidePayoutGlosa(item.appointmentId, 'deduct'))}>Descontar do profissional</Button>
            </div>}
            {item.decision && !applied && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => clearPayoutGlosa(item.appointmentId))}>Desfazer decisão</Button>}
            {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        </td>}
    </tr>;
}

function Row({ row, canChange }: { row: PayoutRow; canChange: boolean }) {
    const [busy, setBusy] = useState(false);
    const [paying, setPaying] = useState(false);
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
    const [lines, setLines] = useState<{ items: PayoutStatementLine[]; timeZone: string } | null>(null);
    const [sent, setSent] = useState(false);
    const toggleLines = async () => {
        if (lines !== null) { setLines(null); return; }
        setBusy(true); setError('');
        try {
            const result = await loadPayoutStatement(row.id);
            if (result.success) setLines({ items: result.lines, timeZone: result.timeZone }); else setError(result.error);
        } catch { setError('Não foi possível abrir o demonstrativo.'); } finally { setBusy(false); }
    };
    const run = async (action: () => Promise<{ success: boolean; error?: string }>, reload = true) => {
        setBusy(true); setError('');
        try {
            const result = await action();
            if (!result.success) { setError(result.error || 'Não foi possível concluir.'); return; }
            if (reload) window.location.reload();
        } catch { setError('Não foi possível concluir.'); } finally { setBusy(false); }
    };
    const open = () => run(async () => {
        const result = await openPayoutInvoice(row.id);
        if (result.success) window.open(result.url, '_blank', 'noopener,noreferrer');
        return result;
    }, false);
    return <><tr className="border-t border-border align-top">
        <td className="p-2">{periodLabel(row.periodStart)}</td>
        <td className="p-2">{row.professionalName}</td>
        <td className="p-2">{PAYOUT_COVERAGE_LABELS[row.coverage]}</td>
        <td className="p-2 text-right">{row.sessions}{row.unpriced > 0 && <span className="block text-warning-readable">{row.unpriced} sem valor</span>}</td>
        <td className="p-2 text-right">{money(row.baseCents)}<span className="block text-muted-foreground">{String(row.percent).replace('.', ',')}%</span></td>
        <td className="p-2 text-right font-medium">{money(row.amountCents)}{row.deductionCents > 0 && <span className="block font-normal text-muted-foreground">já sem {money(row.deductionCents)} de glosa</span>}</td>
        <td className="p-2">
            <span className="font-medium">{PAYOUT_STATUS_LABELS[row.status]}</span>
            {row.status === 'waiting_invoice' && row.invoiceDueOn && <span className="block text-muted-foreground">Nota até {dateLabel(row.invoiceDueOn)}{row.remindersCount > 0 ? ` · ${row.remindersCount} lembrete(s)` : ''}</span>}
            {row.status === 'invoice_received' && row.expectedPayOn && <span className="block text-muted-foreground">Pagar até {dateLabel(row.expectedPayOn)}</span>}
            {row.status === 'waiting_invoice' && <span className={`block ${row.alertStatus === 'failed' || row.alertStatus === 'no_phone' ? 'text-warning-readable' : 'text-muted-foreground'}`}>{row.amountCents === 0 ? 'Sem valor para repassar' : PAYOUT_ALERT_LABELS[row.alertStatus]}</span>}
            {row.status === 'paid' && row.paidNote && <span className="block text-muted-foreground">{row.paidNote}</span>}
        </td>
        <td className="space-y-1 p-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} aria-expanded={lines !== null} onClick={() => void toggleLines()}>{lines === null ? 'Ver sessões' : 'Ocultar sessões'}</Button>
            <span className="flex gap-2">
                <a className="underline" href={`/api/financeiro/repasses/demonstrativo?repasse=${row.id}`} download>PDF</a>
                <a className="underline" href={`/api/financeiro/repasses/demonstrativo?repasse=${row.id}&formato=csv`} download>CSV</a>
            </span>
            {canChange && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => sendPayoutStatement(row.id), false).then(() => setSent(true))}>Enviar ao profissional</Button>}
            {sent && !error && <span role="status" className="block text-muted-foreground">Demonstrativo enviado.</span>}
        </td>
        {canChange && <td className="space-y-1 p-2">
            {row.status === 'waiting_invoice' && row.amountCents > 0 && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => resendPayoutAlert(row.id))}>{row.alertStatus === 'sent' ? 'Avisar de novo' : 'Avisar agora'}</Button>}
            {row.hasInvoice && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void open()}>Ver nota</Button>}
            {row.status === 'invoice_received' && !paying && <Button type="button" size="sm" onClick={() => setPaying(true)}>Marcar como paga</Button>}
            {paying && <div className="space-y-1">
                <label className="block">Observação (opcional)<input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} className={`ml-1 ${input}`} /></label>
                <div className="flex gap-1">
                    <Button type="button" size="sm" disabled={busy} onClick={() => void run(() => markPayoutPaid(row.id, note))}>Confirmar pagamento</Button>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setPaying(false)}>Cancelar</Button>
                </div>
            </div>}
            {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        </td>}
        {!canChange && row.hasInvoice && <td className="p-2"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void open()}>Ver nota</Button></td>}
    </tr>
    {!canChange && error && <tr><td colSpan={9} className="p-2"><p role="alert" className="text-destructive-readable">{error}</p></td></tr>}
    {lines !== null && <tr className="bg-muted/30"><td colSpan={9} className="p-2"><StatementLines row={row} items={lines.items} timeZone={lines.timeZone} /></td></tr>}
    </>;
}

/** The sessions a payout was built from: date, service, place and money, never the patient. */
function StatementLines({ row, items, timeZone }: { row: PayoutRow; items: PayoutStatementLine[]; timeZone: string }) {
    if (!items.length) return <p role="status" className="text-muted-foreground">Este repasse foi fechado antes do demonstrativo existir e não tem as sessões registradas.</p>;
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit' });
    const time = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' });
    return <table className="w-full ds-type-label">
        <caption className="sr-only">Sessões do repasse de {row.professionalName} em {periodLabel(row.periodStart)}</caption>
        <thead><tr className="text-left text-muted-foreground">
            <th scope="col" className="p-1">Data</th><th scope="col" className="p-1">Serviço</th><th scope="col" className="p-1">Local</th>
            <th scope="col" className="p-1 text-right">Sessão</th><th scope="col" className="p-1 text-right">Percentual</th><th scope="col" className="p-1 text-right">Repasse</th>
        </tr></thead>
        <tbody>{items.map((item, index) => <tr key={index} className="border-t border-border">
            <td className="p-1">{date.format(new Date(item.startsAt))} {time.format(new Date(item.startsAt))}</td>
            <td className="p-1">{item.serviceName || '—'}</td>
            <td className="p-1">{PAYOUT_PLACE_LABELS[item.place]}</td>
            <td className="p-1 text-right">{item.baseCents === null ? <span className="text-warning-readable">sem valor</span> : money(item.baseCents)}</td>
            <td className="p-1 text-right">{item.percent === null ? '—' : `${String(item.percent).replace('.', ',')}%`}</td>
            <td className="p-1 text-right">{item.amountCents === null ? '—' : money(item.amountCents)}</td>
        </tr>)}</tbody>
        <tfoot><tr className="border-t border-border font-medium">
            <td className="p-1" colSpan={3}>Total ({row.sessions} sessões)</td><td className="p-1 text-right">{money(row.baseCents)}</td><td />
            <td className="p-1 text-right">{money(row.amountCents + row.deductionCents)}</td>
        </tr>{row.deductionCents > 0 && <tr><td className="p-1" colSpan={5}>Desconto de sessões recusadas pelo plano</td><td className="p-1 text-right">−{money(row.deductionCents)}</td></tr>}</tfoot>
    </table>;
}
