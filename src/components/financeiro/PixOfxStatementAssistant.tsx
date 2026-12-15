'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import type { PixReconciliationReport, PixReconciliationRow } from '@/services/PixReconciliationService';
import type { PixOfxSnapshot, PixOfxTransactionItem } from '@/services/PixBankStatementService';
import {
    createPixBankAccount, getPixOfxFileUrl,
    importPixBankStatement, setPixBankAccountActive,
} from '@/app/(dashboard)/financeiro/conciliacao/actions';
import { ConfirmPixReconciliationButton } from './ConfirmPixReconciliationButton';

type Match = { kind: 'txid' | 'txid_amount_mismatch' | 'amount' | 'none'; rows: PixReconciliationRow[] };

function matchCredit(credit: PixOfxTransactionItem, rows: PixReconciliationRow[]): Match {
    const reference = credit.references.toLocaleLowerCase('en-US');
    const txidMatches = rows.filter((row) => reference.includes(row.txid.toLocaleLowerCase('en-US')));
    if (txidMatches.length) {
        const sameAmount = txidMatches.filter((row) => row.amountCents === credit.amountCents);
        return sameAmount.length
            ? { kind: 'txid', rows: sameAmount }
            : { kind: 'txid_amount_mismatch', rows: txidMatches };
    }
    if (!['CREDIT', 'DEP', 'DIRECTDEP', 'XFER'].includes(credit.transactionType)) return { kind: 'none', rows: [] };
    const amountMatches = rows.filter((row) => row.amountCents === credit.amountCents);
    return amountMatches.length ? { kind: 'amount', rows: amountMatches } : { kind: 'none', rows: [] };
}

function displayDate(value: string | null): string {
    if (!value) return 'não informado';
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'short' })
        .format(new Date(`${value}T12:00:00.000Z`));
}

export function PixOfxStatementAssistant({
    report, snapshot, loadError,
}: {
    report: PixReconciliationReport;
    snapshot: PixOfxSnapshot | null;
    loadError: string | null;
}) {
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const entries = useMemo(() => (snapshot?.imports ?? []).flatMap((statement) => statement.transactions.map((transaction) => ({
        statement, transaction, match: matchCredit(transaction, report.rows),
    }))), [report.rows, snapshot]);
    const openCandidateCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const entry of entries) {
            if (entry.match.kind !== 'txid' && entry.match.kind !== 'amount') continue;
            for (const row of entry.match.rows) {
                if (row.status === 'open') counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
            }
        }
        return counts;
    }, [entries]);

    const saveAccount = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        setBusy('account'); setMessage(null); setError(null);
        const result = await createPixBankAccount(new FormData(form));
        setBusy(null);
        if (!result.success) { setError(result.message); return; }
        setMessage(result.message); form.reset(); router.refresh();
    };

    const importStatement = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        setBusy('import'); setMessage(null); setError(null);
        const result = await importPixBankStatement(new FormData(form));
        setBusy(null);
        if (!result.success) { setError(result.message); return; }
        setMessage(result.message); form.reset(); router.refresh();
    };

    const toggleAccount = async (id: string, active: boolean) => {
        setBusy(id); setMessage(null); setError(null);
        const result = await setPixBankAccountActive(id, active);
        setBusy(null);
        if (!result.success) { setError(result.message || 'Não foi possível atualizar a conta.'); return; }
        setMessage(active ? 'Conta reativada.' : 'Conta desativada. Extratos antigos foram preservados.');
        router.refresh();
    };

    const downloadStatement = async (id: string) => {
        setBusy(id); setError(null);
        const result = await getPixOfxFileUrl(id);
        setBusy(null);
        if (!result.success || !result.url) { setError(result.message || 'Não foi possível abrir o extrato.'); return; }
        window.location.assign(result.url);
    };

    return <details open className="rounded-[var(--radius-panel)] border border-border bg-card">
        <summary className="cursor-pointer px-4 py-3 ds-type-body font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Extratos OFX e conciliação assistida
        </summary>
        <div className="space-y-5 border-t border-border p-4">
            <p className="ds-type-label text-muted-foreground">
                Cadastre várias contas por organização e importe um extrato OFX por vez (até 2 MB e 500 lançamentos, em BRL). O arquivo completo fica em armazenamento privado; somente Financeiro/Administrador podem importá-lo e abri-lo. O CRM sugere correspondências por TxID ou valor, mas só registra a baixa depois da conferência humana do crédito integral no banco.
            </p>
            {loadError && <p role="alert" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable">{loadError}</p>}
            {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
            {message && <p role="status" className="rounded-[var(--radius-control)] border border-primary/30 bg-primary/5 p-3 ds-type-label text-foreground">{message}</p>}

            <section className="space-y-3" aria-labelledby="pix-ofx-accounts-title">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="pix-ofx-accounts-title" className="ds-type-body font-semibold text-foreground">Contas bancárias</h3>
                    <span className="ds-type-label text-muted-foreground">Sem conexão bancária nem credenciais nesta etapa</span>
                </div>
                {snapshot?.accounts.length ? <ul className="divide-y divide-border rounded-[var(--radius-control)] border border-border">
                    {snapshot.accounts.map((account) => <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                        <div>
                            <p className="ds-type-label font-medium text-foreground">{account.institution} · {account.accountLabel}</p>
                            <p className="ds-type-label text-muted-foreground">{account.active ? 'Ativa para novos extratos' : 'Desativada; histórico preservado'}</p>
                        </div>
                        <Button type="button" size="sm" variant="outline" disabled={busy === account.id}
                            onClick={() => void toggleAccount(account.id, !account.active)}>
                            {account.active ? 'Desativar conta' : 'Reativar conta'}
                        </Button>
                    </li>)}
                </ul> : <p className="rounded-[var(--radius-control)] border border-dashed border-border p-3 ds-type-label text-muted-foreground">Nenhuma conta bancária cadastrada.</p>}
                <form onSubmit={(event) => void saveAccount(event)} className="grid gap-3 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                    <div className="grid gap-1.5">
                        <label htmlFor="pix-ofx-bank" className="ds-type-label font-medium text-foreground">Banco ou instituição</label>
                        <input id="pix-ofx-bank" name="institution" required maxLength={80} placeholder="Ex.: Bradesco"
                            className="h-[var(--ds-control-height-default)] min-w-0 rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                    </div>
                    <div className="grid gap-1.5">
                        <label htmlFor="pix-ofx-account-label" className="ds-type-label font-medium text-foreground">Apelido da conta</label>
                        <input id="pix-ofx-account-label" name="accountLabel" required maxLength={80} placeholder="Ex.: Recebimentos Pix"
                            className="h-[var(--ds-control-height-default)] min-w-0 rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                    </div>
                    <Button type="submit" disabled={busy === 'account'}>{busy === 'account' ? 'Salvando…' : 'Adicionar conta'}</Button>
                </form>
            </section>

            <section className="space-y-3" aria-labelledby="pix-ofx-import-title">
                <h3 id="pix-ofx-import-title" className="ds-type-body font-semibold text-foreground">Importar extrato</h3>
                {snapshot?.accounts.some((account) => account.active) ? <form onSubmit={(event) => void importStatement(event)} className="grid gap-3 rounded-[var(--radius-control)] border border-border bg-muted/20 p-3 sm:grid-cols-[minmax(12rem,1fr)_minmax(14rem,2fr)_auto] sm:items-end">
                    <div className="grid gap-1.5">
                        <label htmlFor="pix-ofx-account" className="ds-type-label font-medium text-foreground">Conta</label>
                        <select id="pix-ofx-account" name="accountId" required defaultValue=""
                            className="h-[var(--ds-control-height-default)] min-w-0 rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <option value="" disabled>Selecione a conta</option>
                            {snapshot.accounts.filter((account) => account.active).map((account) => <option key={account.id} value={account.id}>{account.institution} · {account.accountLabel}</option>)}
                        </select>
                    </div>
                    <div className="grid gap-1.5">
                        <label htmlFor="pix-ofx-file" className="ds-type-label font-medium text-foreground">Arquivo OFX</label>
                        <input id="pix-ofx-file" name="statement" type="file" required accept=".ofx,.qfx,text/plain,application/xml,text/xml"
                            className="min-w-0 rounded-[var(--radius-control)] border border-input bg-background p-2 ds-type-control text-foreground file:mr-3 file:rounded-[var(--radius-control)] file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:font-medium file:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                    </div>
                    <Button type="submit" disabled={busy === 'import'}>{busy === 'import' ? 'Importando…' : 'Importar extrato'}</Button>
                </form> : <p className="rounded-[var(--radius-control)] border border-dashed border-border p-3 ds-type-label text-muted-foreground">Adicione ou reative uma conta para importar extratos.</p>}
            </section>

            {snapshot?.imports.length ? <section className="space-y-3" aria-labelledby="pix-ofx-history-title">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="pix-ofx-history-title" className="ds-type-body font-semibold text-foreground">Extratos armazenados</h3>
                    <p className="ds-type-label text-muted-foreground">Sugestões para o período filtrado: {report.filters.from} a {report.filters.to}</p>
                </div>
                {report.filters.status === 'paid' && <p role="note" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable">
                    O relatório está filtrado para cobranças já confirmadas. Selecione “Todas” ou “Aguardando conferência” para buscar cobranças abertas.
                </p>}
                <ol className="space-y-3">
                    {snapshot.imports.map((statement) => <li key={statement.id} className="rounded-[var(--radius-control)] border border-border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                                <p className="truncate ds-type-label font-semibold text-foreground">{statement.filename}</p>
                                <p className="ds-type-label text-muted-foreground">
                                    {statement.accountName} · importado {new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(statement.importedAt))}
                                    {' · '}período {displayDate(statement.statementStartOn)} a {displayDate(statement.statementEndOn)}
                                    {' · '}{statement.creditCount.toLocaleString('pt-BR')} crédito(s), {statement.ignoredCount.toLocaleString('pt-BR')} ignorado(s), {statement.invalidCount.toLocaleString('pt-BR')} inválido(s)
                                </p>
                            </div>
                            <Button type="button" size="sm" variant="outline" disabled={busy === statement.id} onClick={() => void downloadStatement(statement.id)}>
                                {busy === statement.id ? 'Abrindo…' : 'Baixar arquivo OFX'}
                            </Button>
                        </div>
                    </li>)}
                </ol>
                {entries.length ? <ol className="max-h-[32rem] space-y-3 overflow-y-auto rounded-[var(--radius-control)] border border-border p-3" aria-label="Créditos importados de extratos OFX">
                    {entries.map(({ statement, transaction, match }) => {
                        const oneOpenCandidate = match.rows.length === 1 && match.rows[0].status === 'open'
                            && openCandidateCounts.get(match.rows[0].id) === 1 ? match.rows[0] : null;
                        return <li key={transaction.id} className="rounded-[var(--radius-control)] border border-border bg-background p-3">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <p className="ds-type-label font-semibold text-foreground">Crédito de {formatPrice(transaction.amountCents / 100)}</p>
                                <p className="ds-type-label text-muted-foreground">{displayDate(transaction.postedOn)} · {transaction.transactionType} · {statement.accountName}</p>
                            </div>
                            {transaction.matchedChargeId && <p className="mt-2 ds-type-label font-medium text-primary">Crédito já conciliado no CRM{transaction.confirmedAt
                                ? ` em ${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(transaction.confirmedAt))}`
                                : ''}.</p>}
                            {!transaction.matchedChargeId && match.kind === 'none' && <p className="mt-2 ds-type-label text-muted-foreground">Nenhuma cobrança no relatório coincide pelo valor ou pelo TxID.</p>}
                            {!transaction.matchedChargeId && match.kind === 'txid_amount_mismatch' && <div className="mt-2 space-y-1">
                                <p className="ds-type-label font-medium text-warning-readable">O TxID aparece, mas o valor difere. Não confirme por esta sugestão.</p>
                                {match.rows.map((row) => <p key={row.id} className="ds-type-label text-muted-foreground">{row.patientName} · {formatPrice(row.amountCents / 100)} · TxID {row.txid}</p>)}
                            </div>}
                            {!transaction.matchedChargeId && (match.kind === 'txid' || match.kind === 'amount') && <div className="mt-2 space-y-2">
                                <p className="ds-type-label text-muted-foreground">{match.kind === 'txid' ? 'TxID e valor coincidem. Confira o crédito integral no banco.' : 'Coincidência apenas pelo valor. Confira paciente, TxID e crédito no banco.'}</p>
                                {match.rows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] bg-muted/30 p-3">
                                    <div className="min-w-0">
                                        <p className="truncate ds-type-label font-medium text-foreground">{row.patientName}</p>
                                        <p className="ds-type-label text-muted-foreground">Vencimento {displayDate(row.dueOn)} · {row.status === 'open' ? 'Aguardando conferência' : 'Já confirmada no CRM'} · TxID {row.txid}</p>
                                    </div>
                                    {oneOpenCandidate?.id === row.id && <ConfirmPixReconciliationButton
                                        chargeId={row.id} patientName={row.patientName} amountCents={row.amountCents}
                                        txid={row.txid} dueOn={displayDate(row.dueOn)} statementTransactionId={transaction.id}
                                    />}
                                </div>)}
                                {match.kind === 'amount' && match.rows.length > 1 && <p className="ds-type-label text-warning-readable">Há várias cobranças com este valor. O CRM não escolhe uma delas.</p>}
                                {match.kind === 'amount' && match.rows.length === 1 && !oneOpenCandidate && <p className="ds-type-label text-warning-readable">Esta cobrança já está confirmada ou há outro crédito que também coincide; confira o extrato.</p>}
                            </div>}
                        </li>;
                    })}
                </ol> : <p className="rounded-[var(--radius-control)] border border-dashed border-border p-3 ds-type-label text-muted-foreground">Nenhum crédito deste período nos extratos encontrados.</p>}
            </section> : null}
            <p className="ds-type-label text-muted-foreground">
                A correspondência automática nunca confirma pagamento. Na confirmação, o sistema valida novamente o valor, impede reutilizar o mesmo crédito e associa o lançamento à cobrança. Arquivos completos e referências bancárias ficam restritos ao Financeiro/Administrador.
            </p>
        </div>
    </details>;
}
