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
        expect(html).toContain('Abrir detalhes de Paciente teste');
        expect(html).toContain('Veio');
        expect(html).toContain('Faltou');
    });

    it('does not offer attendance actions for a read-only Clínica Total appointment', () => {
        const external = { ...day, source: 'clinica_total', appointments: day.appointments!.map(item => ({ ...item, source: 'clinica_total' })) } as MyAgendaDay;
        const html = renderToStaticMarkup(<MyAgendaView day={external} />);
        expect(html).toContain('alterações são feitas no sistema de origem');
        expect(html).not.toContain('Faltou (cobrável)');
        expect(html).not.toContain('Online ou presencial');
    });

    it('shows the service, modality and unit before the card is opened', () => {
        const withDetails = { ...day, appointments: day.appointments!.map(item => ({ ...item, modality: 'online', unit: 'Centro' })) } as MyAgendaDay;
        const html = renderToStaticMarkup(<MyAgendaView day={withDetails} />);
        const summary = html.match(/<summary[^>]*aria-label="Abrir detalhes de Paciente teste[^>]*>[\s\S]*?<\/summary>/)?.[0];
        expect(summary).toContain('Sessão');
        expect(summary).toContain('Online');
        expect(summary).toContain('Centro');
    });
});
