import React from 'react';
import { createRoot } from 'react-dom/client';
import { AgendaView } from '@/components/agenda/AgendaView';
import { DEFAULT_SCHEDULING_SETTINGS } from '@/config/scheduling';

const professionals = Array.from({ length: 6 }, (_, i) => ({
    id: `p${i}`, name: `Profissional ${i}`, serviceIds: [], units: [], hours: null,
    phone: '', profession: '', notes: '',
}));
const free = professionals.map((p) => ({
    professionalId: p.id, professionalName: p.name,
    start: '2026-12-21T14:00:00Z', end: '2026-12-21T15:00:00Z',
}));
const closedDay = new URLSearchParams(location.search).get('closedDay') === '1';
if (closedDay) free.push({
    professionalId: 'p0', professionalName: 'Profissional 0',
    start: '2026-12-26T18:15:00Z', end: '2026-12-26T19:05:00Z',
});
const week = {
    weekStart: '2026-12-21', serverNow: '2026-12-21T12:00:00Z',
    settings: { ...DEFAULT_SCHEDULING_SETTINGS, provider: closedDay ? 'clinica_total' : 'simulated', professionals },
    appointments: [], free, series: [], blocks: [], waitlist: [], source: closedDay ? 'clinica_total' : 'crm', truncated: false,
};
const initialView = new URLSearchParams(location.search).get('mode') === 'week' ? 'week' : 'day';
createRoot(document.getElementById('root')).render(<AgendaView week={week} initialView={initialView} />);
