import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: ({ title, children }: React.PropsWithChildren<{ title: string }>) => <header><h1>{title}</h1>{children}</header> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ can: () => true }) }));

import { BillingReviewContent } from '../src/components/financeiro/BillingReviewContent';
import type { BillingReviewPage } from '../src/services/BillingReviewService';

const sample: BillingReviewPage = {
    timeZone: 'America/Sao_Paulo', next: { before: '2026-12-01T10:00:00.123456+00:00', id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' },
    items: [{ appointmentId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', startsAt: '2026-12-01T10:00:00Z',
        patientName: 'Paciente de teste', serviceName: 'Consulta',
        professionalName: 'Profissional', paymentStatus: null, price: { amountCents: 9000, coverageLabel: 'Plano A' }, priceMismatch: false }],
};

describe('financial review presentation', () => {
    it('shows a recorded price without claiming that an unverified payment is overdue', () => {
        const html = renderToStaticMarkup(<BillingReviewContent page={sample} />).replace(/\s/g, ' ');
        expect(html).toContain('Paciente de teste');
        expect(html).toContain('R$ 90,00 · Plano A');
        expect(html).toContain('Pagamento não verificado');
        expect(html).toContain('Estar nesta lista não significa que a consulta está em aberto');
        expect(html).toContain('Mais consultas');
        expect(html).not.toContain('Marcar pago');
    });

    it('shows missing or mismatched values and distinguishes error from an empty list', () => {
        const mismatch = { ...sample, next: null, items: [{ ...sample.items[0], price: null, priceMismatch: true, paymentStatus: 'paid' as const }] };
        const html = renderToStaticMarkup(<BillingReviewContent page={mismatch} />);
        expect(html).toContain('Paciente ou serviço mudou; revisar valor');
        expect(html).toContain('Pagamento anterior registrado; conferir');
        expect(renderToStaticMarkup(<BillingReviewContent page={null} />)).toContain('Não foi possível carregar');
        expect(renderToStaticMarkup(<BillingReviewContent page={{ ...sample, items: [] }} />)).toContain('Nenhuma consulta realizada');
    });

    it('distinguishes an old credit awaiting review from a confirmed balance', () => {
        const credit = { ...sample.items[0], paymentStatus: 'paid' as const,
            resolution: { kind: 'credit' as const, amountCents: 9000, decidedAt: '2026-12-01T10:00:00Z', decidedBy: null },
            credit: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', status: 'review' as const, availableCents: 0 } };
        const pending = renderToStaticMarkup(<BillingReviewContent page={{ ...sample, items: [credit] }} resolutions />);
        expect(pending).toContain('Aguardando conferência do Financeiro');
        expect(pending).toContain('Conferir crédito');
        const confirmed = renderToStaticMarkup(<BillingReviewContent page={{ ...sample, items: [{ ...credit, credit: { ...credit.credit, status: 'available', availableCents: 4500 } }] }} resolutions />);
        expect(confirmed.replace(/\s/g, ' ')).toContain('Saldo registrado: R$ 45,00');
        expect(confirmed).not.toContain('Conferir crédito');
    });
});
