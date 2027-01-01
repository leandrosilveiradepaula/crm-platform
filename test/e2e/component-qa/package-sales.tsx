import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { PackageSalesContent } from '@/components/financeiro/PackageSalesContent';
import { PatientPackages } from '@/components/leads/PatientPackages';
import { WorkspaceLayoutProvider } from '@/components/providers/WorkspaceLayoutProvider';

if (new URLSearchParams(location.search).get('theme') === 'dark') document.documentElement.classList.add('dark');
const sale = (id: string, patch: object) => ({
    id, patientId: 'p1', patientName: 'Pessoa de teste', label: 'Pacote de 10 sessões', amountCents: 90000, status: 'open', pixPayload: 'x', qrCodeDataUrl: null,
    createdAt: '2027-02-10T15:00:00.000Z', paidAt: null, canceledAt: null, ...patch,
});
const candidate = (id: string, reviewReasons: string[] = []) => ({ creditId: id, postedOn: '2027-02-11', reference: 'PIX RECEBIDO', reviewReasons });
const report = {
    open: [
        { ...sale('o1', {}), candidates: [candidate('c1')] },
        { ...sale('o2', { patientName: 'Paciente de teste', label: 'Pacote de 5 sessões', amountCents: 50000 }), candidates: [candidate('c2', ['possible_manual_payment'])] },
        { ...sale('o3', { patientName: 'Outra pessoa', label: 'Pacote mensal', amountCents: 30000 }), candidates: [] },
    ],
    recent: [sale('r1', { status: 'paid', paidAt: '2027-02-05T12:00:00.000Z' }), sale('r2', { status: 'canceled', canceledAt: '2027-02-04T12:00:00.000Z', patientName: 'Paciente de teste' })],
    openTruncated: false, catalog: [{ label: 'Pacote de 10 sessões', amountCents: 90000 }, { label: 'Pacote de 5 sessões', amountCents: 50000 }], pixRecipientReady: new URLSearchParams(location.search).get('case') !== 'no-pix', timeZone: 'America/Sao_Paulo',
};
const error = new URLSearchParams(location.search).get('case') === 'load-error';
createRoot(document.getElementById('root')!).render(<WorkspaceLayoutProvider layout="care"><div className="space-y-6 p-4">
    <PackageSalesContent report={error ? null : report as never} error={error ? 'Não foi possível carregar os pacotes.' : null} />
    <div className="max-w-2xl"><PatientPackages leadId="00000000-0000-4000-8000-0000000000a1" /></div>
</div></WorkspaceLayoutProvider>);
