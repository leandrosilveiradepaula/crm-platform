'use client';

import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { parseOfxStatement, type OfxStatement } from '@/lib/finance/ofx-statement';
import type { PixReconciliationReport, PixReconciliationRow } from '@/services/PixReconciliationService';
import { ConfirmPixReconciliationButton } from './ConfirmPixReconciliationButton';

const MAX_FILE_BYTES = 2 * 1024 * 1024;

type Match = {
    kind: 'txid' | 'txid_amount_mismatch' | 'amount' | 'none';
    rows: PixReconciliationRow[];
};

type ImportedCredit = OfxStatement['credits'][number];

function matchCredit(credit: ImportedCredit, rows: PixReconciliationRow[]): Match {
    const reference = credit.references.toLocaleLowerCase('en-US');
    const txidMatches = rows.filter((row) => reference.includes(row.txid.toLocaleLowerCase('en-US')));
    if (txidMatches.length) {
        const sameAmount = txidMatches.filter((row) => row.amountCents === credit.amountCents);
        return sameAmount.length
            ? { kind: 'txid', rows: sameAmount }
            : { kind: 'txid_amount_mismatch', rows: txidMatches };
    }

    if (!['CREDIT', 'DEP', 'DIRECTDEP', 'XFER'].includes(credit.transactionType)) {
        return { kind: 'none', rows: [] };
    }
    const amountMatches = rows.filter((row) => row.amountCents === credit.amountCents);
    return amountMatches.length ? { kind: 'amount', rows: amountMatches } : { kind: 'none', rows: [] };
}

function displayDate(value: string): string {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'short' })
        .format(new Date(value + 'T12:00:00.000Z'));
}

function parseErrorMessage(code: unknown): string {
    if (code === 'too_many_transactions') return 'O arquivo tem mais de 500 lançamentos. Exporte um período menor do extrato.';
    if (code === 'no_transactions') return 'Não encontrei lançamentos OFX neste arquivo.';
    if (code === 'invalid_format') return 'Este arquivo não parece ser um extrato OFX válido.';
    if (code === 'currency_unknown') return 'O arquivo não informa a moeda. Não vou comparar valores sem confirmar que estão em reais.';
    if (code === 'unsupported_currency') return 'O extrato não está em reais (BRL). Não é seguro comparar estes valores com cobranças Pix.';
    return 'Não foi possível ler este arquivo OFX.';
}

export function PixOfxStatementAssistant({ report }: { report: PixReconciliationReport }) {
    const fileInput = useRef<HTMLInputElement>(null);
    const [statement, setStatement] = useState<OfxStatement | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [reading, setReading] = useState(false);

    const matches = useMemo(() => statement
        ? statement.credits.map((credit) => ({ credit, match: matchCredit(credit, report.rows) }))
        : [], [report.rows, statement]);
    const openCandidateCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const entry of matches) {
            if (entry.match.kind !== 'txid' && entry.match.kind !== 'amount') continue;
            for (const row of entry.match.rows) {
                if (row.status === 'open') counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
            }
        }
        return counts;
    }, [matches]);

    const readFile = async (file: File | undefined) => {
        setError(null);
        setStatement(null);
        if (!file) return;
        if (file.size > MAX_FILE_BYTES) {
            setError('O arquivo excede 2 MB. Exporte um período menor do extrato.');
            return;
        }
        setReading(true);
        try {
            setStatement(parseOfxStatement(await file.text()));
        } catch (cause) {
            setError(parseErrorMessage(cause instanceof Error ? cause.message : null));
        } finally {
            setReading(false);
        }
    };

    const clearFile = () => {
        setStatement(null);
        setError(null);
        if (fileInput.current) fileInput.current.value = '';
    };

    return <details className="rounded-[var(--radius-panel)] border border-border bg-card">
        <summary className="cursor-pointer px-4 py-3 ds-type-body font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Conferir extrato OFX neste navegador
        </summary>
        <div className="space-y-4 border-t border-border p-4">
            <p className="ds-type-label text-muted-foreground">
                Se o banco permitir, importe um arquivo OFX de até 2 MB. O arquivo é lido apenas nesta tela: não é enviado nem salvo pelo CRM.
                O assistente sugere cobranças pelo TxID ou pelo valor, mas não confirma pagamentos automaticamente. Confira o crédito no banco antes de registrar a baixa.
            </p>
            <div className="flex flex-wrap items-end gap-3">
                <div className="grid min-w-64 gap-1.5">
                    <label htmlFor="pix-ofx-file" className="ds-type-label font-medium text-foreground">Extrato OFX</label>
                    <input
                        ref={fileInput}
                        id="pix-ofx-file"
                        type="file"
                        accept=".ofx,.qfx,text/plain,application/xml,text/xml"
                        disabled={reading}
                        onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = '';
                            void readFile(file);
                        }}
                        className="max-w-full rounded-[var(--radius-control)] border border-input bg-background p-2 ds-type-control text-foreground file:mr-3 file:rounded-[var(--radius-control)] file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:font-medium file:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                </div>
                {reading && <p role="status" className="ds-type-label text-muted-foreground">Lendo o extrato no navegador…</p>}
                {statement && <Button type="button" variant="ghost" size="sm" disabled={reading} onClick={clearFile}>Remover extrato</Button>}
            </div>
            {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/5 p-3 ds-type-label text-destructive-readable">{error}</p>}
            {statement && <>
                <p role="status" className="ds-type-label text-muted-foreground">
                    {statement.credits.length.toLocaleString('pt-BR')} crédito(s) positivo(s) lido(s); {statement.ignoredTransactions.toLocaleString('pt-BR')} débito(s)/duplicidade(s) ignorado(s) e {statement.invalidTransactions.toLocaleString('pt-BR')} lançamento(s) inválido(s).
                    As sugestões consideram somente cobranças do período e da situação selecionados no relatório.
                </p>
                {report.filters.status === 'paid' && <p role="note" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label text-warning-readable">
                    O relatório está filtrado para cobranças confirmadas. Selecione “Todas” ou “Aguardando conferência” para procurar cobranças em aberto.
                </p>}
                {statement.credits.length === 0 && <p role="note" className="rounded-[var(--radius-control)] border border-border bg-muted/30 p-3 ds-type-label text-muted-foreground">
                    Nenhum crédito positivo foi extraído deste arquivo.
                </p>}
                {statement.credits.length > 0 && <ol className="max-h-96 space-y-3 overflow-y-auto rounded-[var(--radius-control)] border border-border p-3" aria-label="Créditos encontrados no arquivo OFX">
                    {matches.map(({ credit, match }, index) => {
                        const oneOpenCandidate = match.rows.length === 1
                            ? match.rows[0].status === 'open' && openCandidateCounts.get(match.rows[0].id) === 1
                                ? match.rows[0]
                                : null
                            : null;
                        const amountOnly = match.kind === 'amount';
                        return <li key={credit.id + '-' + index} className="rounded-[var(--radius-control)] border border-border bg-background p-3">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <p className="ds-type-label font-semibold text-foreground">
                                    Crédito de {formatPrice(credit.amountCents / 100)}
                                </p>
                                <p className="ds-type-label text-muted-foreground">
                                    {displayDate(credit.postedOn)}{credit.transactionType ? ' · ' + credit.transactionType : ''}
                                </p>
                            </div>
                            {match.kind === 'none' && <p className="mt-2 ds-type-label text-muted-foreground">
                                Nenhuma cobrança do relatório selecionado coincide pelo valor ou pelo TxID.
                            </p>}
                            {match.kind === 'txid_amount_mismatch' && <div className="mt-2 space-y-1">
                                <p className="ds-type-label font-medium text-warning-readable">
                                    O TxID aparece no arquivo, mas o valor difere da cobrança. Não confirme por esta sugestão.
                                </p>
                                {match.rows.map((row) => <p key={row.id} className="ds-type-label text-muted-foreground">
                                    {row.patientName} · {formatPrice(row.amountCents / 100)} · TxID {row.txid}
                                </p>)}
                            </div>}
                            {(match.kind === 'txid' || match.kind === 'amount') && <div className="mt-2 space-y-2">
                                <p className="ds-type-label text-muted-foreground">
                                    {match.kind === 'txid'
                                        ? 'TxID e valor coincidem; confira data e crédito no banco.'
                                        : 'Coincidência apenas pelo valor; confira paciente, TxID e crédito no banco.'}
                                </p>
                                {match.rows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] bg-muted/30 p-3">
                                    <div className="min-w-0">
                                        <p className="truncate ds-type-label font-medium text-foreground">{row.patientName}</p>
                                        <p className="ds-type-label text-muted-foreground">
                                            Vencimento {displayDate(row.dueOn)} · {row.status === 'open' ? 'Aguardando conferência' : 'Já confirmada no CRM'} · TxID {row.txid}
                                        </p>
                                    </div>
                                    {oneOpenCandidate?.id === row.id && <ConfirmPixReconciliationButton
                                        chargeId={row.id}
                                        patientName={row.patientName}
                                        amountCents={row.amountCents}
                                        txid={row.txid}
                                        dueOn={displayDate(row.dueOn)}
                                    />}
                                </div>)}
                                {amountOnly && match.rows.length > 1 && <p className="ds-type-label text-warning-readable">
                                    Há várias cobranças com este valor. A importação não escolhe uma delas.
                                </p>}
                                {match.kind === 'amount' && match.rows.length === 1 && !oneOpenCandidate && <p className="ds-type-label text-warning-readable">
                                    Esta cobrança já está confirmada ou o mesmo lançamento pode corresponder a outro crédito; revise o extrato antes de qualquer ação.
                                </p>}
                            </div>}
                        </li>;
                    })}
                </ol>}
                <p className="ds-type-label text-muted-foreground">
                    A referência do lançamento bancário não fica registrada no CRM. A baixa grava apenas o usuário e o horário da confirmação.
                </p>
            </>}
        </div>
    </details>;
}
