import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { currentOnlineStreak, onlineSwitchAlerts, type ModalityRow } from '../src/config/online-switch';
import { DEFAULT_ONLINE_SWITCH_REASONS, DEFAULT_SCHEDULING_SETTINGS, sanitizeOnlineSwitch, sanitizeSchedulingSettings } from '../src/config/scheduling';
import { receptionDraft } from '../src/config/reception-automation';

const NOW = Date.parse('2026-12-10T15:00:00Z');
const DAY = 86_400_000;
const TZ = 'America/Sao_Paulo';
let seq = 0;
const row = (lead: string, daysAgo: number, modality: string | null, extra: Partial<ModalityRow> = {}): ModalityRow => ({
    id: `r${++seq}`, lead_id: lead, professional_id: 'p1', professional_name: 'Dra. Fictícia', starts_at: new Date(NOW - daysAgo * DAY).toISOString(),
    status: 'confirmed', attendance: 'attended', cancel_reason: null, rescheduled_from: null, modality, ...extra,
});
const open = (leadId: string) => ({ name: `Paciente ${leadId}`, kind: 'won' as const });

describe('Mudou para online', () => {
    it('alerts after 2 online sessions in a row of someone who came in person', () => {
        const rows = [row('a', 28, 'in_person'), row('a', 21, 'in_person'), row('a', 14, 'online'), row('a', 7, 'online')];
        const alerts = onlineSwitchAlerts(rows, NOW, 2, TZ, open);
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toMatchObject({ leadId: 'a', sessions: 2, appointmentId: rows[2].id, professionalName: 'Dra. Fictícia' });
        expect(alerts[0].detail).toBe('2 sessões seguidas online, desde 26/11');
    });

    it('counts sessions already booked, so the alert comes when the agenda changes', () => {
        const rows = [row('a', 14, 'in_person'), row('a', 7, 'in_person'), row('a', -1, 'online', { attendance: null }), row('a', -8, 'online', { attendance: null })];
        const alerts = onlineSwitchAlerts(rows, NOW, 2, TZ, open);
        expect(alerts[0].detail).toContain('(2 já marcadas)');
    });

    it('uses the number of sessions set by the clinic, and 0 turns it off', () => {
        const rows = [row('a', 21, 'in_person'), row('a', 14, 'online'), row('a', 7, 'online')];
        expect(onlineSwitchAlerts(rows, NOW, 3, TZ, open)).toHaveLength(0);
        expect(onlineSwitchAlerts([...rows, row('a', 1, 'online')], NOW, 3, TZ, open)).toHaveLength(1);
        expect(onlineSwitchAlerts(rows, NOW, 0, TZ, open)).toHaveLength(0);
    });

    it('ignores always-online patients, a return to in person, cancellations and the unknown modality', () => {
        expect(onlineSwitchAlerts([row('a', 14, 'online'), row('a', 7, 'online')], NOW, 2, TZ, open)).toHaveLength(0);
        expect(onlineSwitchAlerts([row('a', 21, 'in_person'), row('a', 14, 'online'), row('a', 7, 'online'), row('a', -3, 'in_person', { attendance: null })], NOW, 2, TZ, open)).toHaveLength(0);
        expect(onlineSwitchAlerts([row('a', 21, 'in_person'), row('a', 14, 'online'), row('a', 7, 'online', { status: 'cancelled', attendance: null, cancel_reason: 'Viagem' })], NOW, 2, TZ, open)).toHaveLength(0);
        expect(onlineSwitchAlerts([row('a', 28, 'in_person'), row('a', 21, 'online'), row('a', 14, null), row('a', 7, 'online')], NOW, 2, TZ, open)).toHaveLength(1);
    });

    it('leaves once the reason is recorded, and not for people who left the journey or old streaks', () => {
        const rows = [row('a', 21, 'in_person'), row('a', 14, 'online', { modality_change_reason: 'Viagem' }), row('a', 7, 'online')];
        expect(onlineSwitchAlerts(rows, NOW, 2, TZ, open)).toHaveLength(0);
        expect(currentOnlineStreak(rows, NOW)).toMatchObject({ reason: 'Viagem', sessions: 2 });
        const other = [row('b', 21, 'in_person'), row('b', 14, 'online'), row('b', 7, 'online')];
        expect(onlineSwitchAlerts(other, NOW, 2, TZ, () => ({ name: 'B', kind: 'closed' }))).toHaveLength(0);
        const old = [row('c', 90, 'in_person'), row('c', 80, 'online'), row('c', 70, 'online')];
        expect(onlineSwitchAlerts(old, NOW, 2, TZ, open)).toHaveLength(0);
    });

    it('keeps the setting editable with safe defaults', () => {
        expect(DEFAULT_SCHEDULING_SETTINGS.onlineSwitch.sessions).toBe(2);
        expect(sanitizeSchedulingSettings({}).onlineSwitch).toEqual({ sessions: 2, reasons: [...DEFAULT_ONLINE_SWITCH_REASONS] });
        expect(sanitizeOnlineSwitch({ sessions: 0, reasons: ['Viagem', 'viagem', '  ', 'Cirurgia'] })).toEqual({ sessions: 0, reasons: ['Viagem', 'Cirurgia'] });
        expect(sanitizeOnlineSwitch({ sessions: 99 }).sessions).toBe(8);
        expect(sanitizeOnlineSwitch({ sessions: 1 }).sessions).toBe(2);
        expect(sanitizeOnlineSwitch({ reasons: [] }).reasons).toEqual([...DEFAULT_ONLINE_SWITCH_REASONS]);
    });

    it('has a ready message that asks without guessing', () => {
        const text = receptionDraft('online', 'Ana Fictícia')!;
        expect(text).toContain('Oi, Ana!');
        expect(text).not.toMatch(/diagn|tratamento|doença/i);
    });

    it('records the reason only on an online session of the organization, with permission', () => {
        const actions = readFileSync('src/app/(dashboard)/hoje/actions.ts', 'utf8');
        expect(actions).toMatch(/setOnlineSwitchReason[\s\S]*requirePermission\('leads:edit'\)/);
        const service = readFileSync('src/services/SchedulingService.ts', 'utf8');
        expect(service).toMatch(/modality_change_reason: reason[\s\S]*\.eq\('organization_id', organizationId\)\.eq\('modality', 'online'\)/);
        const migration = readFileSync('supabase/migrations/20270106000000_platform_online_switch_reason.sql', 'utf8');
        expect(migration).toContain('ADD COLUMN IF NOT EXISTS modality_change_reason text');
        expect(migration).not.toMatch(/^\s*GRANT/im);
    });
});
