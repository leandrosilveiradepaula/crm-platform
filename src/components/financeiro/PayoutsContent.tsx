'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';
import { markPayoutPaid, openPayoutInvoice, resendPayoutAlert, savePayoutSettings } from '@/app/(dashboard)/financeiro/repasses/actions';
import { PAYOUT_ALERT_LABELS, PAYOUT_STATUS_LABELS, percentFor, periodLabel } from '@/config/professional-payouts';
import { formatPrice } from '@/config/scheduling';
import type { PayoutRow, ProfessionalPayoutService } from '@/services/ProfessionalPayoutService';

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
            {report.rows.length === 0
                ? <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-4 ds-type-body text-muted-foreground">Nenhum repasse ainda. O primeiro é criado no dia de fechamento, com as sessões atendidas no mês anterior.</p>
                : <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
                    <table className="w-full ds-type-label">
                        <caption className="sr-only">Repasses por profissional e mês</caption>
                        <thead><tr className="text-left text-muted-foreground">
                            <th scope="col" className="p-2">Mês</th><th scope="col" className="p-2">Profissional</th><th scope="col" className="p-2 text-right">Sessões</th>
                            <th scope="col" className="p-2 text-right">Base</th><th scope="col" className="p-2 text-right">Repasse</th><th scope="col" className="p-2">Situação</th>{canChange && <th scope="col" className="p-2">Ação</th>}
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
    const [base, setBase] = useState(String(report.settings.defaultPercent).replace('.', ','));
    const [own, setOwn] = useState<Record<string, string>>(Object.fromEntries(Object.entries(report.settings.percents).map(([id, value]) => [id, String(value).replace('.', ',')])));
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const save = async () => {
        setBusy(true); setMessage('');
        try {
            const percents = Object.fromEntries(Object.entries(own).filter(([, value]) => value.trim()).map(([id, value]) => [id, Number(value.replace(',', '.'))]));
            const result = await savePayoutSettings({ enabled, closingDay: Number(day), defaultPercent: Number(base.replace(',', '.')), percents });
            setMessage(result.success ? 'Salvo.' : result.error);
        } catch { setMessage('Não foi possível salvar.'); } finally { setBusy(false); }
    };
    const missingPhone = report.professionals.filter((item) => !item.hasPhone);
    return <section className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4" aria-labelledby="payout-rules">
        <h2 id="payout-rules" className="ds-type-body font-semibold">Regras do repasse</h2>
        <label className="flex items-center gap-2 ds-type-body"><input type="checkbox" checked={enabled} disabled={!canChange} onChange={(event) => setEnabled(event.target.checked)} className="accent-[var(--primary)]" />Avisar os profissionais no fechamento do mês</label>
        <div className="flex flex-wrap gap-3">
            <label className="ds-type-label">Dia do fechamento (1 a 28)<input inputMode="numeric" value={day} disabled={!canChange} onChange={(event) => setDay(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
            <label className="ds-type-label">Percentual padrão (%)<input inputMode="decimal" value={base} disabled={!canChange} onChange={(event) => setBase(event.target.value)} className={`mt-1 block w-24 ${input}`} /></label>
        </div>
        {report.professionals.length > 0 && <div className="grid gap-2 sm:grid-cols-2">
            {report.professionals.map((item) => <label key={item.id} className="ds-type-label">{item.name} (%)
                <input inputMode="decimal" placeholder={`Padrão: ${String(percentFor(report.settings, item.id)).replace('.', ',')}`} value={own[item.id] ?? ''} disabled={!canChange}
                    onChange={(event) => setOwn((current) => ({ ...current, [item.id]: event.target.value }))} className={`mt-1 block w-full ${input}`} /></label>)}
        </div>}
        {missingPhone.length > 0 && <p role="note" className="text-metadata-ui text-warning-readable">Sem WhatsApp cadastrado (Configurações → Agenda → Profissionais): {missingPhone.map((item) => item.name).join(', ')}.</p>}
        <p role="note" className="text-metadata-ui text-muted-foreground">O valor é o percentual sobre as sessões atendidas do mês: o valor particular de cada sessão ou, em convênio, o valor do plano registrado em “Valor da consulta”. Sessões sem valor registrado ficam de fora e são mostradas na linha. O aviso sai pelo WhatsApp conectado da clínica. Com o número oficial, só vai se o profissional escreveu nas últimas 24 horas; com a linha Evolution, sai sempre. A nota deve ser enviada em PDF ou foto.</p>
        {canChange && <div className="flex items-center gap-3"><Button type="button" size="sm" disabled={busy} onClick={() => void save()}>Salvar regras</Button>{message && <span role="status" className="ds-type-label">{message}</span>}</div>}
    </section>;
}

function Row({ row, canChange }: { row: PayoutRow; canChange: boolean }) {
    const [busy, setBusy] = useState(false);
    const [paying, setPaying] = useState(false);
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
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
    return <tr className="border-t border-border align-top">
        <td className="p-2">{periodLabel(row.periodStart)}</td>
        <td className="p-2">{row.professionalName}</td>
        <td className="p-2 text-right">{row.sessions}{row.unpriced > 0 && <span className="block text-warning-readable">{row.unpriced} sem valor</span>}</td>
        <td className="p-2 text-right">{money(row.baseCents)}<span className="block text-muted-foreground">{String(row.percent).replace('.', ',')}%</span></td>
        <td className="p-2 text-right font-medium">{money(row.amountCents)}</td>
        <td className="p-2">
            <span className="font-medium">{PAYOUT_STATUS_LABELS[row.status]}</span>
            {row.status === 'waiting_invoice' && <span className={`block ${row.alertStatus === 'failed' || row.alertStatus === 'no_phone' ? 'text-warning-readable' : 'text-muted-foreground'}`}>{row.amountCents === 0 ? 'Sem valor para repassar' : PAYOUT_ALERT_LABELS[row.alertStatus]}</span>}
            {row.status === 'paid' && row.paidNote && <span className="block text-muted-foreground">{row.paidNote}</span>}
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
    </tr>;
}
