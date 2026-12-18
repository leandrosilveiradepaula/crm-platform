import { describe, expect, it } from 'vitest';
import {
    agendaChanges, changeAlert, cronJobSql, deviceLabel, isPushEndpoint, patientLabel, reminderAlert, reminderDueNow, sanitizeAgendaAlertPreferences,
    sanitizeAgendaAlertSettings, summaryAlert, wantsAlert, type WatchedAppointment,
} from '../src/config/agenda-alerts';
import { isPublicRoute } from '../src/lib/public-routes';

const TZ = 'America/Sao_Paulo';
const NOW = Date.parse('2026-12-14T12:00:00Z'); // 9h em Brasília
const at = (iso: string) => new Date(iso).toISOString();
const item = (key: string, start: string, extra: Partial<WatchedAppointment> = {}): WatchedAppointment =>
    ({ key, professionalId: 'p1', start: at(start), patient: 'MARIA SOUZA', service: 'Psicoterapia', unit: 'Zona Sul', ...extra });

describe('agenda alert settings', () => {
    it('fills defaults and refuses unknown values', () => {
        const settings = sanitizeAgendaAlertSettings({ patientName: 'everything', horizonDays: 99, summaryHour: 3, kinds: { reminder: false }, templates: { newBooking: { title: '  ', body: 'Oi {paciente}' } } });
        expect(settings.enabled).toBe(true);
        expect(settings.patientName).toBe('first');
        expect(settings.horizonDays).toBe(14);
        expect(settings.summaryHour).toBe(7);
        expect(settings.kinds.reminder).toBe(false);
        expect(settings.templates.newBooking).toEqual({ title: 'Novo agendamento', body: 'Oi {paciente}' });
    });

    it('a person gets only what the clinic offers and they did not turn off', () => {
        const settings = sanitizeAgendaAlertSettings({ kinds: { cancellation: false } });
        const prefs = sanitizeAgendaAlertPreferences({ newBooking: false, reminderMinutes: 15 }, settings);
        expect(wantsAlert(settings, prefs, 'newBooking')).toBe(false);
        expect(wantsAlert(settings, prefs, 'cancellation')).toBe(false);
        expect(wantsAlert(settings, prefs, 'moved')).toBe(true);
        expect(wantsAlert(settings, prefs, 'reminder')).toBe(true);
        expect(wantsAlert(settings, { ...prefs, reminderMinutes: 0 }, 'reminder')).toBe(false);
        expect(wantsAlert({ ...settings, enabled: false }, prefs, 'moved')).toBe(false);
        expect(sanitizeAgendaAlertPreferences({ reminderMinutes: 7 }, settings).reminderMinutes).toBe(30);
    });
});

describe('agendaChanges', () => {
    const window = { now: NOW, watchedUntil: Date.parse('2026-12-20T00:00:00Z') };

    it('finds new, cancelled and moved appointments', () => {
        const previous = [item('a', '2026-12-15T13:00:00Z'), item('b', '2026-12-16T13:00:00Z'), item('c', '2026-12-17T13:00:00Z')];
        const current = [item('a', '2026-12-15T13:00:00Z'), item('c', '2026-12-18T13:00:00Z'), item('d', '2026-12-19T13:00:00Z')];
        const changes = agendaChanges(previous, current, window);
        expect(changes.map((change) => `${change.kind}:${change.item.key}`)).toEqual(['cancellation:b', 'moved:c', 'newBooking:d']);
    });

    it('ignores days that just entered the window and sessions already past', () => {
        const previous = [item('old', '2026-12-14T11:00:00Z')];
        const current = [item('later', '2026-12-25T13:00:00Z')];
        expect(agendaChanges(previous, current, window)).toEqual([]);
    });
});

describe('alert texts', () => {
    const settings = sanitizeAgendaAlertSettings(null);

    it('shows only the first name by default, and nothing when hidden', () => {
        expect(patientLabel('MARIA SOUZA', 'first')).toBe('Maria');
        expect(patientLabel('Maria Souza', 'hidden')).toBe('Paciente');
        expect(patientLabel(null, 'full')).toBe('Paciente');
        const alert = changeAlert(settings, { kind: 'newBooking', item: item('a', '2026-12-15T19:00:00Z') }, TZ, NOW);
        expect(alert).toEqual({ title: 'Novo agendamento', body: 'Maria · amanhã às 16h' });
    });

    it('describes a moved session with before and after', () => {
        const alert = changeAlert(settings, { kind: 'moved', item: item('a', '2026-12-14T19:30:00Z'), before: item('a', '2026-12-15T19:00:00Z') }, TZ, NOW);
        expect(alert.body).toBe('Maria: era amanhã às 16h, agora hoje às 16h30');
    });

    it('reminder and summary', () => {
        expect(reminderAlert(settings, item('a', '2026-12-14T12:30:00Z'), 30, TZ)).toEqual({ title: 'Sessão em 30 min', body: 'Maria às 9h30 (Zona Sul)' });
        const summary = summaryAlert(settings, [item('b', '2026-12-14T17:00:00Z'), item('a', '2026-12-14T13:00:00Z')], TZ, NOW);
        expect(summary).toEqual({ title: 'Sua agenda de hoje', body: '2 sessões. Primeira às 10h.' });
    });

    it('reminder is due only inside the chosen minutes and before the start', () => {
        expect(reminderDueNow(at('2026-12-14T12:20:00Z'), 30, NOW)).toBe(true);
        expect(reminderDueNow(at('2026-12-14T12:40:00Z'), 30, NOW)).toBe(false);
        expect(reminderDueNow(at('2026-12-14T11:59:00Z'), 30, NOW)).toBe(false);
        expect(reminderDueNow(at('2026-12-14T12:20:00Z'), 0, NOW)).toBe(false);
    });
});

describe('devices and routes', () => {
    it('accepts only real push services', () => {
        expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
        expect(isPushEndpoint('https://web.push.apple.com/QK9')).toBe(true);
        expect(isPushEndpoint('https://evil.example.com/x')).toBe(false);
        expect(isPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    });

    it('names the phone from the browser', () => {
        expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Version/17.0 Mobile Safari/604.1')).toBe('iPhone · Safari');
        expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36')).toBe('Android · Chrome');
    });

    it('opens the app files and nothing else', () => {
        expect(isPublicRoute('/sw.js')).toBe(true);
        expect(isPublicRoute('/app.webmanifest')).toBe(true);
        expect(isPublicRoute('/app-icon/default/192')).toBe(true);
        expect(isPublicRoute('/app-icon/0b1c2d3e-0000-4000-8000-000000000000/maskable')).toBe(true);
        expect(isPublicRoute('/app-icon/../settings/192')).toBe(false);
        expect(isPublicRoute('/api/cron/agenda-alerts')).toBe(true);
        expect(isPublicRoute('/api/push/renew')).toBe(false);
    });

    it('builds the pg_cron SQL only with a valid code', () => {
        const token = 'a'.repeat(64);
        const sql = cronJobSql('https://crm.example.com/api/cron/agenda-alerts', token, 10);
        expect(sql).toContain("'*/10 0,9-23 * * *'");
        expect(sql).toContain(`Bearer ${token}`);
        expect(() => cronJobSql("https://x.com/api/cron/agenda-alerts'; drop table x;--", token, 10)).toThrow();
        expect(() => cronJobSql('https://crm.example.com/api/cron/agenda-alerts', "x'", 10)).toThrow();
    });
});
