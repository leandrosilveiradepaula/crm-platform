import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { PayoutsContent } from '@/components/financeiro/PayoutsContent';
import { WorkspaceLayoutProvider } from '@/components/providers/WorkspaceLayoutProvider';

if (new URLSearchParams(location.search).get('theme') === 'dark') document.documentElement.classList.add('dark');
const row = (id: string, patch: object) => ({
    id, professionalId: 'prof-1', professionalName: 'Ana Teste', periodStart: '2027-03-01', sessions: 3, unpriced: 1, baseCents: 30000, percent: 55, amountCents: 16500,
    status: 'waiting_invoice', alertStatus: 'sent', alertedAt: null, invoiceReceivedAt: null, hasInvoice: false, paidAt: null, paidNote: null,
    coverage: 'particular', invoiceDueOn: '2027-04-12', expectedPayOn: null, remindersCount: 0, deductionCents: 0, ...patch,
});
const report = {
    settings: { enabled: true, closingDay: 5, planClosingDay: null, invoiceDueDays: 7, reminderEveryDays: 3, paymentDays: 5, defaultPercent: 60, percents: {}, servicePercents: {} },
    professionals: [{ id: 'prof-1', name: 'Ana Teste', hasPhone: true }], services: [{ id: 'svc-1', name: 'Psicoterapia' }],
    rows: [row('one', {}), row('old', { professionalName: 'Bia Teste', coverage: 'plan', deductionCents: 1000, amountCents: 5000 })], glosas: [],
};
createRoot(document.getElementById('root')!).render(<WorkspaceLayoutProvider layout="care"><div className="p-4"><PayoutsContent report={report as never} error={null} /></div></WorkspaceLayoutProvider>);
