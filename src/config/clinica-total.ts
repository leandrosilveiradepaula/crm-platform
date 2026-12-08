/**
 * Clínica Total (agenda used by the clinic today), read through its chatbot
 * integration API. Only what the documentation sent by its support shows
 * (Postman collection, 07/12/2026) and what a read-only test confirmed:
 *
 * - `GET agenda?de&ate&agendados=S|N&codigo_profissional&pagina&itens_por_pagina`:
 *   booked appointments (S) or free slots (N). Free slots come ready, one
 *   `codigo_agenda` each. There is no end time.
 * - `data_hora_inicio` is the clinic's local time written with a "Z", e.g.
 *   "2026-12-08T07:10:00.000Z" for 07:10 in São Paulo.
 * - `atendido` is "S" (came), "N" (missed) or null (not marked yet).
 * - `profissional_horario`: weekly hours per professional, `dia_semana`
 *   1 = Sunday … 7 = Saturday, `intervalo` = length of each slot in minutes.
 *
 * This file is pure (no network): the calls live in ClinicaTotalService.
 */
import { SCHEDULING_LIMITS, sanitizeSchedulingSettings, weeklyOf, zonedTimeToUtc, type SchedulingSettings, type SlotKind, type TimeInterval } from './scheduling';
import type { AgendaAppointment, FreeWindow } from './agenda';

export const CLINICA_TOTAL_BASE_URL = 'https://api.clinicatotal.com.br/v1/integracoes/chatbot';
/** Slot length when the professional's hours do not say (most sessions are 50 minutes). */
export const CLINICA_TOTAL_DEFAULT_MINUTES = 50;
export const CLINICA_TOTAL_PAGE_SIZE = 1000;
/** Weeks before and after a free slot looked at to tell a one-off hole from a time free every week. */
export const CLINICA_TOTAL_WEEKS_AROUND = 2;
/** Prefix of professional ids not yet linked to one in Configurações → Agenda. */
export const CLINICA_TOTAL_PROFESSIONAL_PREFIX = 'ct-';

export interface ClinicaTotalAgendaRow {
    codigo_agenda: number;
    data_hora_inicio: string;
    nome_filial?: string | null;
    nome_servico?: string | null;
    especialidade?: string | null;
    codigo_profissional: number;
    nome_profissional?: string | null;
    codigo_cliente?: number | null;
    nome_cliente?: string | null;
    atendido?: string | null;
    confirmado_pelo_cliente?: string | null;
    cancelado_pelo_cliente?: string | null;
}

export interface ClinicaTotalHourRow {
    codigo_profissional: number;
    dia_semana: number;
    hora_inicial: string;
    hora_final: string;
    intervalo: number | null;
}

export interface ClinicaTotalProfessional {
    code: number; name: string; specialty: string;
    /** False when the Clínica Total marks the person inactive; their old hours may still be there. */
    active?: boolean;
}

/**
 * Professionals to link, active and inactive (a person may be inactive in
 * the Clínica Total and still have hours there), in alphabetical order.
 */
export function withInactiveProfessionals(active: readonly ClinicaTotalProfessional[], all: readonly ClinicaTotalProfessional[]): ClinicaTotalProfessional[] {
    const codes = new Set(active.map((item) => item.code));
    return sortProfessionals([
        ...active.map((item) => ({ ...item, active: true })),
        ...all.filter((item) => !codes.has(item.code)).map((item) => ({ ...item, active: false })),
    ]);
}

/** In alphabetical order of name, accents and case ignored. */
export function sortProfessionals(list: ClinicaTotalProfessional[]): ClinicaTotalProfessional[] {
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
}

/** Adds people found by a name search to the list to link, without repeating anyone; alphabetical. */
export function mergeProfessionals(list: readonly ClinicaTotalProfessional[], found: readonly ClinicaTotalProfessional[]): ClinicaTotalProfessional[] {
    const codes = new Set(list.map((item) => item.code));
    return sortProfessionals([...list, ...found.filter((item) => !codes.has(item.code))]);
}

const searchText = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Whether a professional of the Clínica Total fits a search: every typed word is part of the name. */
export function matchesProfessionalSearch(item: Pick<ClinicaTotalProfessional, 'name' | 'specialty'>, query: string): boolean {
    const words = searchText(query).split(/\s+/).filter(Boolean);
    const text = searchText(`${item.name} ${item.specialty}`);
    return words.every((word) => text.includes(word));
}

/** What the settings screen shows about the connection; the key itself never leaves the server. */
export interface ClinicaTotalConnectionView {
    hasKey: boolean;
    keyHint: string | null;
    encryptionReady: boolean;
    lastTest: { at: string; ok: boolean; message: string } | null;
}

/** Last characters of the key, so the team knows which one is saved. */
export const clinicaTotalKeyHint = (key: string) => key.trim().slice(-2);

/** A key as the support sends it: letters and digits, no spaces. */
export const looksLikeClinicaTotalKey = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(value.trim());

/**
 * The instant of a Clínica Total date. The API writes the clinic's local
 * time with a "Z", so the digits are read as local time of `timeZone`.
 */
export function clinicaTotalInstant(raw: unknown, timeZone: string): number | null {
    if (typeof raw !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(raw);
    if (!match) return null;
    const [year, month, day, hour, minute] = match.slice(1).map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    return zonedTimeToUtc(year, month, day, hour, minute, timeZone);
}

/** Names come in capitals ("ANA LIMA"); shown as "Ana Lima", keeping "de", "da", "dos"… small. */
export function clinicaTotalName(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const small = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
    return raw.replace(/\s+/g, ' ').trim().toLowerCase().split(' ')
        .map((word, index) => (index > 0 && small.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
        .join(' ')
        .slice(0, 80);
}

/** Length of the slot that starts at `start` (local "HH:MM") on that weekday (0 = Sunday), from the professional's hours. */
export function clinicaTotalSlotMinutes(hours: readonly ClinicaTotalHourRow[], professional: number, weekday: number, start: string): number {
    const day = weekday + 1;
    const rows = hours.filter((row) => row.codigo_profissional === professional && row.dia_semana === day && Number(row.intervalo) > 0);
    const inside = rows.find((row) => row.hora_inicial.slice(0, 5) <= start && start < row.hora_final.slice(0, 5)) ?? rows[0];
    const minutes = inside ? Math.trunc(Number(inside.intervalo)) : CLINICA_TOTAL_DEFAULT_MINUTES;
    return minutes >= 5 && minutes <= 480 ? minutes : CLINICA_TOTAL_DEFAULT_MINUTES;
}

interface MapContext {
    timeZone: string;
    hours: readonly ClinicaTotalHourRow[];
    /** CRM professionals linked to a Clínica Total code. */
    professionals: ReadonlyArray<{ id: string; name: string; clinicaTotalId: number | null }>;
}

function professionalOf(code: number, rawName: unknown, context: MapContext) {
    const linked = context.professionals.find((item) => item.clinicaTotalId === code);
    if (linked) return { professionalId: linked.id, professionalName: linked.name };
    return { professionalId: `${CLINICA_TOTAL_PROFESSIONAL_PREFIX}${code}`, professionalName: clinicaTotalName(rawName) || `Profissional ${code}` };
}

function timesOf(row: ClinicaTotalAgendaRow, context: MapContext): { start: number; end: number } | null {
    const start = clinicaTotalInstant(row.data_hora_inicio, context.timeZone);
    if (start === null) return null;
    const local = row.data_hora_inicio.slice(11, 16);
    const weekday = new Date(`${row.data_hora_inicio.slice(0, 10)}T12:00:00Z`).getUTCDay();
    return { start, end: start + clinicaTotalSlotMinutes(context.hours, row.codigo_profissional, weekday, local) * 60_000 };
}

const yes = (value: unknown) => typeof value === 'string' && value.trim().toUpperCase() === 'S';
const no = (value: unknown) => typeof value === 'string' && value.trim().toUpperCase() === 'N';

/** Booked appointments in the shape of the CRM agenda, marked read-only (source: clinica_total). */
export function clinicaTotalAppointments(rows: readonly ClinicaTotalAgendaRow[], context: MapContext): AgendaAppointment[] {
    const result: AgendaAppointment[] = [];
    for (const row of rows) {
        if (!Number.isInteger(row?.codigo_agenda) || !Number.isInteger(row?.codigo_profissional)) continue;
        const times = timesOf(row, context);
        if (!times) continue;
        const cancelled = yes(row.cancelado_pelo_cliente);
        result.push({
            id: `ct-${row.codigo_agenda}`,
            start: new Date(times.start).toISOString(),
            end: new Date(times.end).toISOString(),
            serviceName: clinicaTotalName(row.nome_servico) || clinicaTotalName(row.especialidade) || 'Consulta',
            ...professionalOf(row.codigo_profissional, row.nome_profissional, context),
            status: cancelled ? 'cancelled' : 'confirmed',
            isSimulated: false,
            bookedBy: 'user',
            reminder: null,
            contactConfirmed: yes(row.confirmado_pelo_cliente),
            attendance: yes(row.atendido) ? 'attended' : no(row.atendido) ? 'no_show' : null,
            modality: null,
            unit: clinicaTotalName(row.nome_filial) || null,
            seriesId: null,
            source: 'clinica_total',
            leadId: null,
            leadName: clinicaTotalName(row.nome_cliente) || null,
        });
    }
    return result.sort((a, b) => a.start.localeCompare(b.start));
}

/** Free slots (agendados=N), one window each, from `now` on. */
export function clinicaTotalFreeWindows(rows: readonly ClinicaTotalAgendaRow[], context: MapContext, now: number): FreeWindow[] {
    const result: FreeWindow[] = [];
    for (const row of rows) {
        if (!Number.isInteger(row?.codigo_agenda) || !Number.isInteger(row?.codigo_profissional)) continue;
        const times = timesOf(row, context);
        if (!times || times.start < now) continue;
        const who = professionalOf(row.codigo_profissional, row.nome_profissional, context);
        result.push({ professionalId: who.professionalId, professionalName: who.professionalName, start: new Date(times.start).toISOString(), end: new Date(times.end).toISOString(), unit: clinicaTotalName(row.nome_filial) || null });
    }
    return result.sort((a, b) => a.start.localeCompare(b.start));
}

/** Professionals from `pessoa?pessoa_profissional=S`, by name. */
export function clinicaTotalProfessionals(rows: unknown): ClinicaTotalProfessional[] {
    if (!Array.isArray(rows)) return [];
    const seen = new Set<number>();
    const list: ClinicaTotalProfessional[] = [];
    for (const row of rows as Array<Record<string, unknown>>) {
        const code = Number(row?.codigo_pessoa);
        const name = clinicaTotalName(row?.nome);
        if (!Number.isInteger(code) || code <= 0 || !name || seen.has(code)) continue;
        seen.add(code);
        list.push({ code, name, specialty: clinicaTotalName(row?.especialidade) });
    }
    return list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Local dates (YYYY-MM-DD) that cover [from, to), for the `de`/`ate` filters. */
export function clinicaTotalDateRange(from: string, to: string, timeZone: string): { de: string; ate: string } | null {
    const start = Date.parse(from);
    const end = Date.parse(to) - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return { de: format.format(start), ate: format.format(end) };
}

/**
 * The Clínica Total does not say why a slot is free. A free slot whose
 * professional has a patient at the same weekday and time in the weeks
 * around it is a one-off hole (someone cancelled only this date); with no
 * patient there in those weeks, the time is free every week.
 * `booked` must cover the weeks around the free slots.
 */
export function clinicaTotalSlotKinds(free: readonly FreeWindow[], booked: readonly AgendaAppointment[], timeZone: string): FreeWindow[] {
    const key = (professionalId: string, iso: string) => {
        const { weekday, startTime } = weeklyOf(iso, timeZone);
        return `${professionalId}|${weekday}|${startTime}`;
    };
    const taken = new Map<string, Set<string>>();
    for (const item of booked) {
        if (item.status !== 'confirmed' || !item.professionalId) continue;
        const slot = key(item.professionalId, item.start);
        if (!taken.has(slot)) taken.set(slot, new Set());
        taken.get(slot)!.add(item.start.slice(0, 10));
    }
    return free.map((window) => {
        const dates = taken.get(key(window.professionalId, window.start));
        // Only another date counts: the free date itself has no one booked at that time.
        const kind: SlotKind = dates && [...dates].some((date) => date !== window.start.slice(0, 10)) ? 'single_date' : 'every_week';
        return { ...window, kind };
    });
}

export interface ClinicaTotalServiceRow {
    codigo_servico: number;
    nome?: string | null;
    procedimentos?: Array<{ tempo?: number | null }> | null;
}

/** Weekly hours of one professional (Sunday first) from `profissional_horario`; null when it has none there. */
export function clinicaTotalWeeklyHours(rows: readonly ClinicaTotalHourRow[], code: number): TimeInterval[][] | null {
    const mine = rows.filter((row) => row?.codigo_profissional === code && Number.isInteger(row.dia_semana) && row.dia_semana >= 1 && row.dia_semana <= 7);
    if (!mine.length) return null;
    const time = (value: unknown) => (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d/.test(value) ? value.slice(0, 5) : null);
    const week: TimeInterval[][] = Array.from({ length: 7 }, () => []);
    for (const row of mine) {
        const start = time(row.hora_inicial);
        const end = time(row.hora_final);
        if (start && end && end > start) week[row.dia_semana - 1].push({ start, end });
    }
    return week.map((day) => day.sort((a, b) => a.start.localeCompare(b.start)));
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'com']);

/**
 * Length in minutes of a CRM service from the services of the Clínica Total
 * (`servico`, time of its procedure): those whose name holds every word of
 * the CRM name; the most common length among them. Null when none matches.
 */
export function clinicaTotalServiceMinutes(rows: readonly ClinicaTotalServiceRow[], serviceName: string): number | null {
    const words = plain(serviceName).split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !STOP.has(word));
    if (!words.length) return null;
    const counts = new Map<number, number>();
    for (const row of rows) {
        const name = plain(typeof row?.nome === 'string' ? row.nome : '');
        if (!name || !words.every((word) => name.includes(word))) continue;
        const minutes = Math.trunc(Number(row.procedimentos?.[0]?.tempo));
        if (!(minutes >= SCHEDULING_LIMITS.minDuration && minutes <= SCHEDULING_LIMITS.maxDuration)) continue;
        counts.set(minutes, (counts.get(minutes) ?? 0) + 1);
    }
    let best: number | null = null;
    for (const [minutes, count] of counts) if (best === null || count > counts.get(best)! || (count === counts.get(best) && minutes > best)) best = minutes;
    return best;
}

/**
 * While the Clínica Total is the official agenda, it says when each linked
 * professional attends and how long each service lasts: the settings with
 * those copied in, and what changed.
 */
export function withClinicaTotalSchedule(settings: SchedulingSettings, hours: readonly ClinicaTotalHourRow[], services: readonly ClinicaTotalServiceRow[]):
    { settings: SchedulingSettings; professionals: number; services: number } {
    let professionals = 0;
    let changedServices = 0;
    const next = sanitizeSchedulingSettings({
        ...settings,
        professionals: settings.professionals.map((item) => {
            const week = item.clinicaTotalId ? clinicaTotalWeeklyHours(hours, item.clinicaTotalId) : null;
            if (!week || JSON.stringify(week) === JSON.stringify(item.hours)) return item;
            professionals++;
            return { ...item, hours: week };
        }),
        services: settings.services.map((item) => {
            const minutes = clinicaTotalServiceMinutes(services, item.name);
            if (minutes === null || minutes === item.durationMinutes) return item;
            changedServices++;
            return { ...item, durationMinutes: minutes };
        }),
    });
    return { settings: next, professionals, services: changedServices };
}
