'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { canExplain, registeredAfterCredit, suggestPixOfxMatches } from '@/lib/finance/pix-ofx-match';
import type { PixReconciliationReport, PixReconciliationRow } from '@/services/PixReconciliationService';
import type { PixOfxBlockReason, PixOfxReviewReason, PixOfxSnapshot } from '@/services/PixBankStatementService';
import {
    createPixBankAccount, importPixBankStatement, setPixBankAccountActive,
} from '@/app/(dashboard)/financeiro/conciliacao/actions';
import { RecordPartialPixButton } from './RecordPartialPixButton';
import { ConfirmPixReconciliationButton } from './ConfirmPixReconciliationButton';
import { UnlinkPixCreditButton } from './UnlinkPixCreditButton';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const CONTROL = 'h-[var(--ds-control-height-default)] min-w-0 rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const WARNING = 'rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable';
const EMPTY = 'rounded-[var(--radius-control)] border border-dashed border-border p-3 ds-type-label text-muted-foreground';

const BLOCKED: Record<Exclude<PixOfxBlockReason, 'matched'>, string> = {
    account_inactive: 'Conta desativada: este crédito não pode ser vinculado.',
    same_fitid: 'Outro crédito com o mesmo identificador do banco já foi conciliado, então ele não quita cobrança. Confira no extrato.',
    other_account: 'Um crédito igual já foi conciliado em outra conta. Confira se o extrato foi importado na conta certa.',
    day_amount_limit: 'Os créditos desse dia e valor já foram conciliados. Este pode ser o mesmo lançamento exportado novamente.',
};

const REVIEW: Record<PixOfxReviewReason, string> = {
    possible_shifted_duplicate: 'Atenção: já há um crédito deste valor conciliado a até 3 dias, e nenhum extrato mostrou os dois juntos. Pode ser o mesmo lançamento com outra data.',
    possible_manual_payment: 'Atenção: há cobrança deste valor já baixada e sem crédito vinculado. Confira se este recebimento não é o dela.',
    same_fitid: 'Atenção: outro crédito com o mesmo identificador do banco já foi conciliado.',
    before_charge: 'Atenção: este crédito é anterior à cobrança.',
};

function displayDate(value: string | null): string {
    if (!value) return 'não informado';
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'short' })
        .format(new Date(`${value}T12:00:00.000Z`));
}

type Credit = PixOfxSnapshot['credits'][number];

/** Warnings of the credit, plus the one for money that came before the charge. */
const reasonsFor = (credit: Credit, row: PixReconciliationRow, timeZone: string): PixOfxReviewReason[] =>
    registeredAfterCredit(row, credit.postedOn, timeZone) ? [...credit.reviewReasons, 'before_charge'] : credit.reviewReasons;

/** When the CRM has no suggestion, a person picks the charge after checking the statement. */
function OtherCharge({ credit, rows, timeZone }: { credit: Credit; rows: PixReconciliationRow[]; timeZone: string }) {
    const [chosen, setChosen] = useState('');
    if (!rows.length) return null;
    const row = rows.find((item) => item.id === chosen);
    const id = `pix-ofx-other-${credit.id}`;
    return <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-1.5">
            <label htmlFor={id} className="ds-type-label text-muted-foreground">Outra cobrança</label>
            <select id={id} value={chosen} onChange={(event) => setChosen(event.target.value)} className={CONTROL}>
                <option value="">Escolher…</option>
                {rows.map((item) => <option key={item.id} value={item.id}>
                    {item.patientName} · {formatPrice(item.amountCents / 100)} · vence {displayDate(item.dueOn)}
                </option>)}
            </select>
        </div>
        {row && (row.amountCents === credit.amountCents
            ? <ConfirmPixReconciliationButton key={row.id} chargeId={row.id} patientName={row.patientName} amountCents={row.amountCents}
                txid={row.txid} dueOn={displayDate(row.dueOn)} statementCreditId={credit.id} reviewReasons={reasonsFor(credit, row, timeZone)} checkPatient />
            : <RecordPartialPixButton key={row.id} chargeId={row.id} patientName={row.patientName} amountCents={row.amountCents}
                creditAmountCents={credit.amountCents} statementCreditId={credit.id} reviewReasons={reasonsFor(credit, row, timeZone)} />)}
    </div>;
}

export function PixOfxStatementAssistant({ report, ofx, loadError, proofPatients = [] }: {
    report: PixReconciliationReport;
    ofx: PixOfxSnapshot | null;
    loadError: string | null;
    /** Patients who sent a proof no statement has shown yet. */
    proofPatients?: string[];
}) {
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const entries = useMemo(() => suggestPixOfxMatches((ofx?.credits ?? []).map((credit) => ({
        ...credit,
        unavailable: credit.blockReason !== null,
    })), report.rows, report.timeZone), [ofx, report.rows, report.timeZone]);
    const accountNames = useMemo(() => new Map((ofx?.accounts ?? [])
        .map((account) => [account.id, `${account.institution} · ${account.accountLabel}`])), [ofx]);
    const patientByCharge = useMemo(() => new Map(report.rows.map((row) => [row.id, row.patientName])), [report.rows]);
    const times = new Intl.DateTimeFormat('pt-BR', { timeZone: report.timeZone, dateStyle: 'short', timeStyle: 'short' });
    const activeAccounts = ofx?.accounts.filter((account) => account.active) ?? [];

    const run = async (key: string, action: () => Promise<{ success: boolean; message: string }>, done?: () => void) => {
        setBusy(key);
        setMessage(null);
        setError(null);
        try {
            const result = await action();
            if (!result.success) {
                setError(result.message);
                return;
            }
            setMessage(result.message);
            done?.();
            router.refresh();
        } catch {
            setError('Não foi possível concluir a operação. Atualize a tela e tente novamente.');
        } finally {
            setBusy(null);
        }
    };

    const addAccount = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        void run('account', () => createPixBankAccount(data), () => form.reset());
    };

    const importStatement = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const file = data.get('statement');
        if (file instanceof File && file.size > MAX_FILE_BYTES) {
            setMessage(null);
            setError('O arquivo excede 2 MB. Exporte um período menor do extrato.');
            return;
        }
        void run('import', () => importPixBankStatement(data), () => form.reset());
    };

    return <details className="rounded-[var(--radius-panel)] border border-border bg-card">
        <summary className="cursor-pointer px-4 py-3 ds-type-body font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Extratos OFX e conciliação assistida
        </summary>
        <div className="space-y-5 border-t border-border p-4">
            <p className="ds-type-label text-muted-foreground">
                Importe um extrato OFX por conta (até 2 MB e 500 lançamentos, em reais). O arquivo não é armazenado e os débitos são descartados:
                o CRM grava só os créditos (data, valor, tipo e referência do banco). Este é o único caminho para dar baixa em um Pix: confira o crédito no banco antes de confirmar.
            </p>
            <p role="note" className={WARNING}>
                Confira se o extrato pertence à conta escolhida e se o mesmo recebimento já foi usado em outra baixa. O CRM não identifica todos os pagamentos duplicados. Se o paciente pagou mais de uma cobrança em um só Pix, gere em Cobranças uma única cobrança com essas consultas e confirme o crédito nela. A referência do banco pode conter dados pessoais do pagador.
            </p>
            {loadError && <p role="alert" className={WARNING}>{loadError}</p>}
            {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
            {message && <p role="status" className="rounded-[var(--radius-control)] border border-primary/30 bg-primary/5 p-3 ds-type-label text-foreground">{message}</p>}

            {ofx && <>
                <section className="space-y-3" aria-labelledby="pix-ofx-accounts-title">
                    <h3 id="pix-ofx-accounts-title" className="ds-type-body font-semibold text-foreground">Contas bancárias</h3>
                    {ofx.accounts.length ? <ul className="divide-y divide-border rounded-[var(--radius-control)] border border-border">
                        {ofx.accounts.map((account) => <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                            <div className="min-w-0">
                                <p className="truncate ds-type-label font-medium text-foreground">{accountNames.get(account.id)}</p>
                                <p className="ds-type-label text-muted-foreground">{account.active ? 'Ativa' : 'Desativada; histórico preservado'}</p>
                            </div>
                            <Button type="button" size="sm" variant="outline" disabled={busy !== null}
                                aria-label={`${account.active ? 'Desativar' : 'Reativar'} a conta ${accountNames.get(account.id)}`}
                                onClick={() => void run(account.id, () => setPixBankAccountActive(account.id, !account.active))}>
                                {account.active ? 'Desativar' : 'Reativar'}
                            </Button>
                        </li>)}
                    </ul> : <p className={EMPTY}>Nenhuma conta bancária cadastrada.</p>}
                    <form onSubmit={addAccount} className="grid gap-3 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                        <div className="grid gap-1.5">
                            <label htmlFor="pix-ofx-bank" className="ds-type-label font-medium text-foreground">Banco ou instituição</label>
                            <input id="pix-ofx-bank" name="institution" required maxLength={80} className={CONTROL} />
                        </div>
                        <div className="grid gap-1.5">
                            <label htmlFor="pix-ofx-account-label" className="ds-type-label font-medium text-foreground">Apelido da conta</label>
                            <input id="pix-ofx-account-label" name="accountLabel" required maxLength={80} className={CONTROL} />
                        </div>
                        <Button type="submit" disabled={busy !== null}>{busy === 'account' ? 'Salvando…' : 'Adicionar conta'}</Button>
                    </form>
                </section>

                <section className="space-y-3" aria-labelledby="pix-ofx-import-title">
                    <h3 id="pix-ofx-import-title" className="ds-type-body font-semibold text-foreground">Importar extrato</h3>
                    {activeAccounts.length ? <form onSubmit={importStatement} className="grid gap-3 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
                        <div className="grid min-w-0 gap-1.5">
                            <label htmlFor="pix-ofx-account" className="ds-type-label font-medium text-foreground">Conta</label>
                            <select id="pix-ofx-account" name="accountId" required defaultValue="" className={CONTROL}>
                                <option value="" disabled>Selecione a conta</option>
                                {activeAccounts.map((account) => <option key={account.id} value={account.id}>{accountNames.get(account.id)}</option>)}
                            </select>
                        </div>
                        <div className="grid min-w-0 gap-1.5">
                            <label htmlFor="pix-ofx-file" className="ds-type-label font-medium text-foreground">Arquivo OFX</label>
                            <input id="pix-ofx-file" name="statement" type="file" required accept=".ofx,.qfx,text/plain,application/xml,text/xml"
                                className="min-w-0 max-w-full rounded-[var(--radius-control)] border border-input bg-background p-2 ds-type-control text-foreground file:mr-3 file:rounded-[var(--radius-control)] file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:font-medium file:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                        </div>
                        <Button type="submit" disabled={busy !== null}>{busy === 'import' ? 'Importando…' : 'Importar extrato'}</Button>
                    </form> : <p className={EMPTY}>Adicione ou reative uma conta para importar extratos.</p>}
                    {ofx.imports.length > 0 && <ul aria-label="Últimas importações" className="divide-y divide-border rounded-[var(--radius-control)] border border-border">
                        {ofx.imports.map((item) => <li key={item.id} className="min-w-0 p-3">
                            <p className="truncate ds-type-label font-medium text-foreground">{item.filename}</p>
                            <p className="ds-type-label text-muted-foreground">
                                {accountNames.get(item.accountId) ?? 'Conta não listada'} · importado em {times.format(new Date(item.importedAt))}
                                {' · '}período {displayDate(item.statementStartOn)} a {displayDate(item.statementEndOn)}
                                {' · '}{item.creditCount.toLocaleString('pt-BR')} crédito(s), {item.ignoredCount.toLocaleString('pt-BR')} ignorado(s), {item.invalidCount.toLocaleString('pt-BR')} inválido(s)
                                {item.reusedFitIdCount > 0 && <span className="text-warning-readable">
                                    {' · '}{item.reusedFitIdCount.toLocaleString('pt-BR')} com identificador repetido pelo banco: confira
                                </span>}
                            </p>
                        </li>)}
                    </ul>}
                </section>

                <section className="space-y-3" aria-labelledby="pix-ofx-credits-title">
                    <h3 id="pix-ofx-credits-title" className="ds-type-body font-semibold text-foreground">Créditos importados</h3>
                    <p className="ds-type-label text-muted-foreground">
                        Lançados de {displayDate(ofx.creditsFrom)} a {displayDate(ofx.creditsTo)}. As sugestões consideram as cobranças do período e da situação filtrados no relatório.
                    </p>
                    {ofx.creditsTruncated && <p role="note" className={WARNING}>Há mais créditos do que a tela lista. Reduza o período do relatório.</p>}
                    {report.filters.status === 'paid' && <p role="note" className={WARNING}>
                        O relatório está filtrado para cobranças confirmadas. Para confirmar cobranças em aberto, selecione “Todas” ou “Aguardando conferência”.
                    </p>}
                    {entries.length ? <ol tabIndex={0} aria-label="Créditos importados de extratos OFX" className="max-h-96 space-y-3 overflow-y-auto rounded-[var(--radius-control)] border border-border p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {entries.map(({ credit, match, offer, choices }) => {
                            const matchedPatient = credit.matchedChargeId ? patientByCharge.get(credit.matchedChargeId) : null;
                            return <li key={credit.id} className="rounded-[var(--radius-control)] border border-border bg-background p-3">
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <p className="ds-type-label font-semibold text-foreground">Crédito de {formatPrice(credit.amountCents / 100)}</p>
                                    <p className="ds-type-label text-muted-foreground">
                                        {displayDate(credit.postedOn)} · {credit.transactionType} · {accountNames.get(credit.accountId) ?? 'Conta não listada'}
                                    </p>
                                </div>
                                {credit.references && <p className="mt-1 break-words ds-type-label text-muted-foreground">{credit.references}</p>}
                                {!credit.hasFitId && <p className="mt-1 ds-type-label text-muted-foreground">Sem identificador confiável do banco (FITID): confira com atenção.</p>}
                                {credit.blockReason === 'matched' && <p className="mt-2 ds-type-label font-medium text-primary">
                                    {credit.matchKind === null ? 'Recebimento parcial registrado' : credit.matchKind === 'package_sale' ? 'Pagamento de pacote de sessões' : 'Conciliado'}
                                    {matchedPatient ? ` de ${matchedPatient}` : ''}{credit.confirmedAt ? ` em ${times.format(new Date(credit.confirmedAt))}` : ''}.
                                </p>}
                                {credit.blockReason === 'matched' && credit.matchKind !== 'manual_link' && credit.matchKind !== 'package_sale' && <UnlinkPixCreditButton creditId={credit.id}
                                    description={`Crédito de ${formatPrice(credit.amountCents / 100)} de ${displayDate(credit.postedOn)}${matchedPatient ? `, ${matchedPatient}` : ''}`} />}
                                {!credit.blockReason && credit.reviewReasons.map((reason) => <p key={reason} className="mt-2 ds-type-label text-warning-readable">{REVIEW[reason]}</p>)}
                                {credit.blockReason && credit.blockReason !== 'matched' && <p className="mt-2 ds-type-label text-warning-readable">{BLOCKED[credit.blockReason]}</p>}
                                {credit.blockReason !== 'matched' && <>
                                    {match.kind === 'none' && <p className="mt-2 ds-type-label text-muted-foreground">Nenhuma cobrança do relatório coincide pelo valor ou pelo TxID.</p>}
                                    {match.kind === 'txid_amount_mismatch' && <div className="mt-2 space-y-1">
                                        <p className="ds-type-label font-medium text-warning-readable">O TxID aparece, mas o valor difere da cobrança. Não confirme por esta sugestão.</p>
                                        {match.rows.map((row) => <p key={row.id} className="ds-type-label text-muted-foreground">
                                            {row.patientName} · {formatPrice(row.amountCents / 100)} · TxID {row.txid}
                                        </p>)}
                                        {!credit.blockReason && match.rows.filter((row) => row.status === 'open').map((row) => <div key={`partial-${row.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] bg-muted/30 p-3">
                                            <p className="ds-type-label text-muted-foreground">{row.patientName}: recebimento parcial ou saldo restante</p>
                                            <RecordPartialPixButton chargeId={row.id} patientName={row.patientName} amountCents={row.amountCents}
                                                creditAmountCents={credit.amountCents} statementCreditId={credit.id} reviewReasons={reasonsFor(credit, row, report.timeZone)} />
                                        </div>)}
                                    </div>}
                                    {(match.kind === 'txid' || match.kind === 'amount') && <div className="mt-2 space-y-2">
                                        <p className="ds-type-label text-muted-foreground">{match.kind === 'txid'
                                            ? 'TxID e valor coincidem; confira data e crédito no banco.'
                                            : 'Coincidência apenas pelo valor; confira paciente, TxID e crédito no banco.'}</p>
                                        {match.rows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] bg-muted/30 p-3">
                                            <div className="min-w-0">
                                                <p className="truncate ds-type-label font-medium text-foreground">{row.patientName}</p>
                                                <p className="ds-type-label text-muted-foreground">
                                                    Vencimento {displayDate(row.dueOn)} · {row.status === 'open' ? 'Aguardando conferência' : row.status === 'replaced' ? 'Substituída; o código ainda funciona no banco' : 'Já confirmada no CRM'} · TxID {row.txid}
                                                    {row.status !== 'paid' && proofPatients.includes(row.patientId) && ' · enviou comprovante'}
                                                    {registeredAfterCredit(row, credit.postedOn, report.timeZone) && ' · registrada depois deste crédito'}
                                                </p>
                                            </div>
                                            {choices.some((choice) => choice.id === row.id)
                                                && <ConfirmPixReconciliationButton chargeId={row.id} patientName={row.patientName}
                                                    amountCents={row.amountCents} txid={row.txid} dueOn={displayDate(row.dueOn)}
                                                    statementCreditId={credit.id} reviewReasons={reasonsFor(credit, row, report.timeZone)}
                                                    checkPatient={offer?.id !== row.id} />}
                                        </div>)}
                                        {!offer && !credit.blockReason && <p className="ds-type-label text-warning-readable">
                                            Há mais de uma possibilidade ou a cobrança já está confirmada. O CRM não escolhe; confira o extrato.
                                        </p>}
                                    </div>}
                                    {!credit.blockReason && <OtherCharge credit={credit} timeZone={report.timeZone}
                                        rows={report.rows.filter((row) => row.status !== 'paid' && canExplain(row, credit.postedOn, report.timeZone)
                                            && !choices.some((choice) => choice.id === row.id)
                                            && (row.status === 'open' ? row.amountCents >= credit.amountCents : row.amountCents === credit.amountCents))} />}
                                </>}
                            </li>;
                        })}
                    </ol> : <p className={EMPTY}>Nenhum crédito importado neste período.</p>}
                </section>
            </>}
        </div>
    </details>;
}
