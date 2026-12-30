import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock('@/app/(dashboard)/financeiro/conciliacao/actions', () => ({
    createPixBankAccount: vi.fn(), importPixBankStatement: vi.fn(), setPixBankAccountActive: vi.fn(),
}));
// The button is replaced by a marker that exposes what the assistant offers.
vi.mock('@/components/financeiro/ConfirmPixReconciliationButton', () => ({
    ConfirmPixReconciliationButton: (props: {
        chargeId: string; statementCreditId: string; checkPatient?: boolean; reviewReasons?: string[];
    }) => <i>{`BUTTON confirm ${props.chargeId} ${props.statementCreditId} ${(props.reviewReasons ?? []).join(',')}${props.checkPatient ? ' check' : ''};`}</i>,
}));
vi.mock('@/components/financeiro/UnlinkPixCreditButton', () => ({
    UnlinkPixCreditButton: (props: { creditId: string }) => <i>{`UNLINK ${props.creditId};`}</i>,
}));

import { PixOfxStatementAssistant } from '../src/components/financeiro/PixOfxStatementAssistant';
import type { PixOfxCreditItem, PixOfxSnapshot } from '../src/services/PixBankStatementService';
import type { PixReconciliationReport, PixReconciliationRow } from '../src/services/PixReconciliationService';

const row = (id: string, overrides: Partial<PixReconciliationRow> = {}): PixReconciliationRow => ({
    id, patientId: 'p-' + id, patientName: 'Paciente ' + id, amountCents: 20000, dueOn: '2027-01-05', txid: 'TXID' + id,
    status: 'open', createdVia: 'manual', createdAt: '2027-01-01T12:00:00Z', createdBy: 'QA',
    confirmedAt: null, confirmedBy: null, appointmentCount: 1, ...overrides,
});
const credit = (id: string, overrides: Partial<PixOfxCreditItem> = {}): PixOfxCreditItem => ({
    id, accountId: 'account', amountCents: 20000, postedOn: '2027-01-05', transactionType: 'CREDIT',
    references: 'PIX', hasFitId: true, matchedChargeId: null, matchKind: null, confirmedAt: null,
    blockReason: null, reviewReasons: [], ...overrides,
});

function render(
    rows: PixReconciliationRow[], credits: PixOfxCreditItem[],
    status: 'all' | 'paid' = 'all', proofPatients: string[] = [],
) {
    const report: PixReconciliationReport = {
        filters: { from: '2027-01-01', to: '2027-01-31', status }, timeZone: 'America/Sao_Paulo',
        preparedAt: '2027-01-31T12:00:00Z', rows,
        summary: { count: 0, amountCents: 0, openCount: 0, openAmountCents: 0, confirmedCount: 0, confirmedAmountCents: 0 },
    };
    const ofx: PixOfxSnapshot = {
        accounts: [{ id: 'account', institution: 'Banco QA', accountLabel: 'Pix', active: true }], imports: [],
        creditsFrom: '2026-12-01', creditsTo: '2027-03-03', credits, creditsTruncated: false,
    };
    return renderToStaticMarkup(<PixOfxStatementAssistant report={report} ofx={ofx} loadError={null} proofPatients={proofPatients} />);
}

describe('OFX assistant', () => {
    it('explains the limits of duplicate detection and the retained bank reference', () => {
        const html = render([row('a')], [credit('c1')]);
        expect(html).toContain('extrato pertence à conta escolhida');
        expect(html).toContain('único caminho para dar baixa');
        expect(html).toContain('não identifica todos os pagamentos duplicados');
        expect(html).toContain('referência do banco pode conter dados pessoais');
    });

    it('offers one confirmation for a free credit, none for a blocked one and the unlink for a used one', () => {
        expect(render([row('a')], [credit('c1')])).toContain('BUTTON confirm a c1 ;');
        const blocked = render([row('a')], [credit('c1', { blockReason: 'same_fitid' })]);
        expect(blocked).not.toContain('BUTTON');
        expect(blocked).not.toContain('Outra cobrança');
        expect(blocked).toContain('não quita cobrança');
        const used = render([row('a', { status: 'paid' })], [credit('c1', { blockReason: 'matched', matchedChargeId: 'a', matchKind: 'confirmation' })]);
        expect(used).not.toContain('BUTTON');
        expect(used).toContain('Conciliado de Paciente a');
        expect(used).toContain('UNLINK c1;');
    });

    it('passes the warnings of a flagged credit to the confirmation', () => {
        const html = render([row('a')], [credit('c1', { reviewReasons: ['possible_manual_payment'] })]);

        expect(html).toContain('BUTTON confirm a c1 possible_manual_payment;');
        expect(html).toContain('já baixada e sem crédito');
    });

    it('asks for the extra check when the money arrived before the charge', () => {
        const html = render([row('a', { createdAt: '2027-01-08T12:00:00Z' })], [credit('c1')]);

        expect(html).toContain('BUTTON confirm a c1 before_charge;');
        expect(html).toContain('registrada depois deste crédito');
    });

    it('lets a person choose between equal charges only after saying whose money it is, showing who sent a proof', () => {
        const html = render([row('a'), row('b')], [credit('c1')], 'all', ['p-b']);

        expect(html).toContain('BUTTON confirm a c1  check;');
        expect(html).toContain('BUTTON confirm b c1  check;');
        expect(html).toContain('O CRM não escolhe');
        expect(html.match(/enviou comprovante/g)).toHaveLength(1);
    });

    it('lists the other unpaid charges when the value matches none', () => {
        const html = render([row('a')], [credit('c1', { amountCents: 15000 })]);

        expect(html).toContain('Nenhuma cobrança do relatório coincide');
        expect(html).toContain('Outra cobrança');
        expect(html).toContain('Paciente a');
        expect(html).not.toContain('BUTTON');
    });

    it('never offers a paid charge and warns about the paid filter', () => {
        const html = render([row('a', { status: 'paid' })], [credit('c1')], 'paid');

        expect(html).not.toContain('BUTTON');
        expect(html).toContain('O relatório está filtrado para cobranças confirmadas');
    });

    it('keeps the scrollable list reachable by keyboard', () => {
        expect(render([row('a')], [credit('c1')])).toMatch(/<ol tabindex="0" aria-label="Créditos importados/);
    });
});
