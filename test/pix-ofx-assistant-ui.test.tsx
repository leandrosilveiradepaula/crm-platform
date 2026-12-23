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
        chargeId: string; statementCreditId?: string; linkPaidCharge?: boolean; reviewReasons?: string[];
    }) => <i>{`BUTTON ${props.linkPaidCharge ? 'link' : 'confirm'} ${props.chargeId} ${props.statementCreditId} ${(props.reviewReasons ?? []).join(',')};`}</i>,
}));

import { PixOfxStatementAssistant } from '../src/components/financeiro/PixOfxStatementAssistant';
import type { PixOfxCreditItem, PixOfxSnapshot } from '../src/services/PixBankStatementService';
import type { PixReconciliationReport, PixReconciliationRow } from '../src/services/PixReconciliationService';

const row = (id: string, overrides: Partial<PixReconciliationRow> = {}): PixReconciliationRow => ({
    id, patientName: 'Paciente ' + id, amountCents: 20000, dueOn: '2027-01-05', txid: 'TXID' + id,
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
    status: 'all' | 'paid' = 'all', linkedChargeIds: string[] = [],
) {
    const report: PixReconciliationReport = {
        filters: { from: '2027-01-01', to: '2027-01-31', status }, timeZone: 'America/Sao_Paulo',
        preparedAt: '2027-01-31T12:00:00Z', rows,
        summary: { count: 0, amountCents: 0, openCount: 0, openAmountCents: 0, confirmedCount: 0, confirmedAmountCents: 0 },
    };
    const ofx: PixOfxSnapshot = {
        accounts: [{ id: 'account', institution: 'Banco QA', accountLabel: 'Pix', active: true }], imports: [],
        creditsFrom: '2026-12-01', creditsTo: '2027-03-03', credits, creditsTruncated: false, linkedChargeIds,
    };
    return renderToStaticMarkup(<PixOfxStatementAssistant report={report} ofx={ofx} loadError={null} />);
}

describe('OFX assistant', () => {
    it('explains the limits of duplicate detection and the retained bank reference', () => {
        const html = render([row('a')], [credit('c1')]);
        expect(html).toContain('extrato pertence à conta escolhida');
        expect(html).toContain('inclusive uma confirmação manual');
        expect(html).toContain('não identifica todos os pagamentos duplicados');
        expect(html).toContain('referência do banco pode conter dados pessoais');
    });
    it('offers one confirmation for a free credit and none for a blocked or used one', () => {
        expect(render([row('a')], [credit('c1')])).toContain('BUTTON confirm a c1 ;');
        const blocked = render([row('a')], [credit('c1', { blockReason: 'day_amount_limit' })]);
        expect(blocked).not.toContain('BUTTON');
        expect(blocked).toContain('já foram conciliados');
        const used = render([row('a', { status: 'paid' })],
            [credit('c1', { blockReason: 'matched', matchedChargeId: 'a', matchKind: 'manual_link' })], 'all', ['a']);
        expect(used).not.toContain('BUTTON');
        expect(used).toContain('Vinculado à baixa manual de Paciente a');
    });

    it('passes the warnings of a flagged credit to the confirmation', () => {
        const html = render([row('a')], [credit('c1', { reviewReasons: ['possible_manual_payment'] })]);

        expect(html).toContain('BUTTON confirm a c1 possible_manual_payment;');
        expect(html).toContain('confirmada manualmente e sem crédito');
    });

    it('offers linking on a hand-confirmed charge and warns about the paid filter', () => {
        const html = render([row('a', { status: 'paid' })], [credit('c1')], 'paid');

        expect(html).toContain('BUTTON link a c1 ;');
        expect(html).not.toContain('BUTTON confirm');
        expect(html).toContain('O relatório está filtrado para cobranças confirmadas');
        expect(render([row('a', { status: 'paid' })], [credit('c1')], 'paid', ['a'])).not.toContain('BUTTON');
    });

    it('asks for the dismissal on the older open charge and offers to link the one registered later', () => {
        const html = render([row('a'), row('b', { status: 'paid', createdAt: '2027-01-08T12:00:00Z' })],
            [credit('c1', { reviewReasons: ['possible_manual_payment'] })]);

        expect(html).toContain('BUTTON confirm a c1 possible_manual_payment;');
        expect(html).toContain('BUTTON link b c1 possible_manual_payment;');
        expect(html.match(/registrada depois deste crédito/g)).toHaveLength(1);
    });

    it('lets a credit with a reused FITID be linked to a manual payment, never confirm an open charge', () => {
        const html = render([row('a'), row('b', { status: 'paid' })], [credit('c1', { blockReason: 'same_fitid' })]);

        expect(html).toContain('BUTTON link b c1 same_fitid;');
        expect(html).not.toContain('BUTTON confirm');
        expect(html).toContain('não quita cobrança em aberto');
    });

    it('keeps the scrollable list reachable by keyboard', () => {
        expect(render([row('a')], [credit('c1')])).toMatch(/<ol tabindex="0" aria-label="Créditos importados/);
    });
});
