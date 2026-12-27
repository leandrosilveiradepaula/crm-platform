import { describe, expect, it } from 'vitest';
import { attendsOnline, availableSlots, needsRoom, schedulingAgentNote, pickRoom, roomPlan, sanitizeSchedulingSettings } from '../src/config/scheduling';

const base = {
    provider: 'crm', timeZone: 'America/Sao_Paulo',
    services: [{ id: 'psi', name: 'Psicoterapia', durationMinutes: 50 }, { id: 'neuro', name: 'Neuropsicologia', durationMinutes: 50 }],
    units: [{ name: 'Centro', modality: 'in_person' }, { name: 'Sul', modality: 'in_person' }],
    professionals: [
        { id: 'ana', name: 'Ana', serviceIds: ['psi', 'neuro'], units: ['Centro'] },
        { id: 'bia', name: 'Bia', serviceIds: ['psi'], units: ['Centro'], preferredRoomIds: ['r2', 'gone'] },
        { id: 'online', name: 'Online', serviceIds: ['psi'], units: ['Centro'], attendsInPerson: false, placeHours: { online: [[], [{ start: '09:00', end: '10:00' }], [], [], [], [], []], office: null } },
    ],
    rooms: [
        { id: 'r1', name: 'Sala 1', unit: 'Centro' },
        { id: 'r2', name: 'Sala 2', unit: 'centro', serviceIds: ['psi', 'bad'] },
        { id: 'r3', name: 'Sala 3', unit: 'Centro', serviceIds: ['neuro'], active: false },
        { id: 'r1', name: 'Repetida', unit: 'Centro' },
        { id: 'r4', name: 'sala 1', unit: 'Centro' },
        { id: 'x1', name: 'Sem unidade', unit: 'Norte' },
    ],
    hours: [[], [{ start: '09:00', end: '10:00' }], [], [], [], [], []],
    minNoticeHours: 0, horizonDays: 2,
};
const settings = sanitizeSchedulingSettings(base);
const MONDAY_6AM = Date.UTC(2025, 11, 1, 9, 0);

describe('Salas das unidades', () => {
    it('keeps rooms of listed units only, unique by unit and name, and cleans the lists', () => {
        expect(settings.rooms.map((room) => `${room.id}:${room.unit}:${room.name}:${room.active}`)).toEqual(['r1:Centro:Sala 1:true', 'r2:Centro:Sala 2:true', 'r3:Centro:Sala 3:false']);
        expect(settings.rooms[1].serviceIds).toEqual(['psi']);
        expect(settings.professionals.find((item) => item.id === 'bia')?.preferredRoomIds).toEqual(['r2']);
    });

    it('lists the rooms a session may use, preferred first, skipping inactive ones and other services', () => {
        const bia = settings.professionals.find((item) => item.id === 'bia')!;
        expect(roomPlan(settings, bia, 'psi').rooms.map((room) => room.id)).toEqual(['r2', 'r1']);
        const ana = settings.professionals.find((item) => item.id === 'ana')!;
        expect(roomPlan(settings, ana, 'neuro').rooms.map((room) => room.id)).toEqual(['r1']);
        expect(roomPlan(settings, ana, 'neuro').constrained).toBe(true);
        expect(roomPlan({ rooms: [], units: settings.units }, ana, 'psi').constrained).toBe(false);
    });

    it('takes a room only for in-person sessions at the clinic', () => {
        expect(needsRoom('in_person', null)).toBe(true);
        expect(needsRoom(null, null)).toBe(true);
        expect(needsRoom('online', null)).toBe(false);
        expect(needsRoom('in_person', 'professional_office')).toBe(false);
    });

    it('picks the first room free for the whole time', () => {
        const rooms = settings.rooms.filter((room) => room.active);
        const start = Date.UTC(2025, 11, 1, 12, 0);
        const end = start + 50 * 60_000;
        const busy = [{ roomId: 'r1', start: new Date(start - 10 * 60_000).toISOString(), end: new Date(start + 10 * 60_000).toISOString() }];
        expect(pickRoom(rooms, busy, start, end)?.id).toBe('r2');
        expect(pickRoom(rooms, [...busy, { roomId: 'r2', start: new Date(start).toISOString(), end: new Date(end).toISOString() }], start, end)).toBeNull();
        expect(pickRoom(rooms, [{ roomId: 'r1', start: new Date(end).toISOString(), end: new Date(end + 3_600_000).toISOString() }], start, end)?.id).toBe('r1');
    });

    it('drops the slot when every room is taken, or marks it for the reception', () => {
        const at = (hour: number) => new Date(Date.UTC(2025, 11, 1, hour, 0)).toISOString();
        const taken = [{ roomId: 'r1', start: at(12), end: at(13) }, { roomId: 'r2', start: at(12), end: at(13) }];
        const free = availableSlots(settings, { serviceId: 'psi', professionalId: 'bia', now: MONDAY_6AM });
        expect(free.map((slot) => slot.start)).toContain(at(12));
        const blocked = availableSlots(settings, { serviceId: 'psi', professionalId: 'bia', now: MONDAY_6AM, roomBusy: taken });
        expect(blocked.map((slot) => slot.start)).not.toContain(at(12));
        const marked = availableSlots(settings, { serviceId: 'psi', professionalId: 'bia', now: MONDAY_6AM, roomBusy: taken, includeRoomFull: true });
        expect(marked.find((slot) => slot.start === at(12))?.roomFull).toBe(true);
        // A professional who only attends online never needs a room (and is offered only online).
        expect(availableSlots(settings, { serviceId: 'psi', professionalId: 'online', place: 'online', now: MONDAY_6AM, roomBusy: taken }).map((slot) => slot.start)).toContain(at(12));
    });

    it('does not limit a unit that has no rooms', () => {
        const none = sanitizeSchedulingSettings({ ...base, rooms: [] });
        expect(availableSlots(none, { serviceId: 'psi', professionalId: 'bia', now: MONDAY_6AM, roomBusy: [{ roomId: 'r1', start: new Date(Date.UTC(2025, 11, 1, 12)).toISOString(), end: new Date(Date.UTC(2025, 11, 1, 13)).toISOString() }] })).not.toHaveLength(0);
    });
});

describe('Horários por local', () => {
    const week = (start: string, end: string) => [[], [{ start, end }], [], [], [], [], []];
    const placed = sanitizeSchedulingSettings({
        ...base, rooms: [],
        hours: week('09:00', '10:00'),
        placeHours: { online: week('18:00', '19:00'), office: [[]] }, // the clinic has no online grid: only professionals do
        professionals: [
            { id: 'ana', name: 'Ana', serviceIds: ['psi'], units: ['Centro'] },
            { id: 'bia', name: 'Bia', serviceIds: ['psi'], units: ['Centro'], placeHours: { online: week('20:00', '21:00'), office: week('14:00', '15:00') } },
            { id: 'cid', name: 'Cid', serviceIds: ['psi'], attendsInPerson: false, onlineMinAge: 12, placeHours: { online: week('18:00', '19:00'), office: null } },
        ],
    });
    const hours = (place: 'clinic' | 'online' | 'office', professional?: string) =>
        availableSlots(placed, { serviceId: 'psi', professionalId: professional, place, now: MONDAY_6AM })
            .filter((slot) => slot.start.startsWith('2025-12-01')).map((slot) => `${slot.professionalId}@${new Date(slot.start).getUTCHours() - 3}`);

    it('keeps each grid, and a grid that is not a full week follows the clinic', () => {
        expect(placed.placeHours).toEqual({ office: null });
        expect(placed.professionals.find((item) => item.id === 'ana')?.placeHours?.online).toBeNull();
        expect(placed.professionals.find((item) => item.id === 'bia')?.placeHours?.office?.[1]).toEqual([{ start: '14:00', end: '15:00' }]);
    });

    it('offers each place only at its own hours', () => {
        expect(hours('clinic')).toEqual(['ana@9', 'bia@9']);
        // Online hours are only the professional's own: none registered means no online.
        expect(hours('online', 'ana')).toEqual([]);
        expect(hours('online', 'bia')).toEqual(['bia@20']);
        expect(hours('office', 'bia')).toEqual(['bia@14']);
        // No own office grid: follows the clinic's hours.
        expect(hours('office', 'ana')).toEqual(['ana@9']);
    });

    it('lets the assistant offer online only to who has online hours and a minimum age', () => {
        const [ana, bia, cid] = ['ana', 'bia', 'cid'].map((id) => placed.professionals.find((item) => item.id === id)!);
        expect(attendsOnline(placed, ana)).toBe(false);
        expect(attendsOnline(placed, bia)).toBe(false); // has hours but no minimum age
        expect(attendsOnline(placed, cid)).toBe(true);
        expect(schedulingAgentNote(placed)).toContain('online a partir de 12 anos');
        expect(schedulingAgentNote(placed)).toContain('modalidade');
    });

    it('does not offer the clinic or the office to who attends only online', () => {
        expect(hours('clinic', 'cid')).toEqual([]);
        expect(hours('office', 'cid')).toEqual([]);
        expect(hours('online', 'cid')).toEqual(['cid@18']);
    });
});
