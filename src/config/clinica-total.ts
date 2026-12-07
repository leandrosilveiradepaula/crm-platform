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
import { weeklyOf, zonedTimeToUtc, type SlotKind } from './scheduling';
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

export interface ClinicaTotalProfessional { code: number; name: string; specialty: string }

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
        result.push({ professionalId: who.professionalId, professionalName: who.professionalName, start: new Date(times.start).toISOString(), end: new Date(times.end).toISOString() });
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
