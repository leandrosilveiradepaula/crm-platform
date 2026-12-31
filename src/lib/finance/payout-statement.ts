import { PAYOUT_COVERAGE_LABELS, PAYOUT_PLACE_LABELS, periodLabel } from '@/config/professional-payouts';
import { csvCell } from '@/services/PaymentLedgerService';
import type { PayoutStatement, PayoutStatementLine } from '@/services/ProfessionalPayoutService';

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const plain = (cents: number) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percentText = (value: number) => `${String(value).replace('.', ',')}%`;
/** Longest text sent in one WhatsApp message (the limit is 4096 characters). */
const MAX_PART = 3500;

export const statementDay = (startsAt: string, timeZone: string): string =>
    new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(startsAt));
const statementTime = (startsAt: string, timeZone: string): string =>
    new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(startsAt));

/** What the statement says about the total, shared by the screen, the PDF, the CSV and the message. */
export function statementSummary(statement: PayoutStatement) {
    const { payout } = statement;
    return {
        title: `${payout.professionalName} · ${periodLabel(payout.periodStart)} · ${PAYOUT_COVERAGE_LABELS[payout.coverage]}`,
        sessions: payout.sessions, unpriced: payout.unpriced, baseCents: payout.baseCents, deductionCents: payout.deductionCents, amountCents: payout.amountCents,
        /** The lines are frozen with the payout; a payout closed before the statement existed has none. */
        available: statement.lines.length > 0,
    };
}

/** Semicolon-delimited with BOM, like the other finance exports. */
export function payoutStatementCsv(statement: PayoutStatement): string {
    const rows = [['Data', 'Hora', 'Serviço', 'Local', 'Valor da sessão (R$)', 'Percentual', 'Repasse (R$)'].map(csvCell).join(';')];
    for (const line of statement.lines) {
        rows.push([
            statementDay(line.startsAt, statement.timeZone), statementTime(line.startsAt, statement.timeZone), line.serviceName || '-', PAYOUT_PLACE_LABELS[line.place],
            line.baseCents === null ? 'sem valor' : plain(line.baseCents), line.percent === null ? '-' : percentText(line.percent), line.amountCents === null ? 'sem valor' : plain(line.amountCents),
        ].map(csvCell).join(';'));
    }
    const { payout } = statement;
    rows.push(['Total', '', `${payout.sessions} sessões`, '', plain(payout.baseCents), percentText(payout.percent), plain(payout.amountCents + payout.deductionCents)].map(csvCell).join(';'));
    if (payout.deductionCents > 0) rows.push(['Desconto de sessões recusadas pelo plano (já abatido)', '', '', '', '', '', plain(payout.deductionCents)].map(csvCell).join(';'));
    rows.push(['Valor do repasse', '', '', '', '', '', plain(payout.amountCents)].map(csvCell).join(';'));
    return `\uFEFF${rows.join('\r\n')}\r\n`;
}

const lineText = (line: PayoutStatementLine, timeZone: string): string =>
    `${statementDay(line.startsAt, timeZone).slice(0, 5)} ${statementTime(line.startsAt, timeZone)} · ${line.serviceName || 'Sessão'} · ${PAYOUT_PLACE_LABELS[line.place]} · `
    + (line.baseCents === null || line.amountCents === null ? 'sem valor registrado' : `${brl(line.baseCents)} × ${percentText(line.percent ?? 0)} = ${brl(line.amountCents)}`);

/** The statement as WhatsApp messages (no patient on any line), split so that none passes the size limit. */
export function payoutStatementMessages(statement: PayoutStatement): string[] {
    const { payout } = statement;
    const head = `Demonstrativo do repasse de ${periodLabel(payout.periodStart)} (${PAYOUT_COVERAGE_LABELS[payout.coverage].toLowerCase()}), ${payout.professionalName}:`;
    const foot = [
        `Sessões: ${payout.sessions}${payout.unpriced ? ` (${payout.unpriced} sem valor registrado, fora do total)` : ''}. Base: ${brl(payout.baseCents)}.`,
        ...(payout.deductionCents > 0 ? [`Desconto de sessões recusadas pelo plano: ${brl(payout.deductionCents)}.`] : []),
        `Valor do repasse: ${brl(payout.amountCents)}.`,
    ].join('\n');
    const parts: string[] = [];
    let current = head;
    for (const line of statement.lines.map((item) => lineText(item, statement.timeZone))) {
        if (current.length + line.length + 1 > MAX_PART) { parts.push(current); current = ''; }
        current = current ? `${current}\n${line}` : line;
    }
    if (current.length + foot.length + 2 <= MAX_PART) parts.push(`${current}\n\n${foot}`);
    else parts.push(current, foot);
    return parts;
}
