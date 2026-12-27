import { expect, it as test } from 'vitest';
import { DEFAULT_SCHEDULING_SETTINGS, availableSlots, rotationOffer, rotationOrder, sanitizeSchedulingSettings, type Slot } from '../src/config/scheduling';

const slot = (professionalId: string, start: string): Slot => ({
    ref: `${professionalId}@${start}`, start, end: new Date(Date.parse(start) + 3_600_000).toISOString(),
    serviceId: 's1', serviceName: 'Sessão', professionalId, professionalName: professionalId.toUpperCase(), kind: 'every_week',
});

test('defaults: 48 h for a new patient, 6 times, 7 days of turns', () => {
    const settings = sanitizeSchedulingSettings(null);
    expect(settings.newPatientNoticeHours).toBe(48);
    expect(settings.offerSize).toBe(6);
    expect(settings.rotationWindowDays).toBe(7);
    expect(settings.minNoticeHours).toBe(DEFAULT_SCHEDULING_SETTINGS.minNoticeHours);
    const custom = sanitizeSchedulingSettings({ newPatientNoticeHours: 72, offerSize: 8, rotationWindowDays: 0 });
    expect(custom.newPatientNoticeHours).toBe(72);
    expect(custom.offerSize).toBe(8);
    // Out of range falls back to the default.
    expect(custom.rotationWindowDays).toBe(7);
});

test('the turn order puts who received a new patient the longest ago first', () => {
    const last = new Map([['a', '2026-12-20T10:00:00Z'], ['b', '2026-12-10T10:00:00Z']]);
    expect(rotationOrder(['a', 'b', 'c'], last)).toEqual(['c', 'b', 'a']);
});

test('the offer takes one time from each professional, in turn, not just the earliest times', () => {
    const slots = [
        slot('a', '2026-12-30T09:00:00Z'), slot('a', '2026-12-30T10:00:00Z'), slot('a', '2026-12-30T11:00:00Z'), slot('a', '2026-12-30T12:00:00Z'),
        slot('b', '2026-12-30T13:00:00Z'), slot('c', '2026-12-31T09:00:00Z'),
    ];
    const offer = rotationOffer(slots, ['c', 'b', 'a'], { size: 3, windowDays: 7 });
    expect(offer.map((item) => item.professionalId).sort()).toEqual(['a', 'b', 'c']);
    // Result stays in time order.
    expect(offer.map((item) => item.start)).toEqual([...offer.map((item) => item.start)].sort());
});

test('with a size larger than the first round, the second round follows the same order', () => {
    const slots = [
        slot('a', '2026-12-30T09:00:00Z'), slot('a', '2026-12-30T10:00:00Z'), slot('b', '2026-12-30T09:00:00Z'), slot('b', '2026-12-30T10:00:00Z'),
    ];
    const offer = rotationOffer(slots, ['b', 'a'], { size: 3, windowDays: 7 });
    expect(offer.filter((item) => item.professionalId === 'b').length).toBe(2);
    expect(offer.filter((item) => item.professionalId === 'a').length).toBe(1);
});

test('times beyond the window are only used to fill the list', () => {
    const slots = [slot('a', '2026-12-30T09:00:00Z'), slot('b', '2027-01-20T09:00:00Z'), slot('b', '2027-01-21T09:00:00Z')];
    const tight = rotationOffer(slots, ['b', 'a'], { size: 2, windowDays: 7 });
    expect(tight.map((item) => item.professionalId)).toEqual(['a', 'b']);
    expect(rotationOffer([], ['a'], { size: 3, windowDays: 7 })).toHaveLength(0);
});

test('a new patient only sees times after the new-patient notice', () => {
    const settings = sanitizeSchedulingSettings({
        provider: 'crm', horizonDays: 10, minNoticeHours: 2, newPatientNoticeHours: 48,
        services: [{ id: 's1', name: 'Sessão', durationMinutes: 60 }],
        professionals: [{ id: 'p1', name: 'Ana', serviceIds: ['s1'], hours: null }],
        hours: [[{ start: '08:00', end: '18:00' }], [{ start: '08:00', end: '18:00' }], [{ start: '08:00', end: '18:00' }], [{ start: '08:00', end: '18:00' }], [{ start: '08:00', end: '18:00' }], [{ start: '08:00', end: '18:00' }], [{ start: '08:00', end: '18:00' }]],
    });
    // Wednesday 17:00 in São Paulo.
    const now = Date.parse('2026-12-23T20:00:00Z');
    const returning = availableSlots(settings, { serviceId: 's1', now, limit: 1 });
    const fresh = availableSlots(settings, { serviceId: 's1', now, limit: 1, newPatient: true });
    expect(Date.parse(returning[0].start) < now + 48 * 3_600_000).toBe(true);
    expect(Date.parse(fresh[0].start) >= now + 48 * 3_600_000).toBe(true);
});
