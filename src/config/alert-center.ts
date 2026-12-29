/**
 * Alert center settings: quiet hours, how long each alert may wait before it also reaches the manager and the
 * administrator, how long handled alerts are kept, and the text of the phone alert. Pure: no I/O.
 */
import { ALERT_KIND_CONFIG, ESCALATION_ROLES, alertHrefFor, type AlertKind } from './alerts';

export const ALERT_CENTER_SETTINGS_KEY = 'alert_center';

export const ALERT_CENTER_LIMITS = {
    escalationMinutes: { min: 5, max: 1440 },
    retentionDays: { min: 30, max: 365 },
} as const;

export interface AlertCenterSettings {
    /** Outside the working day alerts wait and arrive together; urgent ones always pass. */
    quietEnabled: boolean;
    /** "HH:MM" in the clinic's time zone. */
    quietFrom: string;
    quietTo: string;
    /** Minutes before escalation, only for the kinds the clinic changed. */
    escalationMinutes: Partial<Record<AlertKind, number>>;
    retentionDays: number;
}

export const DEFAULT_ALERT_CENTER_SETTINGS: AlertCenterSettings = {
    quietEnabled: true, quietFrom: '20:00', quietTo: '07:00', escalationMinutes: {}, retentionDays: 90,
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const clamp = (value: unknown, min: number, max: number, fallback: number) => {
    const number = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export function sanitizeAlertCenterSettings(raw: unknown): AlertCenterSettings {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const defaults = DEFAULT_ALERT_CENTER_SETTINGS;
    const limits = ALERT_CENTER_LIMITS.escalationMinutes;
    const escalation: Partial<Record<AlertKind, number>> = {};
    const given = input.escalationMinutes && typeof input.escalationMinutes === 'object' ? input.escalationMinutes as Record<string, unknown> : {};
    for (const kind of Object.keys(ALERT_KIND_CONFIG) as AlertKind[]) {
        if (given[kind] === undefined || given[kind] === null || given[kind] === '') continue;
        const minutes = clamp(given[kind], limits.min, limits.max, ALERT_KIND_CONFIG[kind].escalateMinutes);
        if (minutes !== ALERT_KIND_CONFIG[kind].escalateMinutes) escalation[kind] = minutes;
    }
    return {
        quietEnabled: typeof input.quietEnabled === 'boolean' ? input.quietEnabled : defaults.quietEnabled,
        quietFrom: typeof input.quietFrom === 'string' && TIME.test(input.quietFrom) ? input.quietFrom : defaults.quietFrom,
        quietTo: typeof input.quietTo === 'string' && TIME.test(input.quietTo) ? input.quietTo : defaults.quietTo,
        escalationMinutes: escalation,
        retentionDays: clamp(input.retentionDays, ALERT_CENTER_LIMITS.retentionDays.min, ALERT_CENTER_LIMITS.retentionDays.max, defaults.retentionDays),
    };
}

export function escalationMinutesFor(kind: AlertKind, settings: AlertCenterSettings): number {
    return settings.escalationMinutes[kind] ?? ALERT_KIND_CONFIG[kind].escalateMinutes;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Minutes since midnight in the clinic's time zone. */
export function localMinutes(now: number, timeZone: string): number {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0);
    return get('hour') * 60 + get('minute');
}

/** True inside the quiet period (it may cross midnight; equal start and end means no quiet period). */
export function inQuietHours(settings: AlertCenterSettings, now: number, timeZone: string): boolean {
    if (!settings.quietEnabled || settings.quietFrom === settings.quietTo) return false;
    const at = localMinutes(now, timeZone);
    const from = minutesOf(settings.quietFrom);
    const to = minutesOf(settings.quietTo);
    return from < to ? at >= from && at < to : at >= from || at < to;
}

export interface PushItem { id: string; title: string; body: string | null; patient: string | null; href: string | null; urgent: boolean }

/**
 * The phone alert for one person: one alert says what it is; several arrive together as one. The lock screen
 * shows the patient only as the clinic's privacy setting allows, and never a value or a message.
 */
export function alertPushMessage(items: PushItem[], role: string | null): { title: string; body: string; url: string; tag: string } {
    if (items.length === 1) {
        const [item] = items;
        return {
            title: item.title, body: item.patient ? `${item.patient}. Toque para abrir.` : item.body || 'Toque para abrir.',
            url: alertHrefFor(role, item.href) || '/', tag: `alert-${item.id}`,
        };
    }
    const titles = items.slice(0, 3).map((item) => item.title).join('; ');
    return { title: `${items.length} alertas esperando`, body: items.length > 3 ? `${titles}; e mais ${items.length - 3}.` : `${titles}.`, url: '/', tag: 'alerts-bundle' };
}

/** Roles that get an escalated alert in addition to its audience. */
export const ESCALATION_PUSH_ROLES: readonly string[] = ESCALATION_ROLES;
