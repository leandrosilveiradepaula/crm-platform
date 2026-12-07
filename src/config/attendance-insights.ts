/**
 * Why patients cancel, miss and stop coming: the outcome of each session,
 * the patient's frequency, the alerts of the "Hoje" screen ("Paciente em
 * risco" and "Sumiu") and the administrator's indicators. Pure: the server
 * loads the appointments of one organization.
 *
 * A session is one appointment of the patient whose time already came:
 * it was attended (or not marked, which counts as held), missed, or
 * cancelled. A reschedule moves the session and is not a cancellation; the
 * dates cancelled when a fixed weekly time ends are not sessions at all. A
 * time called off by the clinic or the professional never counts against
 * the patient.
 */
import { CANCEL_REASON_FIXED_END, CANCEL_REASON_GROUPS, CANCEL_REASON_UNKNOWN, cancelReasonGroup, cleanCancelReason, cleanNoShowReason, type CancelReasonGroup } from './agenda-insights';
import { zonedParts } from './scheduling';

const DAY = 86_400_000;

export const ATTENDANCE_RULES = Object.freeze({
    /** "Paciente em risco": cancelled or missed at least half of the sessions of the last 60 days... */
    riskDays: 60,
    riskShare: 0.5,
    /** ...counting at least this many sessions, so one miss out of two is not an alert. */
    riskMinSessions: 3,
    /** "Sumiu": in ongoing care, no session for 21 days and nothing booked. */
    goneDays: 21,
    /** Last session older than this is history, not an alert. */
    goneLookbackDays: 180,
    /** Frequency on the patient record. */
    recordDays: 365,
    /** Rows shown on "Hoje". */
    todayRows: 8,
});

export interface AttendanceRow {
    id: string;
    lead_id: string | null;
    professional_id: string | null;
    professional_name: string;
    starts_at: string;
    status: string;
    attendance: string | null;
    cancel_reason: string | null;
    cancelled_by_type?: string | null;
    rescheduled_from: string | null;
    no_show_reason?: string | null;
    unit?: string | null;
    /** Only in the administrator's indicators. */
    cancel_note?: string | null;
    cancelled_at?: string | null;
}

export type SessionOutcome =
    | 'future' | 'moved' | 'not_session'
    | 'held' | 'no_show'
    | 'cancel_patient' | 'cancel_dissatisfaction' | 'cancel_unknown' | 'cancel_clinic';

/** Appointments that were replaced by a reschedule. */
export function movedIds(rows: readonly AttendanceRow[]): Set<string> {
    return new Set(rows.map((row) => row.rescheduled_from).filter((id): id is string => Boolean(id)));
}

export function sessionOutcome(row: AttendanceRow, moved: ReadonlySet<string>, now: number): SessionOutcome {
    if (row.status === 'cancelled') {
        if (moved.has(row.id)) return 'moved';
        if (row.cancel_reason === CANCEL_REASON_FIXED_END) return 'not_session';
        if (Date.parse(row.starts_at) > now) return 'future';
        const group = cancelReasonGroup(row.cancel_reason);
        if (group === 'clinic') return 'cancel_clinic';
        if (group === 'dissatisfaction') return 'cancel_dissatisfaction';
        if (group === 'patient') return 'cancel_patient';
        return 'cancel_unknown';
    }
    if (Date.parse(row.starts_at) > now) return 'future';
    return row.attendance === 'no_show' ? 'no_show' : 'held';
}

const isSession = (outcome: SessionOutcome) => outcome !== 'future' && outcome !== 'moved' && outcome !== 'not_session';

export interface Frequency {
    /** Sessions on the patient's side: held + missed + cancelled by the patient. */
    sessions: number;
    held: number;
    cancelled: number;
    noShow: number;
    /** Called off by the clinic or the professional (not in `sessions`). */
    clinicCancelled: number;
    /** Cancelled or missed, of `sessions`; null without sessions. */
    missRate: number | null;
    /** Most frequent reason of the patient's cancellations and misses. */
    topReason: string | null;
}

const share = (part: number, total: number) => (total > 0 ? part / total : null);

function topOf(counts: Map<string, number>): string | null {
    let best: string | null = null, max = 0;
    for (const [reason, count] of counts) if (count > max || (count === max && best !== null && reason.localeCompare(best) < 0)) { best = reason; max = count; }
    return best;
}

/** Frequency of the rows given (one patient, or any group), with `from` as the first start counted. */
export function frequencyOf(rows: readonly AttendanceRow[], now: number, from = -Infinity, moved = movedIds(rows)): Frequency {
    const result = { sessions: 0, held: 0, cancelled: 0, noShow: 0, clinicCancelled: 0 };
    const reasons = new Map<string, number>();
    for (const row of rows) {
        if (Date.parse(row.starts_at) < from) continue;
        const outcome = sessionOutcome(row, moved, now);
        if (!isSession(outcome)) continue;
        if (outcome === 'cancel_clinic') { result.clinicCancelled++; continue; }
        result.sessions++;
        if (outcome === 'held') result.held++;
        else if (outcome === 'no_show') {
            result.noShow++;
            const reason = cleanNoShowReason(row.no_show_reason);
            if (reason) reasons.set(reason, (reasons.get(reason) || 0) + 1);
        } else {
            result.cancelled++;
            const reason = cleanCancelReason(row.cancel_reason);
            if (reason && reason !== 'Outro' && reason !== 'Paciente não disse') reasons.set(reason, (reasons.get(reason) || 0) + 1);
        }
    }
    return { ...result, missRate: share(result.cancelled + result.noShow, result.sessions), topReason: topOf(reasons) };
}

/** Rows per patient, leaving out rows with no patient. */
export function byPatient(rows: readonly AttendanceRow[]): Map<string, AttendanceRow[]> {
    const map = new Map<string, AttendanceRow[]>();
    for (const row of rows) {
        if (!row.lead_id) continue;
        const list = map.get(row.lead_id);
        if (list) list.push(row); else map.set(row.lead_id, [row]);
    }
    return map;
}

export function isAtRisk(frequency: Frequency): boolean {
    return frequency.sessions >= ATTENDANCE_RULES.riskMinSessions && (frequency.missRate ?? 0) >= ATTENDANCE_RULES.riskShare;
}

/** One line for the patient record: "Veio a 9 de 12 sessões · cancelou 2 · faltou 1". */
export function frequencyLine(frequency: Frequency): string {
    if (frequency.sessions === 0 && frequency.clinicCancelled === 0) return 'Ainda sem sessões registradas no CRM.';
    const parts = [`Veio a ${frequency.held} de ${frequency.sessions} ${frequency.sessions === 1 ? 'sessão' : 'sessões'}`];
    if (frequency.cancelled) parts.push(`cancelou ${frequency.cancelled}`);
    if (frequency.noShow) parts.push(`faltou ${frequency.noShow}`);
    if (frequency.clinicCancelled) parts.push(`a clínica desmarcou ${frequency.clinicCancelled}`);
    return parts.join(' · ');
}

export interface PatientAlert {
    leadId: string;
    leadName: string;
    kind: 'risk' | 'gone';
    /** "Cancelou ou faltou 4 de 6 sessões em 2 meses" / "Não vem há 4 semanas". */
    detail: string;
    professionalName: string | null;
    topReason: string | null;
    /** For sorting: share missed, or days away. */
    weight: number;
}

const weeks = (days: number) => Math.floor(days / 7);

/**
 * "Paciente em risco" (cancelled or missed half of the sessions of the last
 * 60 days) and "Sumiu" (in ongoing care, nothing for 21 days and nothing
 * booked). Someone who left the journey (lost or closed) is not an alert;
 * "Sumiu" only for the funnel's ongoing-care stage. A person in both lists
 * shows once, as "Sumiu".
 */
export function patientAlerts(
    rows: readonly AttendanceRow[], now: number,
    lead: (leadId: string) => { name: string; kind: 'open' | 'won' | 'lost' | 'closed' | null } | null,
): { risk: PatientAlert[]; gone: PatientAlert[] } {
    const moved = movedIds(rows);
    const risk: PatientAlert[] = [];
    const gone: PatientAlert[] = [];
    for (const [leadId, list] of byPatient(rows)) {
        const info = lead(leadId);
        if (!info || info.kind === 'lost' || info.kind === 'closed') continue;
        const sorted = [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
        const outcomes = sorted.map((row) => ({ row, outcome: sessionOutcome(row, moved, now) }));
        const upcoming = outcomes.some(({ row, outcome }) => outcome === 'future' && row.status === 'confirmed');
        const lastHeld = [...outcomes].reverse().find(({ outcome }) => outcome === 'held')?.row ?? null;
        const lastProfessional = [...outcomes].reverse().find(({ outcome }) => isSession(outcome))?.row.professional_name ?? null;
        if (info.kind === 'won' && !upcoming && lastHeld) {
            const away = Math.floor((now - Date.parse(lastHeld.starts_at)) / DAY);
            if (away >= ATTENDANCE_RULES.goneDays && away <= ATTENDANCE_RULES.goneLookbackDays) {
                gone.push({
                    leadId, leadName: info.name, kind: 'gone', detail: `Não vem há ${weeks(away)} semanas e não tem horário marcado`,
                    professionalName: lastHeld.professional_name, topReason: null, weight: away,
                });
                continue;
            }
        }
        const frequency = frequencyOf(sorted, now, now - ATTENDANCE_RULES.riskDays * DAY, moved);
        if (isAtRisk(frequency)) {
            risk.push({
                leadId, leadName: info.name, kind: 'risk',
                detail: `Cancelou ou faltou ${frequency.cancelled + frequency.noShow} de ${frequency.sessions} sessões em 2 meses`,
                professionalName: lastProfessional, topReason: frequency.topReason, weight: frequency.missRate ?? 0,
            });
        }
    }
    risk.sort((a, b) => b.weight - a.weight || a.leadName.localeCompare(b.leadName, 'pt-BR'));
    gone.sort((a, b) => a.weight - b.weight || a.leadName.localeCompare(b.leadName, 'pt-BR'));
    return { risk, gone };
}

// ── Administrator's indicators ──────────────────────────────────────────────

export const ATTENDANCE_REPORT_PERIODS = [
    { key: '30', label: 'Últimos 30 dias', days: 30 },
    { key: '90', label: 'Últimos 3 meses', days: 90 },
    { key: '180', label: 'Últimos 6 meses', days: 180 },
    { key: '365', label: 'Últimos 12 meses', days: 365 },
] as const;
export type AttendanceReportPeriod = typeof ATTENDANCE_REPORT_PERIODS[number]['key'];
export const isAttendanceReportPeriod = (value: unknown): value is AttendanceReportPeriod =>
    ATTENDANCE_REPORT_PERIODS.some((period) => period.key === value);
export const attendancePeriodDays = (period: AttendanceReportPeriod) => ATTENDANCE_REPORT_PERIODS.find((item) => item.key === period)!.days;
/** Rows loaded for the report: the period plus the history retention needs. */
export const ATTENDANCE_HISTORY_DAYS = 365 + 120;

export interface OutcomeCounts {
    /** Every session, including the ones the clinic called off. */
    total: number;
    held: number;
    patientCancelled: number;
    clinicCancelled: number;
    noShow: number;
    patientCancelRate: number | null;
    noShowRate: number | null;
    clinicCancelRate: number | null;
}

function emptyCounts(): OutcomeCounts {
    return { total: 0, held: 0, patientCancelled: 0, clinicCancelled: 0, noShow: 0, patientCancelRate: null, noShowRate: null, clinicCancelRate: null };
}
function addOutcome(counts: OutcomeCounts, outcome: SessionOutcome) {
    if (!isSession(outcome)) return;
    counts.total++;
    if (outcome === 'held') counts.held++;
    else if (outcome === 'no_show') counts.noShow++;
    else if (outcome === 'cancel_clinic') counts.clinicCancelled++;
    else counts.patientCancelled++;
}
const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : null);
function finish(counts: OutcomeCounts): OutcomeCounts {
    return { ...counts, patientCancelRate: pct(counts.patientCancelled, counts.total), noShowRate: pct(counts.noShow, counts.total), clinicCancelRate: pct(counts.clinicCancelled, counts.total) };
}

export interface ReasonGroupCount { key: CancelReasonGroup | 'unknown'; label: string; count: number; reasons: { reason: string; count: number }[] }
export interface ProfessionalAttendanceRow extends OutcomeCounts {
    key: string;
    name: string;
    patients: number;
    /** Cancellations for dissatisfaction or giving up, in the period. */
    dissatisfaction: number;
    /** Of the patients who started with this professional at least 1 (3) months ago, who still came after it. */
    stayed1: { started: number; stayed: number; rate: number | null };
    stayed3: { started: number; stayed: number; rate: number | null };
}
export interface SlotAttendanceRow extends OutcomeCounts { key: string; label: string }
export interface PatientAttendanceRow { leadId: string; leadName: string; frequency: Frequency; professionals: string[] }
export interface PatientComment { at: string; reason: string; note: string; professionalName: string }

export interface AttendanceReport {
    period: AttendanceReportPeriod;
    totals: OutcomeCounts;
    cancelGroups: ReasonGroupCount[];
    noShowReasons: { reason: string; count: number }[];
    professionals: ProfessionalAttendanceRow[];
    weekdays: SlotAttendanceRow[];
    dayParts: SlotAttendanceRow[];
    units: SlotAttendanceRow[];
    patients: PatientAttendanceRow[];
    endReasons: { reason: string; count: number }[];
    comments: PatientComment[];
    /** The official agenda is outside the CRM: only what goes through the CRM is counted. Set by the server action. */
    partialSource?: boolean;
}

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DAY_PARTS = [{ key: 'manha', label: 'Manhã (até 12h)', to: 12 }, { key: 'tarde', label: 'Tarde (12h às 18h)', to: 18 }, { key: 'noite', label: 'Noite (depois das 18h)', to: 24 }];

function sortedCounts(map: Map<string, number>): { reason: string; count: number }[] {
    return Array.from(map, ([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, 'pt-BR'));
}

/** Retention of one professional: patients whose first held session was at least `days` ago and who came again after `days`. */
function stayed(firsts: Map<string, number>, sessions: Map<string, number[]>, days: number, now: number) {
    let started = 0, kept = 0;
    for (const [leadId, first] of firsts) {
        if (now - first < days * DAY) continue;
        started++;
        if ((sessions.get(leadId) || []).some((at) => at - first >= (days - 3) * DAY)) kept++;
    }
    return { started, stayed: kept, rate: pct(kept, started) };
}

export function computeAttendanceReport(input: {
    period: AttendanceReportPeriod;
    rows: readonly AttendanceRow[];
    now: number;
    timeZone: string;
    leadNames: (leadId: string) => string | null;
    professionalNames?: ReadonlyMap<string, string>;
    /** Reasons of people moved to the closed stage ("Encerrado / alta") in the period. */
    endReasons?: readonly (string | null)[];
}): AttendanceReport {
    const { rows, now, timeZone } = input;
    const from = now - attendancePeriodDays(input.period) * DAY;
    const moved = movedIds(rows);
    const totals = emptyCounts();
    const groups = new Map<string, Map<string, number>>();
    const noShows = new Map<string, number>();
    const professionals = new Map<string, { counts: OutcomeCounts; name: string; patients: Set<string>; dissatisfaction: number; firsts: Map<string, number>; sessions: Map<string, number[]> }>();
    const weekdays = new Map<number, OutcomeCounts>();
    const dayParts = new Map<string, OutcomeCounts>();
    const units = new Map<string, OutcomeCounts>();
    const comments: PatientComment[] = [];
    const professionalKey = (row: AttendanceRow) => row.professional_id || `nome:${row.professional_name}`;
    const professional = (row: AttendanceRow) => {
        const key = professionalKey(row);
        let item = professionals.get(key);
        if (!item) {
            item = { counts: emptyCounts(), name: (row.professional_id && input.professionalNames?.get(row.professional_id)) || row.professional_name, patients: new Set(), dissatisfaction: 0, firsts: new Map(), sessions: new Map() };
            professionals.set(key, item);
        }
        return item;
    };

    for (const row of rows) {
        const outcome = sessionOutcome(row, moved, now);
        if (!isSession(outcome)) continue;
        const at = Date.parse(row.starts_at);
        // Retention looks at the whole history loaded.
        if (outcome === 'held' && row.lead_id) {
            const item = professional(row);
            const first = item.firsts.get(row.lead_id);
            if (first === undefined || at < first) item.firsts.set(row.lead_id, at);
            const list = item.sessions.get(row.lead_id);
            if (list) list.push(at); else item.sessions.set(row.lead_id, [at]);
        }
        if (at < from) continue;
        addOutcome(totals, outcome);
        const item = professional(row);
        addOutcome(item.counts, outcome);
        if (row.lead_id) item.patients.add(row.lead_id);
        if (outcome === 'cancel_dissatisfaction') item.dissatisfaction++;
        const parts = zonedParts(at, timeZone);
        const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
        if (!weekdays.has(weekday)) weekdays.set(weekday, emptyCounts());
        addOutcome(weekdays.get(weekday)!, outcome);
        const part = DAY_PARTS.find((entry) => parts.hour < entry.to)!.key;
        if (!dayParts.has(part)) dayParts.set(part, emptyCounts());
        addOutcome(dayParts.get(part)!, outcome);
        const unit = row.unit?.trim();
        if (unit) {
            if (!units.has(unit)) units.set(unit, emptyCounts());
            addOutcome(units.get(unit)!, outcome);
        }
        if (outcome === 'no_show') {
            const reason = cleanNoShowReason(row.no_show_reason) || 'Sem motivo registrado';
            noShows.set(reason, (noShows.get(reason) || 0) + 1);
        } else if (outcome !== 'held') {
            const reason = cleanCancelReason(row.cancel_reason) || CANCEL_REASON_UNKNOWN;
            const group = cancelReasonGroup(reason) || 'unknown';
            if (!groups.has(group)) groups.set(group, new Map());
            groups.get(group)!.set(reason, (groups.get(group)!.get(reason) || 0) + 1);
            const note = row.cancel_note?.trim();
            if (note) comments.push({ at: row.cancelled_at || row.starts_at, reason, note, professionalName: row.professional_name });
        }
    }

    const cancelGroups: ReasonGroupCount[] = [...CANCEL_REASON_GROUPS.map((group) => ({ key: group.key as ReasonGroupCount['key'], label: group.label })), { key: 'unknown' as const, label: CANCEL_REASON_UNKNOWN }]
        .map((group) => {
            const reasons = sortedCounts(groups.get(group.key) || new Map());
            return { ...group, count: reasons.reduce((sum, item) => sum + item.count, 0), reasons };
        })
        .filter((group) => group.count > 0);

    const patients: PatientAttendanceRow[] = [];
    for (const [leadId, list] of byPatient(rows)) {
        const frequency = frequencyOf(list, now, from, moved);
        if (!isAtRisk(frequency)) continue;
        const names = Array.from(new Set(list.filter((row) => Date.parse(row.starts_at) >= from && Date.parse(row.starts_at) <= now).map((row) => row.professional_name)));
        patients.push({ leadId, leadName: input.leadNames(leadId) || 'Paciente', frequency, professionals: names });
    }
    patients.sort((a, b) => (b.frequency.missRate ?? 0) - (a.frequency.missRate ?? 0) || b.frequency.sessions - a.frequency.sessions || a.leadName.localeCompare(b.leadName, 'pt-BR'));

    const endReasons = new Map<string, number>();
    for (const reason of input.endReasons || []) {
        const name = reason?.trim() || 'Sem motivo registrado';
        endReasons.set(name, (endReasons.get(name) || 0) + 1);
    }

    return {
        period: input.period,
        totals: finish(totals),
        cancelGroups,
        noShowReasons: sortedCounts(noShows),
        professionals: Array.from(professionals, ([key, item]) => ({
            key, name: item.name, ...finish(item.counts), patients: item.patients.size, dissatisfaction: item.dissatisfaction,
            stayed1: stayed(item.firsts, item.sessions, 30, now), stayed3: stayed(item.firsts, item.sessions, 90, now),
        })).filter((item) => item.total > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'pt-BR')),
        weekdays: [1, 2, 3, 4, 5, 6, 0].filter((day) => weekdays.has(day)).map((day) => ({ key: String(day), label: WEEKDAYS[day], ...finish(weekdays.get(day)!) })),
        dayParts: DAY_PARTS.filter((part) => dayParts.has(part.key)).map((part) => ({ key: part.key, label: part.label, ...finish(dayParts.get(part.key)!) })),
        units: Array.from(units, ([unit, counts]) => ({ key: unit, label: unit, ...finish(counts) })).sort((a, b) => b.total - a.total),
        patients: patients.slice(0, 30),
        endReasons: sortedCounts(endReasons),
        comments: comments.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20),
    };
}
