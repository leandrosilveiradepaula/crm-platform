/**
 * Alertas da agenda no celular (notificações do aplicativo instalado pelo
 * navegador). Pure helpers: the clinic's settings, each person's choices, the
 * comparison of two readings of the agenda and the texts of each alert. The
 * service does the storage, the reading of the agenda and the sending.
 */

export const AGENDA_ALERT_SETTINGS_KEY = 'agenda_alerts';

export const AGENDA_ALERT_KINDS = ['newBooking', 'cancellation', 'moved', 'reminder', 'dailySummary'] as const;
export type AgendaAlertKind = (typeof AGENDA_ALERT_KINDS)[number];

export const AGENDA_ALERT_KIND_LABELS: Record<AgendaAlertKind, string> = {
    newBooking: 'Novo agendamento',
    cancellation: 'Horário desmarcado',
    moved: 'Horário remarcado',
    reminder: 'Lembrete antes da sessão',
    dailySummary: 'Resumo do dia',
};

export const AGENDA_ALERT_KIND_HINTS: Record<AgendaAlertKind, string> = {
    newBooking: 'Quando aparece um paciente novo na agenda do profissional.',
    cancellation: 'Quando um horário marcado sai da agenda.',
    moved: 'Quando um horário muda de dia ou de hora.',
    reminder: 'Alguns minutos antes de cada sessão.',
    dailySummary: 'De manhã, quantas sessões tem no dia e a hora da primeira.',
};

/** Words that the texts can use; each alert fills what it knows. */
export const AGENDA_ALERT_PLACEHOLDERS: Record<AgendaAlertKind, readonly string[]> = {
    newBooking: ['{paciente}', '{dia}', '{hora}', '{servico}', '{unidade}'],
    cancellation: ['{paciente}', '{dia}', '{hora}', '{servico}', '{unidade}'],
    moved: ['{paciente}', '{dia}', '{hora}', '{dia_antes}', '{hora_antes}', '{servico}', '{unidade}'],
    reminder: ['{paciente}', '{hora}', '{minutos}', '{servico}', '{unidade}'],
    dailySummary: ['{quantidade}', '{primeira}', '{dia}'],
};

export const AGENDA_ALERT_REMINDER_MINUTES = [0, 10, 15, 30, 60, 120] as const;
export const AGENDA_ALERT_HORIZON_DAYS = [7, 14, 30] as const;
export const AGENDA_ALERT_LIMITS = { title: 60, body: 160, subscriptionsPerUser: 10, perRun: 8 } as const;
/** Two checks closer than this share the same reading (opening screens triggers checks). */
export const AGENDA_ALERT_THROTTLE_MS = 4 * 60 * 1000;

export type PatientNameMode = 'hidden' | 'first' | 'full';
export const PATIENT_NAME_MODE_LABELS: Record<PatientNameMode, string> = {
    hidden: 'Não mostrar o nome (aparece "Paciente")',
    first: 'Só o primeiro nome',
    full: 'Nome completo',
};

export interface AgendaAlertTemplate { title: string; body: string }

export interface AgendaAlertSettings {
    /** Off: nothing goes out and the "Receber alertas" button is hidden. */
    enabled: boolean;
    /** Which alerts the clinic offers; each professional turns their own on or off. */
    kinds: Record<AgendaAlertKind, boolean>;
    /** What each professional starts with, before choosing. */
    defaultReminderMinutes: number;
    /** Local hour from which the summary of the day can go out (the daily run sends it at the latest). */
    summaryHour: number;
    /** The lock screen shows the alert: how much of the patient's name it shows. */
    patientName: PatientNameMode;
    /** How far ahead changes are watched. */
    horizonDays: number;
    templates: Record<AgendaAlertKind, AgendaAlertTemplate>;
}

export const DEFAULT_AGENDA_ALERT_TEMPLATES: Record<AgendaAlertKind, AgendaAlertTemplate> = {
    newBooking: { title: 'Novo agendamento', body: '{paciente} · {dia} às {hora}' },
    cancellation: { title: 'Horário desmarcado', body: '{paciente} · {dia} às {hora}. O horário ficou livre.' },
    moved: { title: 'Horário remarcado', body: '{paciente}: era {dia_antes} às {hora_antes}, agora {dia} às {hora}' },
    reminder: { title: 'Sessão em {minutos} min', body: '{paciente} às {hora} {unidade}' },
    dailySummary: { title: 'Sua agenda de hoje', body: '{quantidade}. Primeira às {primeira}.' },
};

export const DEFAULT_AGENDA_ALERT_SETTINGS: AgendaAlertSettings = {
    enabled: true,
    kinds: { newBooking: true, cancellation: true, moved: true, reminder: true, dailySummary: true },
    defaultReminderMinutes: 30,
    summaryHour: 7,
    patientName: 'first',
    horizonDays: 14,
    templates: DEFAULT_AGENDA_ALERT_TEMPLATES,
};

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) =>
    typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const oneOf = <T extends number | string>(value: unknown, options: readonly T[], fallback: T): T =>
    (options as readonly unknown[]).includes(value) ? value as T : fallback;

export function sanitizeAgendaAlertSettings(input: unknown): AgendaAlertSettings {
    const raw = record(input);
    const kinds = record(raw.kinds);
    const templates = record(raw.templates);
    const defaults = DEFAULT_AGENDA_ALERT_SETTINGS;
    const hour = typeof raw.summaryHour === 'number' && Number.isInteger(raw.summaryHour) && raw.summaryHour >= 5 && raw.summaryHour <= 12 ? raw.summaryHour : defaults.summaryHour;
    return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
        kinds: Object.fromEntries(AGENDA_ALERT_KINDS.map((kind) => [kind, typeof kinds[kind] === 'boolean' ? kinds[kind] : defaults.kinds[kind]])) as Record<AgendaAlertKind, boolean>,
        defaultReminderMinutes: oneOf(raw.defaultReminderMinutes, AGENDA_ALERT_REMINDER_MINUTES, defaults.defaultReminderMinutes),
        summaryHour: hour,
        patientName: oneOf(raw.patientName, ['hidden', 'first', 'full'] as const, defaults.patientName),
        horizonDays: oneOf(raw.horizonDays, AGENDA_ALERT_HORIZON_DAYS, defaults.horizonDays),
        templates: Object.fromEntries(AGENDA_ALERT_KINDS.map((kind) => {
            const item = record(templates[kind]);
            return [kind, {
                title: text(item.title, AGENDA_ALERT_LIMITS.title) || DEFAULT_AGENDA_ALERT_TEMPLATES[kind].title,
                body: text(item.body, AGENDA_ALERT_LIMITS.body) || DEFAULT_AGENDA_ALERT_TEMPLATES[kind].body,
            }];
        })) as Record<AgendaAlertKind, AgendaAlertTemplate>,
    };
}

/** What one person chose. Missing values follow the clinic's defaults. */
export interface AgendaAlertPreferences {
    newBooking: boolean;
    cancellation: boolean;
    moved: boolean;
    /** 0 = no reminder. */
    reminderMinutes: number;
    dailySummary: boolean;
}

export function defaultAgendaAlertPreferences(settings: AgendaAlertSettings): AgendaAlertPreferences {
    return { newBooking: true, cancellation: true, moved: true, reminderMinutes: settings.defaultReminderMinutes, dailySummary: true };
}

export function sanitizeAgendaAlertPreferences(input: unknown, settings: AgendaAlertSettings): AgendaAlertPreferences {
    const raw = record(input);
    const base = defaultAgendaAlertPreferences(settings);
    const bool = (key: keyof AgendaAlertPreferences) => (typeof raw[key] === 'boolean' ? raw[key] as boolean : base[key] as boolean);
    return {
        newBooking: bool('newBooking'),
        cancellation: bool('cancellation'),
        moved: bool('moved'),
        reminderMinutes: oneOf(raw.reminderMinutes, AGENDA_ALERT_REMINDER_MINUTES, base.reminderMinutes),
        dailySummary: bool('dailySummary'),
    };
}

/** The person gets this kind: the clinic offers it and the person did not turn it off. */
export function wantsAlert(settings: AgendaAlertSettings, preferences: AgendaAlertPreferences, kind: AgendaAlertKind): boolean {
    if (!settings.enabled || !settings.kinds[kind]) return false;
    if (kind === 'reminder') return preferences.reminderMinutes > 0;
    return preferences[kind];
}

export const REMINDER_LABEL = (minutes: number) =>
    minutes === 0 ? 'Sem lembrete' : minutes < 60 ? `${minutes} minutos antes` : minutes === 60 ? '1 hora antes' : `${minutes / 60} horas antes`;

// ── Comparing two readings of the agenda ───────────────────────────────

/** One appointment as it is watched: the key is stable across readings (CRM id or ct-<código>). */
export interface WatchedAppointment {
    key: string;
    professionalId: string;
    start: string;
    patient: string | null;
    service: string | null;
    unit: string | null;
}

export type AgendaChange =
    | { kind: 'newBooking'; item: WatchedAppointment }
    | { kind: 'cancellation'; item: WatchedAppointment }
    | { kind: 'moved'; item: WatchedAppointment; before: WatchedAppointment };

/**
 * What changed between the last reading and this one. Only appointments that
 * have not started count, and only inside the window that was already
 * watched: a day that just entered the window is not "new", it was never seen.
 */
export function agendaChanges(previous: readonly WatchedAppointment[], current: readonly WatchedAppointment[],
    window: { now: number; watchedUntil: number }): AgendaChange[] {
    const inside = (item: WatchedAppointment) => {
        const at = Date.parse(item.start);
        return at > window.now && at < window.watchedUntil;
    };
    const before = new Map(previous.map((item) => [item.key, item]));
    const after = new Map(current.map((item) => [item.key, item]));
    const changes: AgendaChange[] = [];
    for (const item of current) {
        const old = before.get(item.key);
        if (!old) {
            if (inside(item)) changes.push({ kind: 'newBooking', item });
        } else if (old.start !== item.start && (inside(item) || inside(old))) {
            changes.push({ kind: 'moved', item, before: old });
        }
    }
    for (const item of previous) {
        if (!after.has(item.key) && inside(item)) changes.push({ kind: 'cancellation', item });
    }
    return changes.sort((a, b) => a.item.start.localeCompare(b.item.start));
}

// ── Texts ──────────────────────────────────────────────────────────────

export function patientLabel(name: string | null, mode: PatientNameMode): string {
    const clean = text(name, 80);
    if (mode === 'hidden' || !clean) return 'Paciente';
    if (mode === 'full') return clean;
    const first = clean.split(' ')[0];
    return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

function dayLabel(iso: string, timeZone: string, now: number): string {
    const key = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
    const at = Date.parse(iso);
    if (key(at) === key(now)) return 'hoje';
    if (key(at) === key(now + 86_400_000)) return 'amanhã';
    const parts = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'short', day: '2-digit', month: '2-digit' }).formatToParts(new Date(at));
    const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
    return `${get('weekday').replace('.', '')} ${get('day')}/${get('month')}`;
}

export function hourLabel(iso: string, timeZone: string): string {
    const [hour, minute] = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).split(':');
    return minute === '00' ? `${Number(hour)}h` : `${Number(hour)}h${minute}`;
}

export function fillAgendaAlert(template: AgendaAlertTemplate, values: Record<string, string>): AgendaAlertTemplate {
    const fill = (value: string, max: number) => value.replace(/\{([a-z_]+)\}/g, (match, key: string) => (key in values ? values[key] : match))
        .replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1').trim().slice(0, max);
    return { title: fill(template.title, AGENDA_ALERT_LIMITS.title), body: fill(template.body, AGENDA_ALERT_LIMITS.body) };
}

export function changeAlert(settings: AgendaAlertSettings, change: AgendaChange, timeZone: string, now: number): AgendaAlertTemplate {
    const item = change.item;
    const values: Record<string, string> = {
        paciente: patientLabel(item.patient, settings.patientName),
        dia: dayLabel(item.start, timeZone, now),
        hora: hourLabel(item.start, timeZone),
        servico: item.service || '',
        unidade: item.unit ? `(${item.unit})` : '',
    };
    if (change.kind === 'moved') {
        values.dia_antes = dayLabel(change.before.start, timeZone, now);
        values.hora_antes = hourLabel(change.before.start, timeZone);
    }
    return fillAgendaAlert(settings.templates[change.kind], values);
}

export function reminderAlert(settings: AgendaAlertSettings, item: WatchedAppointment, minutes: number, timeZone: string): AgendaAlertTemplate {
    return fillAgendaAlert(settings.templates.reminder, {
        paciente: patientLabel(item.patient, settings.patientName),
        hora: hourLabel(item.start, timeZone),
        minutos: String(minutes),
        servico: item.service || '',
        unidade: item.unit ? `(${item.unit})` : '',
    });
}

export function summaryAlert(settings: AgendaAlertSettings, items: readonly WatchedAppointment[], timeZone: string, now: number): AgendaAlertTemplate {
    const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start));
    return fillAgendaAlert(settings.templates.dailySummary, {
        quantidade: sorted.length === 1 ? '1 sessão' : `${sorted.length} sessões`,
        primeira: sorted.length ? hourLabel(sorted[0].start, timeZone) : '',
        dia: dayLabel(new Date(now).toISOString(), timeZone, now),
    });
}

/** Many changes at once (a whole day moved) become one alert instead of a flood. */
export function bundledAlert(count: number): AgendaAlertTemplate {
    return { title: 'Sua agenda mudou', body: `${count} mudanças na sua agenda. Toque para ver.` };
}

/** The reminder is due now: inside the chosen minutes and the session did not start yet. */
export function reminderDueNow(start: string, minutes: number, now: number): boolean {
    if (minutes <= 0) return false;
    const at = Date.parse(start);
    return at > now && at - minutes * 60_000 <= now;
}

/** Local date (YYYY-MM-DD) and hour at a moment. */
export function localDayAndHour(now: number, timeZone: string): { date: string; hour: number } {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
    const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
    return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** The page that opens when the alert is tapped. */
export function agendaAlertUrl(start: string | null, timeZone: string): string {
    if (!start) return '/minha-agenda';
    return `/minha-agenda?dia=${localDayAndHour(Date.parse(start), timeZone).date}`;
}

/** Device label from the browser's user agent, so a person can tell their phones apart. */
export function deviceLabel(userAgent: string | null | undefined): string {
    const agent = userAgent || '';
    const system = /iPhone|iPad/.test(agent) ? (/iPad/.test(agent) ? 'iPad' : 'iPhone')
        : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'Aparelho';
    const browser = /Edg\//.test(agent) ? 'Edge' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox\//.test(agent) ? 'Firefox'
        : /CriOS|Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
    return browser ? `${system} · ${browser}` : system;
}

/** Push service addresses the browsers really use; anything else is refused before it is stored. */
const PUSH_HOSTS = [
    /^fcm\.googleapis\.com$/,
    /^(?:[a-z0-9-]+\.)+push\.services\.mozilla\.com$/,
    /^web\.push\.apple\.com$/,
    /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/,
];
export function isPushEndpoint(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 1000) return false;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && PUSH_HOSTS.some((host) => host.test(url.hostname));
    } catch {
        return false;
    }
}

// ── Frequent check (pg_cron in the clinic's own Supabase) ─────────────

export const AGENDA_ALERT_CHECK_MINUTES = [5, 10, 15] as const;
export const AGENDA_ALERT_CRON_JOB = 'crm-alertas-agenda';

/**
 * SQL to paste once in the Supabase SQL Editor: every few minutes, from 6h to
 * 22h in Brasília (UTC 9h to 1h), the database calls the CRM to check the
 * agenda. Running it again replaces the job.
 */
export function cronJobSql(url: string, token: string, everyMinutes: number): string {
    const minutes = (AGENDA_ALERT_CHECK_MINUTES as readonly number[]).includes(everyMinutes) ? everyMinutes : 10;
    // The code travels in a header: HTTPS, except plain HTTP while developing.
    const address = process.env.NODE_ENV === 'development'
        ? /^https?:\/\/[A-Za-z0-9.:-]+\/api\/cron\/agenda-alerts$/
        : /^https:\/\/[A-Za-z0-9.:-]+\/api\/cron\/agenda-alerts$/;
    if (!address.test(url) || !/^[a-f0-9]{64}$/.test(token)) throw new Error('INVALID');
    return [
        '-- Alertas da agenda no celular: confere a agenda a cada ' + minutes + ' minutos, das 6h às 22h (Brasília).',
        'create extension if not exists pg_cron;',
        'create extension if not exists pg_net;',
        `select cron.unschedule(jobid) from cron.job where jobname = '${AGENDA_ALERT_CRON_JOB}';`,
        `select cron.schedule('${AGENDA_ALERT_CRON_JOB}', '*/${minutes} 0,9-23 * * *', $job$`,
        `  select net.http_get(`,
        `    url := '${url}',`,
        `    headers := jsonb_build_object('Authorization', 'Bearer ${token}'),`,
        `    timeout_milliseconds := 60000`,
        `  );`,
        `$job$);`,
    ].join('\n');
}

/** SQL that stops the frequent check. */
export const CRON_JOB_STOP_SQL = `select cron.unschedule(jobid) from cron.job where jobname = '${AGENDA_ALERT_CRON_JOB}';`;
