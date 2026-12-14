import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { MonthlyDueDay } from '@/components/leads/MonthlyDueDay';

function App() {
    const [lead, setLead] = useState('synthetic-a');
    const [open, setOpen] = useState(true);
    return <main className="p-4">
        <button type="button" onClick={() => setOpen((value) => !value)}>{open ? 'Fechar ficha' : 'Abrir ficha'}</button>
        <button type="button" onClick={() => { setLead('synthetic-a'); setOpen(true); }}>Paciente A</button>
        <button type="button" onClick={() => { setLead('synthetic-b'); setOpen(true); }}>Paciente B</button>
        {open && <MonthlyDueDay key={lead} leadId={lead} />}
    </main>;
}

createRoot(document.getElementById('root')!).render(<App />);
