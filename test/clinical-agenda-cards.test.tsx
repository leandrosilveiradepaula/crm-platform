import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/app/(dashboard)/minha-agenda/actions', () => ({ getMyAttendanceCharge: vi.fn(), markMyAttendance: vi.fn(), setMyAppointmentModality: vi.fn() }));
vi.mock('@/components/agenda/AgendaAlertsPanel', () => ({ AgendaAlertsPanel: () => null }));
vi.mock('@/components/agenda/MyAgendaClosedTimes', () => ({ MyAgendaClosedTimes: () => null }));
vi.mock('@/components/agenda/UndoAttendanceDialog', () => ({ UndoAttendanceDialog: () => null }));
vi.mock('@/components/financeiro/announce-rebuild', () => ({ announceRebuild: vi.fn() }));

import { MyAgendaView } from '../src/components/agenda/MyAgendaView';
import type { MyAgendaDay } from '../src/app/(dashboard)/minha-agenda/actions';

const day = {
    date: '2026-12-21', today: '2026-12-21', serverNow: '2026-12-21T16:00:00Z', timeZone: 'UTC',
    provider: 'crm', providerLabel: 'CRM', professionals: [{ id: 'p', name: 'Profissional', color: 1 }],
    professionalId: 'p', isOwn: true, canManageAgenda: false, source: 'crm', unlinked: false,
    appointments: [{ id: 'a', start: '2026-12-21T15:00:00Z', end: '2026-12-21T15:50:00Z', leadName: 'Paciente teste', serviceName: 'Sessão', status: 'confirmed', source: 'crm', attendance: null, modality: null, isSimulated: false }],
} as unknown as MyAgendaDay;

describe('detalhes dos horários em Minha agenda', () => {
    it('offers a keyboard-native disclosure and existing attendance actions for CRM appointments', () => {
        const html = renderToStaticMarkup(<MyAgendaView day={day} />);
        expect(html).toContain('<details>');
        expect(html).toContain('Abrir ações de Paciente teste');
        expect(html).toContain('Veio');
        expect(html).toContain('Faltou');
    });

    it('shows disabled actions for a read-only Clínica Total appointment', () => {
        const external = { ...day, canManageAgenda: true, source: 'clinica_total', appointments: day.appointments!.map(item => ({ ...item, source: 'clinica_total' })) } as MyAgendaDay;
        const html = renderToStaticMarkup(<MyAgendaView day={external} />);
        for (const action of ['Veio', 'Faltou', 'Remarcar', 'Cancelar']) {
            expect(html).toMatch(new RegExp(`<button[^>]*disabled[^>]*>${action}</button>`));
        }
        expect(html).toContain('Disponíveis na agenda do CRM');
        expect(html).not.toContain('Online ou presencial');
    });

    it('shows the service, modality and unit before the card is opened', () => {
        const withDetails = { ...day, appointments: day.appointments!.map(item => ({ ...item, modality: 'online', unit: 'Centro' })) } as MyAgendaDay;
        const html = renderToStaticMarkup(<MyAgendaView day={withDetails} />);
        const summary = html.match(/<summary[^>]*aria-label="Abrir ações de Paciente teste[^>]*>[\s\S]*?<\/summary>/)?.[0];
        expect(summary).toContain('Sessão');
        expect(summary).toContain('Online');
        expect(summary).toContain('Centro');
    });

    it('offers management actions to users who can manage the agenda without repeating the card', () => {
        const managerDay = { ...day, canManageAgenda: true, appointments: day.appointments!.map(item => ({ ...item, leadId: 'lead-1' })) } as MyAgendaDay;
        const html = renderToStaticMarkup(<MyAgendaView day={managerDay} />);
        expect(html).toContain('Gerenciar agendamento');
        expect(html).toContain('Abrir ficha');
        expect(html.match(/Paciente teste/g)).toHaveLength(2); // accessible label and visible card
        const professionalHtml = renderToStaticMarkup(<MyAgendaView day={{ ...managerDay, canManageAgenda: false }} />);
        expect(professionalHtml).not.toContain('Gerenciar agendamento');
        expect(professionalHtml).not.toContain('Abrir ficha');
    });

    it('provides direct reschedule and cancel actions for a future CRM appointment', () => {
        const future = { ...day, canManageAgenda: true, appointments: day.appointments!.map(item => ({ ...item, start: '2026-12-21T18:00:00Z', leadId: 'lead-1' })) } as MyAgendaDay;
        const html = renderToStaticMarkup(<MyAgendaView day={future} />);
        expect(html).toContain('>Remarcar</button>');
        expect(html).toContain('>Cancelar</button>');
        expect(html).toMatch(/<button[^>]*disabled[^>]*>Veio<\/button>/);
    });
});
