'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cancelPackage, confirmPackagePayment, savePackageCatalog } from '@/app/(dashboard)/financeiro/pacotes/actions';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PACKAGE_CATALOG_MAX, PACKAGE_LABEL_MAX, PACKAGE_STATUS_LABELS, type PackageCatalogItem } from '@/config/patient-packages';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import { calendarDate } from '@/lib/finance/statement';
import type { PackageCandidate, PackageReport, PackageSale } from '@/services/PatientPackageService';
import { SendPackagePixButton } from './SendPackagePixButton';
import { ACKNOWLEDGEMENTS } from './statement-acknowledgements';

const cardClass = 'rounded-[var(--radius-panel)] border border-border bg-card p-4';
const CHECK = 'mt-1 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const BOX = 'flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable';

function ConfirmButton({ sale, candidate }: { sale: PackageSale; candidate: PackageCandidate }) {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [checked, setChecked] = useState<string[]>([]);
    const pending = candidate.reviewReasons.some((reason) => !checked.includes(reason));
    const confirm = async () => {
        setSaving(true);
        setError(null);
        const result = await confirmPackagePayment(sale.id, candidate.creditId, checked)
            .catch(() => ({ success: false as const, error: 'Não foi possível confirmar. Atualize a tela e confira o crédito no banco.' }));
        setSaving(false);
        if (!result.success) { setError(result.error); return; }
        setOpen(false);
        router.refresh();
    };
    return <>
        <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setChecked([]); setOpen(true); }}>
            Confirmar crédito de {calendarDate(candidate.postedOn)}
        </Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Confirmar pagamento do pacote</DialogTitle>
                    <DialogDescription>
                        Localize o crédito no extrato bancário antes de confirmar. O comprovante do paciente sozinho não vale. Ao confirmar, {formatPrice(sale.amountCents / 100)} viram crédito de {sale.patientName}.
                    </DialogDescription>
                </DialogHeader>
                <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 ds-type-label sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">Paciente</dt><dd className="font-medium text-foreground">{sale.patientName}</dd></div>
                    <div><dt className="text-muted-foreground">Pacote</dt><dd className="font-medium text-foreground">{sale.label}</dd></div>
                    <div><dt className="text-muted-foreground">Valor</dt><dd className="font-semibold text-foreground">{formatPrice(sale.amountCents / 100)}</dd></div>
                    <div><dt className="text-muted-foreground">Crédito do extrato</dt><dd className="font-medium text-foreground">{calendarDate(candidate.postedOn)}{candidate.reference && ` · ${candidate.reference}`}</dd></div>
                </dl>
                {candidate.reviewReasons.map((reason) => <label key={reason} className={BOX}>
                    <input type="checkbox" className={CHECK} checked={checked.includes(reason)} disabled={saving}
                        onChange={(event) => setChecked((current) => event.target.checked ? [...current, reason] : current.filter((value) => value !== reason))} />
                    <span>{ACKNOWLEDGEMENTS[reason]}</span>
                </label>)}
                {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving || pending} onClick={() => void confirm()}>{saving ? 'Salvando…' : 'Conferi o crédito no extrato'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}

function CancelButton({ sale }: { sale: PackageSale }) {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const cancel = async () => {
        setSaving(true);
        setError(null);
        const result = await cancelPackage(sale.id).catch(() => ({ success: false as const, error: 'Não foi possível cancelar o pacote.' }));
        setSaving(false);
        if (!result.success) { setError(result.error); return; }
        setOpen(false);
        router.refresh();
    };
    return <>
        <Button type="button" variant="ghost" size="sm" onClick={() => { setError(null); setOpen(true); }}>Cancelar pacote</Button>
        <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Cancelar pacote</DialogTitle>
                    <DialogDescription>
                        O Pix deste pacote deixa de valer para o CRM. Se o paciente pagar mesmo assim, o crédito fica sem uso no extrato para você devolver ou lançar de novo.
                    </DialogDescription>
                </DialogHeader>
                <p className="ds-type-label text-foreground">{sale.patientName} · {sale.label} · {formatPrice(sale.amountCents / 100)}</p>
                {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Voltar</Button>
                    <Button type="button" disabled={saving} onClick={() => void cancel()}>{saving ? 'Cancelando…' : 'Cancelar o pacote'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>;
}

const inputClass = 'mt-1 block w-full rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';
const centsText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** The packages the clinic sells with a fixed name and amount; they fill in the sale form on the patient's record. */
function CatalogEditor({ catalog, canChange }: { catalog: PackageCatalogItem[]; canChange: boolean }) {
    const router = useRouter();
    const [rows, setRows] = useState(() => catalog.map((item) => ({ label: item.label, amount: centsText(item.amountCents) })));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const edit = (index: number, patch: Partial<{ label: string; amount: string }>) => {
        setSaved(false);
        setRows((current) => current.map((row, at) => at === index ? { ...row, ...patch } : row));
    };
    const save = async () => {
        setSaving(true);
        setError(null);
        setSaved(false);
        const result = await savePackageCatalog(rows).catch(() => ({ success: false as const, error: 'Não foi possível salvar o catálogo de pacotes.' }));
        setSaving(false);
        if (!result.success) { setError(result.error); return; }
        setRows(result.items.map((item) => ({ label: item.label, amount: centsText(item.amountCents) })));
        setSaved(true);
        router.refresh();
    };
    return <section aria-label="Catálogo de pacotes" className={`${cardClass} space-y-3`}>
        <div>
            <h2 className="ds-type-body font-semibold text-foreground">Catálogo de pacotes</h2>
            <p className="ds-type-label text-muted-foreground">Nome e valor de cada pacote que a clínica vende. Na ficha do paciente, escolher um item preenche a venda; o valor ainda pode ser ajustado. Pacotes já vendidos não mudam.</p>
        </div>
        {!rows.length && <p className="ds-type-label text-muted-foreground">Nenhum pacote no catálogo.</p>}
        {rows.length > 0 && <ul aria-label="Pacotes do catálogo" className="space-y-2">
            {rows.map((row, index) => canChange
                ? <li key={index} className="grid gap-2 ds-type-label sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                    <label>Nome do pacote<input className={inputClass} value={row.label} maxLength={PACKAGE_LABEL_MAX} disabled={saving}
                        onChange={(event) => edit(index, { label: event.target.value })} /></label>
                    <label>Valor (R$)<input className={inputClass} value={row.amount} inputMode="decimal" maxLength={10} disabled={saving}
                        onChange={(event) => edit(index, { amount: event.target.value })} /></label>
                    <Button type="button" variant="ghost" size="sm" disabled={saving}
                        onClick={() => { setSaved(false); setRows((current) => current.filter((_, at) => at !== index)); }}>Remover</Button>
                </li>
                : <li key={index} className="ds-type-label text-foreground">{row.label} · R$ {row.amount}</li>)}
        </ul>}
        {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
        {saved && <p role="status" className="ds-type-label text-foreground">Catálogo salvo.</p>}
        {canChange && <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={saving || rows.length >= PACKAGE_CATALOG_MAX}
                onClick={() => { setSaved(false); setRows((current) => [...current, { label: '', amount: '' }]); }}>Adicionar pacote</Button>
            <Button type="button" size="sm" disabled={saving} onClick={() => void save()}>{saving ? 'Salvando…' : 'Salvar catálogo'}</Button>
        </div>}
    </section>;
}

export function PackageSalesContent({ report, error }: { report: PackageReport | null; error: string | null }) {
    const { can } = usePermissions();
    const canChange = can('billing:confirm');
    const day = new Intl.DateTimeFormat('pt-BR', { timeZone: report?.timeZone ?? 'America/Sao_Paulo', dateStyle: 'short' });
    return <div className="flex-1 space-y-4 pb-10">
        <PageHeader title="Pacotes de sessões" description="Pacotes pagos antes das consultas. O valor vira crédito do paciente só depois que o crédito do extrato é conferido.">
            <Button asChild variant="outline" size="sm"><Link href="/financeiro/conciliacao">Conciliação Pix</Link></Button>
        </PageHeader>
        {error || !report ? <p role="alert" className={`${cardClass} ds-type-body`}>{error ?? 'Não foi possível carregar os pacotes.'}</p> : <>
            <p className={`${cardClass} ds-type-label text-muted-foreground`}>
                Para vender um pacote, abra a ficha do paciente, aba financeira. O Pix usa a chave cadastrada nas configurações de pagamento
                {!report.pixRecipientReady && <strong className="text-warning-readable"> (ainda não cadastrada: sem ela não é possível vender)</strong>}.
            </p>
            <CatalogEditor catalog={report.catalog} canChange={canChange} />
            {report.openTruncated && <p role="alert" className={`${cardClass} ds-type-body text-warning-readable`}>Há mais pacotes aguardando pagamento do que a tela mostra.</p>}
            <section className="space-y-2">
                <h2 className="ds-type-body font-semibold text-foreground">Aguardando pagamento</h2>
                {!report.open.length ? <p className={`${cardClass} ds-type-body text-muted-foreground`}>Nenhum pacote aguardando pagamento.</p>
                    : <ul aria-label="Pacotes aguardando pagamento" className="space-y-2">
                        {report.open.map((sale) => <li key={sale.id} className={cardClass}>
                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                                <p className="ds-type-body font-semibold text-foreground">{sale.patientName}
                                    <span className="ml-2 font-normal text-muted-foreground">{sale.label}</span></p>
                                <strong className="ds-type-body text-foreground">{formatPrice(sale.amountCents / 100)}</strong>
                            </div>
                            <p className="mt-1 ds-type-label text-muted-foreground">Vendido em {day.format(new Date(sale.createdAt))}</p>
                            {sale.candidates.length > 0
                                ? <p className="mt-2 ds-type-label text-foreground">Há {sale.candidates.length === 1 ? 'um crédito' : `${sale.candidates.length} créditos`} do mesmo valor no extrato, ainda sem uso.</p>
                                : <p className="mt-2 ds-type-label text-muted-foreground">Nenhum crédito do mesmo valor no extrato importado. Importe o extrato em Conciliação Pix.</p>}
                            <div className="mt-2"><SendPackagePixButton saleId={sale.id} patientName={sale.patientName} /></div>
                            {canChange && <div className="mt-2 flex flex-wrap gap-2">
                                {sale.candidates.map((candidate) => <ConfirmButton key={candidate.creditId} sale={sale} candidate={candidate} />)}
                                <CancelButton sale={sale} />
                            </div>}
                        </li>)}
                    </ul>}
            </section>
            <section className="space-y-2">
                <h2 className="ds-type-body font-semibold text-foreground">Últimos pagos ou cancelados</h2>
                {!report.recent.length ? <p className={`${cardClass} ds-type-body text-muted-foreground`}>Nenhum pacote pago ou cancelado ainda.</p>
                    : <ul aria-label="Pacotes pagos ou cancelados" className="space-y-2">
                        {report.recent.map((sale) => <li key={sale.id} className={cardClass}>
                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                                <p className="ds-type-body font-semibold text-foreground">{sale.patientName}
                                    <span className="ml-2 font-normal text-muted-foreground">{sale.label}</span></p>
                                <strong className="ds-type-body text-foreground">{formatPrice(sale.amountCents / 100)}</strong>
                            </div>
                            <p className="mt-1 ds-type-label text-muted-foreground">
                                {PACKAGE_STATUS_LABELS[sale.status]}
                                {sale.paidAt && ` em ${day.format(new Date(sale.paidAt))}`}
                                {sale.canceledAt && ` em ${day.format(new Date(sale.canceledAt))}`}
                            </p>
                        </li>)}
                    </ul>}
            </section>
        </>}
    </div>;
}
