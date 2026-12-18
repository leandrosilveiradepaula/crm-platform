import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { ChangeFields, changePreview, emptyChange } from '@/components/inbox/ChangeFields';
import { BillingReviewContent } from '@/components/financeiro/BillingReviewContent';
import { WorkspaceLayoutProvider } from '@/components/providers/WorkspaceLayoutProvider';
import type { BillingReviewPage } from '@/services/BillingReviewService';

const data: BillingReviewPage = { timeZone: 'America/Sao_Paulo', next: { before: '2026-12-01T10:00:00.123456+00:00', id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }, items: [
    { appointmentId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', startsAt: '2026-12-01T10:00:00Z', outcome: 'Falta sem aviso',
        patientName: 'Pessoa de teste', serviceName: 'Consulta', professionalName: 'Profissional de teste', paymentStatus: null,
        price: { amountCents: 9000, coverageLabel: 'Plano A' }, priceMismatch: false },
    { appointmentId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', startsAt: '2026-11-30T10:00:00Z', outcome: 'Cancelamento',
        patientName: 'Paciente não identificado', serviceName: 'Consulta', professionalName: 'Profissional de teste', paymentStatus: 'paid', price: null, priceMismatch: true },
] };
function App() {
    const [mode, setMode] = useState<'items' | 'empty' | 'error' | 'move' | 'credits'>('items');
    const [form, setForm] = useState(emptyChange);
    const context = { loadedAt: '2026-12-01T09:00:00Z', timeZone: data.timeZone, cancellation: { enabled: true, freeHours: 24 } };
    const preview = changePreview(context, { start: data.items[0].startsAt, payment: 'paid' }, form, true);
    const credits: BillingReviewPage = { ...data, items: data.items.map((item, i) => ({
        ...item, paymentStatus: 'paid', outcome: 'Cancelamento', resolution: {
            kind: i ? 'refund' : 'credit', amountCents: 9000, decidedAt: context.loadedAt, decidedBy: 'Equipe de teste',
        },
    })) };
    return <WorkspaceLayoutProvider layout="care"><div className="p-4">
        <div data-qa-controls><button onClick={() => setMode('items')}>Itens</button><button onClick={() => setMode('empty')}>Vazio</button><button onClick={() => setMode('error')}>Erro</button>
            <button onClick={() => setMode('move')}>Remarcar</button><button onClick={() => setMode('credits')}>Pendências</button></div>
        {mode === 'move' ? <section className="mx-auto max-w-md rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <ChangeFields data={context} preview={preview} form={form} update={setForm} canResolve />
            <button disabled={!preview.valid}>Confirmar remarcação</button>
        </section> : mode === 'credits' ? <BillingReviewContent page={credits} resolutions /> :
        <BillingReviewContent page={mode === 'error' ? null : mode === 'empty' ? { ...data, items: [], next: null } : data} />}
    </div></WorkspaceLayoutProvider>;
}
createRoot(document.getElementById('root')!).render(<App />);
