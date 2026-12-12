import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { BillingReviewContent } from '@/components/financeiro/BillingReviewContent';
import { WorkspaceLayoutProvider } from '@/components/providers/WorkspaceLayoutProvider';
import type { BillingReviewPage } from '@/services/BillingReviewService';

const data: BillingReviewPage = { timeZone: 'America/Sao_Paulo', next: { before: '2026-12-01T10:00:00.123456+00:00', id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }, items: [
    { appointmentId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', startsAt: '2026-12-01T10:00:00Z', leadId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        patientName: 'Pessoa de teste', serviceName: 'Consulta', professionalName: 'Profissional de teste', paymentStatus: null,
        price: { amountCents: 9000, coverageLabel: 'Plano A' }, priceMismatch: false },
    { appointmentId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', startsAt: '2026-11-30T10:00:00Z', leadId: null,
        patientName: 'Paciente não identificado', serviceName: 'Consulta', professionalName: 'Profissional de teste', paymentStatus: 'paid', price: null, priceMismatch: true },
] };
function App() {
    const [mode, setMode] = useState<'items' | 'empty' | 'error'>('items');
    return <WorkspaceLayoutProvider layout="care"><div className="p-4">
        <div data-qa-controls><button onClick={() => setMode('items')}>Itens</button><button onClick={() => setMode('empty')}>Vazio</button><button onClick={() => setMode('error')}>Erro</button></div>
        <BillingReviewContent page={mode === 'error' ? null : mode === 'empty' ? { ...data, items: [], next: null } : data} />
    </div></WorkspaceLayoutProvider>;
}
createRoot(document.getElementById('root')!).render(<App />);
