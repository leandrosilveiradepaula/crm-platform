/**
 * Alert rules: the administrator picks a trigger from a closed list, a number, who is told and how urgent it is.
 * The text of the alert is fixed here per trigger: a rule never carries free text, a message, a value or a diagnosis.
 * Pure (no I/O) so every decision is testable; the service loads the rows.
 */
import { ATTENDANCE_RULES, byPatient, movedIds, sessionOutcome, type AttendanceRow } from './attendance-insights';
import type { AlertSeverity } from './alerts';

const DAY = 86_400_000;
const HOUR = 3_600_000;

export type AlertRuleTrigger = 'missed_streak' | 'absent_days' | 'receipt_waiting';

export interface AlertRuleTriggerConfig {
    label: string;
    /** What the number means, for the settings screen. */
    unit: 'faltas' | 'dias' | 'horas';
    min: number;
    max: number;
    default: number;
    title: string;
    body: string;
    /** "Abrir" of the alert; `{lead}` is the patient's id. */
    href: string;
}

export const ALERT_RULE_TRIGGERS = {
    missed_streak: {
        label: 'Paciente faltou várias vezes seguidas', unit: 'faltas', min: 2, max: 10, default: 2,
        title: 'Paciente faltou várias vezes seguidas',
        body: 'Fale com o paciente e veja se é preciso remarcar ou conversar com o profissional.', href: '/leads?lead={lead}',
    },
    absent_days: {
        label: 'Paciente sem vir há algum tempo', unit: 'dias', min: 7, max: 365, default: 30,
        title: 'Paciente sem vir há algum tempo',
        body: 'O paciente não tem consulta marcada. Entre em contato para saber se quer voltar.', href: '/leads?lead={lead}',
    },
    receipt_waiting: {
        label: 'Comprovante esperando conferência', unit: 'horas', min: 1, max: 168, default: 24,
        title: 'Comprovante esperando conferência',
        body: 'Um comprovante Pix está parado. Confira no extrato e confirme o pagamento.', href: '/financeiro/comprovantes',
    },
} as const satisfies Record<AlertRuleTrigger, AlertRuleTriggerConfig>;

export const ALERT_RULE_TRIGGER_KEYS = Object.keys(ALERT_RULE_TRIGGERS) as AlertRuleTrigger[];

/** Stored role names a rule may notify (Recepção is "vendedor"). */
export const ALERT_RULE_AUDIENCE = ['vendedor', 'manager', 'finance', 'admin'] as const;
export const ALERT_RULE_LIMIT = 20;
export const ALERT_RULE_ESCALATION = { min: 5, max: 1440, default: 240 } as const;
/** Most alerts one rule opens per check, so a wrong number never floods the bell. */
export const ALERT_RULE_RAISE_CAP = 50;

export interface AlertRule {
    id: string;
    kind: AlertRuleTrigger;
    threshold: number;
    audience: string[];
    severity: AlertSeverity;
    escalateMinutes: number;
    enabled: boolean;
}

export interface AlertRuleInput {
    id: string | null;
    kind: AlertRuleTrigger;
    threshold: number;
    audience: string[];
    severity: AlertSeverity;
    escalateMinutes: number;
    enabled: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isRuleUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** Validates what the screen sends. Never trusts the browser: everything is checked against the closed lists. */
export function sanitizeAlertRuleInput(raw: unknown): { success: true; value: AlertRuleInput } | { success: false; error: string } {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const kind = input.kind;
    if (typeof kind !== 'string' || !ALERT_RULE_TRIGGER_KEYS.includes(kind as AlertRuleTrigger)) return { success: false, error: 'Escolha o que a regra observa.' };
    const config = ALERT_RULE_TRIGGERS[kind as AlertRuleTrigger];
    const threshold = typeof input.threshold === 'number' ? input.threshold : Number(input.threshold);
    if (!Number.isInteger(threshold) || threshold < config.min || threshold > config.max) {
        return { success: false, error: `Informe um número de ${config.min} a ${config.max} (${config.unit}).` };
    }
    const audience = Array.isArray(input.audience) ? [...new Set(input.audience.filter((role): role is string => typeof role === 'string'))] : [];
    if (audience.length === 0 || audience.some((role) => !(ALERT_RULE_AUDIENCE as readonly string[]).includes(role))) {
        return { success: false, error: 'Escolha quem recebe o alerta.' };
    }
    const severity = input.severity === 'info' || input.severity === 'urgent' ? input.severity : 'warning';
    const minutes = typeof input.escalateMinutes === 'number' ? input.escalateMinutes : Number(input.escalateMinutes ?? ALERT_RULE_ESCALATION.default);
    if (!Number.isInteger(minutes) || minutes < ALERT_RULE_ESCALATION.min || minutes > ALERT_RULE_ESCALATION.max) {
        return { success: false, error: `O prazo para avisar o gerente vai de ${ALERT_RULE_ESCALATION.min} a ${ALERT_RULE_ESCALATION.max} minutos.` };
    }
    const id = input.id === null || input.id === undefined || input.id === '' ? null : input.id;
    if (id !== null && !isRuleUuid(id)) return { success: false, error: 'Regra inválida.' };
    return {
        success: true,
        value: { id, kind: kind as AlertRuleTrigger, threshold, audience, severity, escalateMinutes: minutes, enabled: input.enabled !== false },
    };
}

/** Maps a stored row, dropping anything outside the closed lists (a row edited by hand never reaches the engine). */
export function ruleFromRow(row: Record<string, unknown>): AlertRule | null {
    if (!isRuleUuid(row.id) || typeof row.kind !== 'string' || !ALERT_RULE_TRIGGER_KEYS.includes(row.kind as AlertRuleTrigger)) return null;
    const config = ALERT_RULE_TRIGGERS[row.kind as AlertRuleTrigger];
    const threshold = Number(row.threshold);
    if (!Number.isInteger(threshold) || threshold < config.min || threshold > config.max) return null;
    const audience = Array.isArray(row.audience) ? row.audience.filter((role): role is string => (ALERT_RULE_AUDIENCE as readonly string[]).includes(role as string)) : [];
    if (audience.length === 0) return null;
    return {
        id: row.id, kind: row.kind as AlertRuleTrigger, threshold, audience,
        severity: row.severity === 'info' || row.severity === 'urgent' ? row.severity : 'warning',
        escalateMinutes: Number.isInteger(Number(row.escalate_minutes)) ? Number(row.escalate_minutes) : ALERT_RULE_ESCALATION.default,
        enabled: row.enabled !== false,
    };
}

// ── The situation of one alert: "<rule>:<patient or receipt>[:<anchor>]" ───────────────────────────────

/**
 * One situation, one alert. For missed sessions the anchor is the first miss of the streak, so a longer streak is the same
 * situation; for an absent patient it is their last session, so coming back and leaving again is a new one.
 */
export const ruleRef = (ruleId: string, ...parts: string[]) => [ruleId, ...parts].join(':');

export function parseRuleRef(ref: string): { ruleId: string; subject: string; anchor: string | null } | null {
    const [ruleId, subject, anchor] = ref.split(':');
    if (!isRuleUuid(ruleId) || !isRuleUuid(subject) || (anchor !== undefined && !isRuleUuid(anchor))) return null;
    return { ruleId, subject, anchor: anchor ?? null };
}

/** A patient found by a trigger, with the appointment that anchors the situation. */
export interface PatientFinding {
    leadId: string;
    anchorId: string;
}

export function ruleHref(trigger: AlertRuleTrigger, leadId: string | null): string {
    const href: string = ALERT_RULE_TRIGGERS[trigger].href;
    return href.replace('{lead}', leadId ?? '');
}

/** How far back the appointments are read for a trigger. */
export function ruleLookbackDays(kind: AlertRuleTrigger, threshold: number): number {
    if (kind === 'missed_streak') return ATTENDANCE_RULES.goneLookbackDays;
    // The alert lasts 90 days after the patient crossed the number: older than that is history, not news.
    return kind === 'absent_days' ? threshold + 90 : 0;
}

/**
 * Patients whose last sessions were all missed, `threshold` or more. A held session ends the streak; a cancellation by
 * the patient neither counts nor ends it; a time the clinic called off, a reschedule or a future time is not a session.
 */
export function missedStreaks(rows: readonly AttendanceRow[], threshold: number, now: number): PatientFinding[] {
    const moved = movedIds(rows);
    const found: PatientFinding[] = [];
    for (const [leadId, list] of byPatient(rows)) {
        const sorted = [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
        let first: string | null = null;
        let count = 0;
        for (let index = sorted.length - 1; index >= 0; index--) {
            const outcome = sessionOutcome(sorted[index], moved, now);
            if (outcome === 'held') break;
            if (outcome === 'no_show') { count++; first = sorted[index].id; }
        }
        if (count >= threshold && first) found.push({ leadId, anchorId: first });
    }
    return found;
}

/**
 * Patients in ongoing care whose last held session was `days` or more ago, with nothing booked, for at most 90 days
 * past the number. Patients who left the journey are filtered by the caller.
 */
export function absentPatients(rows: readonly AttendanceRow[], days: number, now: number): PatientFinding[] {
    const moved = movedIds(rows);
    const found: PatientFinding[] = [];
    for (const [leadId, list] of byPatient(rows)) {
        const outcomes = list.map((row) => ({ row, outcome: sessionOutcome(row, moved, now) }));
        if (outcomes.some(({ row, outcome }) => outcome === 'future' && row.status === 'confirmed')) continue;
        const held = outcomes.filter(({ outcome }) => outcome === 'held').sort((a, b) => b.row.starts_at.localeCompare(a.row.starts_at) || b.row.id.localeCompare(a.row.id))[0];
        if (!held) continue;
        const away = Math.floor((now - Date.parse(held.row.starts_at)) / DAY);
        if (away >= days && away <= days + 90) found.push({ leadId, anchorId: held.row.id });
    }
    return found;
}

export interface ReceiptRow { id: string; received_at: string; charge_status: string | null; patient_id: string | null }

/** Receipts of a charge still open that have waited `hours` or more. */
export function receiptsWaiting(rows: readonly ReceiptRow[], hours: number, now: number): ReceiptRow[] {
    return rows.filter((row) => row.charge_status === 'open' && now - Date.parse(row.received_at) >= hours * HOUR);
}

// ── What the settings screen shows ─────────────────────────────────────────────────────────────

export const ALERT_RULE_AUDIENCE_LABELS: Record<(typeof ALERT_RULE_AUDIENCE)[number], string> = {
    vendedor: 'Recepção', manager: 'Gerente', finance: 'Financeiro', admin: 'Administrador',
};

export const ALERT_RULE_SEVERITY_LABELS: Record<AlertSeverity, string> = {
    info: 'Informativo', warning: 'Importante', urgent: 'Urgente (avisa mesmo no horário de silêncio)',
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "Quando o paciente faltar 2 vezes seguidas": the rule in the clinic's own words. */
export function alertRuleSentence(kind: AlertRuleTrigger, threshold: number): string {
    if (kind === 'missed_streak') return `Quando o paciente faltar ${plural(threshold, 'vez', 'vezes')} seguidas`;
    if (kind === 'absent_days') return `Quando o paciente ficar ${plural(threshold, 'dia', 'dias')} sem vir e sem consulta marcada`;
    return `Quando um comprovante Pix esperar ${plural(threshold, 'hora', 'horas')} sem conferência`;
}

/** "Recepção e Gerente": who is told. */
export function alertRuleAudienceText(audience: readonly string[]): string {
    const names = ALERT_RULE_AUDIENCE.filter((role) => audience.includes(role)).map((role) => ALERT_RULE_AUDIENCE_LABELS[role]);
    return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

export function emptyAlertRuleInput(kind: AlertRuleTrigger = 'missed_streak'): AlertRuleInput {
    return { id: null, kind, threshold: ALERT_RULE_TRIGGERS[kind].default, audience: ['vendedor'], severity: 'warning', escalateMinutes: ALERT_RULE_ESCALATION.default, enabled: true };
}

export function alertRuleToInput(rule: AlertRule): AlertRuleInput {
    return { id: rule.id, kind: rule.kind, threshold: rule.threshold, audience: [...rule.audience], severity: rule.severity, escalateMinutes: rule.escalateMinutes, enabled: rule.enabled };
}

/** Minutes as the person reads them: "4 horas", "30 minutos". */
export function minutesText(minutes: number): string {
    if (minutes % 60 === 0) return plural(minutes / 60, 'hora', 'horas');
    return plural(minutes, 'minuto', 'minutos');
}
