import { describe, expect, it } from 'vitest';
import { preferredAgendaSlot } from '../src/config/agenda-booking';
import type { Slot } from '../src/config/scheduling';

const slots: Slot[] = [
    { ref: 'a', professionalId: 'a', professionalName: 'A', start: '2026-12-22T14:00:00.000Z', end: '2026-12-22T14:50:00.000Z', serviceId: 's', serviceName: 'Sessão', kind: 'every_week' },
    { ref: 'b', professionalId: 'b', professionalName: 'B', start: '2026-12-22T14:00:00.000Z', end: '2026-12-22T14:50:00.000Z', serviceId: 's', serviceName: 'Sessão', kind: 'every_week' },
];

describe('agendamento a partir de uma vaga', () => {
    it('selects the exact professional and instant even when the timestamp uses another offset', () => {
        expect(preferredAgendaSlot(slots, { professionalId: 'b', start: '2026-12-22T11:00:00-03:00' })?.ref).toBe('b');
    });

    it('does not silently select another professional or time when the vacancy is absent', () => {
        expect(preferredAgendaSlot(slots, { professionalId: 'c', start: slots[0].start })).toBeNull();
        expect(preferredAgendaSlot(slots, { professionalId: 'a', start: '2026-12-22T15:00:00Z' })).toBeNull();
        expect(preferredAgendaSlot(slots, { professionalId: 'a', start: 'inválido' })).toBeNull();
    });
});
