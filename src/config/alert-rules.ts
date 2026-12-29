/**
 * Alert rules: the administrator picks a trigger from a closed list, a number, who is told and how urgent it is.
 * The text of the alert is fixed here per trigger: a rule never carries free text, a message, a value or a diagnosis.
 * Pure (no I/O) so every decision is testable; the service loads the rows.
 */
import { CANCEL_REASON_FIXED_END, cancelReasonGroup } from './agenda-insights';
import { ATTENDANCE_RULES, byPatient, movedIds, sessionOutcome, type AttendanceRow } from './attendance-insights';
import { normalizeInboxStatus, waitingSinceFrom } from './service-inbox';
import type { AlertSeverity } from './alerts';

const DAY = 86_400_000;
const HOUR = 3_600_000;

export type AlertRuleTrigger = 'missed_streak' | 'absent_days' | 'receipt_waiting' | 'conversation_unanswered' | 'cancellations';

export interface AlertRuleTriggerConfig {
    label: string;
    /** What the number means, for the settings screen. */
    unit: 'faltas' | 'dias' | 'horas' | 'minutos' | 'desmarcações';
    min: number;
    max: number;
    default: number;
    /** The period the number counts in (only "cancelled N times in X days"). */
    window?: { min: number; max: number; default: number };
    title: string;
    body: string;
    /** "Abrir" of the alert; `{lead}` is the patient's id and `{conversation}` the conversation's. */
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
    conversation_unanswered: {
        label: 'Conversa sem resposta da equipe', unit: 'minutos', min: 5, max: 1440, default: 30,
        title: 'Conversa sem resposta da equipe',
        body: 'Um paciente escreveu e ninguém da equipe respondeu. Abra a conversa e responda.', href: '/atendimento?conversa={conversation}',
    },
    cancellations: {
        label: 'Paciente desmarcou várias vezes', unit: 'desmarcações', min: 2, max: 10, default: 2, window: { min: 7, max: 90, default: 30 },
        title: 'Paciente desmarcou várias vezes',
        body: 'Fale com o paciente para entender o motivo e ver como ajudar a manter o tratamento.', href: '/leads?lead={lead}',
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
    /** Days the number counts in; null for the triggers that have no period. */
    windowDays: number | null;
    audience: string[];
    severity: AlertSeverity;
    escalateMinutes: number;
    enabled: boolean;
}

export interface AlertRuleInput {
    id: string | null;
    kind: AlertRuleTrigger;
    threshold: number;
    windowDays: number | null;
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
    const windowConfig: { min: number; max: number; default: number } | undefined = (config as AlertRuleTriggerConfig).window;
    let windowDays: number | null = null;
    if (windowConfig) {
        const given = typeof input.windowDays === 'number' ? input.windowDays : Number(input.windowDays);
        if (!Number.isInteger(given) || given < windowConfig.min || given > windowConfig.max) {
            return { success: false, error: `Informe o período de ${windowConfig.min} a ${windowConfig.max} dias.` };
        }
        windowDays = given;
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
        value: { id, kind: kind as AlertRuleTrigger, threshold, windowDays, audience, severity, escalateMinutes: minutes, enabled: input.enabled !== false },
    };
}

/** Maps a stored row, dropping anything outside the closed lists (a row edited by hand never reaches the engine). */
export function ruleFromRow(row: Record<string, unknown>): AlertRule | null {
    if (!isRuleUuid(row.id) || typeof row.kind !== 'string' || !ALERT_RULE_TRIGGER_KEYS.includes(row.kind as AlertRuleTrigger)) return null;
    const config = ALERT_RULE_TRIGGERS[row.kind as AlertRuleTrigger];
    const threshold = Number(row.threshold);
    if (!Number.isInteger(threshold) || threshold < config.min || threshold > config.max) return null;
    const windowConfig: { min: number; max: number; default: number } | undefined = (config as AlertRuleTriggerConfig).window;
    const windowDays = windowConfig ? Number(row.window_days) : null;
    if (windowConfig && (!Number.isInteger(windowDays) || (windowDays as number) < windowConfig.min || (windowDays as number) > windowConfig.max)) return null;
    const audience = Array.isArray(row.audience) ? row.audience.filter((role): role is string => (ALERT_RULE_AUDIENCE as readonly string[]).includes(role as string)) : [];
    if (audience.length === 0) return null;
    return {
        id: row.id, kind: row.kind as AlertRuleTrigger, threshold, windowDays, audience,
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

export function ruleHref(trigger: AlertRuleTrigger, leadId: string | null, conversationId: string | null = null): string {
    const href: string = ALERT_RULE_TRIGGERS[trigger].href;
    return href.replace('{lead}', leadId ?? '').replace('{conversation}', conversationId ?? '');
}

/** How far back the appointments are read for a trigger. */
export function ruleLookbackDays(kind: AlertRuleTrigger, threshold: number, windowDays: number | null = null): number {
    if (kind === 'missed_streak') return ATTENDANCE_RULES.goneLookbackDays;
    // Two periods back: the cancellations that made the number, and the ones before them that keep two situations apart.
    if (kind === 'cancellations') return (windowDays ?? ALERT_RULE_TRIGGERS.cancellations.window.default) * 2;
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

/** A cancellation the patient asked for: not moved, not called off by the clinic, not the end of a fixed weekly time. */
function patientCancellationAt(row: AttendanceRow, moved: ReadonlySet<string>): number | null {
    if (row.status !== 'cancelled' || moved.has(row.id) || row.cancel_reason === CANCEL_REASON_FIXED_END || row.cancelled_by_type === 'system') return null;
    if (cancelReasonGroup(row.cancel_reason) === 'clinic') return null;
    const at = Date.parse(row.cancelled_at || row.starts_at);
    return Number.isFinite(at) ? at : null;
}

/**
 * Patients who cancelled `threshold` times or more inside `windowDays`, counted by the day they cancelled. One situation
 * per burst: after the number is reached the next one starts only a whole period later. The situation is anchored at the
 * cancellation that reached the number and lasts one period, so the alert closes by itself afterwards.
 */
export function patientCancellations(rows: readonly AttendanceRow[], threshold: number, windowDays: number, now: number): PatientFinding[] {
    const moved = movedIds(rows);
    const span = windowDays * DAY;
    const found: PatientFinding[] = [];
    for (const [leadId, list] of byPatient(rows)) {
        const cancels = list.map((row) => ({ id: row.id, at: patientCancellationAt(row, moved) }))
            .filter((item): item is { id: string; at: number } => item.at !== null)
            .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
        let anchor: { id: string; at: number } | null = null;
        for (let index = 0; index < cancels.length; index++) {
            const current = cancels[index];
            if (anchor && current.at - anchor.at <= span) continue;
            const inside = cancels.slice(0, index + 1).filter((item) => current.at - item.at < span).length;
            if (inside >= threshold) anchor = current;
        }
        if (anchor && now - anchor.at < span) found.push({ leadId, anchorId: anchor.id });
    }
    return found;
}

export interface WaitingConversation { id: string; lead_id: string | null; handled_by: string | null; status: string | null; queue: string | null }
export interface WaitingMessage { id: string; sender_type: string; created_at: string }
export interface ConversationFinding { conversationId: string; leadId: string | null; anchorId: string }

/**
 * Conversations the team has left unanswered for `minutes` or more, by the inbox's own rule (`waitingSinceFrom`). The
 * anchor is the message that started the wait, so a new question after an answer is a new situation. `messages` come
 * newest first, per conversation. The team's internal chat is never a patient conversation.
 */
export function unansweredConversations(
    conversations: readonly WaitingConversation[], messages: ReadonlyMap<string, readonly WaitingMessage[]>, minutes: number, now: number, teamQueue: string,
): ConversationFinding[] {
    const found: ConversationFinding[] = [];
    for (const conversation of conversations) {
        if (conversation.queue === teamQueue) continue;
        const list = messages.get(conversation.id) || [];
        const since = waitingSinceFrom(
            list.map((message) => ({ senderType: message.sender_type, createdAt: message.created_at })),
            { handledBy: conversation.handled_by === 'human' ? 'human' : 'agent', status: normalizeInboxStatus(conversation.status) },
        );
        if (!since || now - Date.parse(since) < minutes * 60_000) continue;
        const anchor = list.find((message) => message.created_at === since && (message.sender_type === 'contact' || message.sender_type === 'system'));
        if (anchor) found.push({ conversationId: conversation.id, leadId: conversation.lead_id, anchorId: anchor.id });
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
export function alertRuleSentence(kind: AlertRuleTrigger, threshold: number, windowDays: number | null = null): string {
    if (kind === 'conversation_unanswered') return `Quando uma conversa ficar ${minutesText(threshold)} sem resposta da equipe`;
    if (kind === 'cancellations') return `Quando o paciente desmarcar ${plural(threshold, 'vez', 'vezes')} em ${plural(windowDays ?? ALERT_RULE_TRIGGERS.cancellations.window.default, 'dia', 'dias')}`;
    if (kind === 'missed_streak') return `Quando o paciente faltar ${plural(threshold, 'vez', 'vezes')} seguidas`;
    if (kind === 'absent_days') return `Quando o paciente ficar ${plural(threshold, 'dia', 'dias')} sem vir e sem consulta marcada`;
    return `Quando um comprovante Pix esperar ${plural(threshold, 'hora', 'horas')} sem conferência`;
}

/** "Recepção e Gerente": who is told. */
export function alertRuleAudienceText(audience: readonly string[]): string {
    const names = ALERT_RULE_AUDIENCE.filter((role) => audience.includes(role)).map((role) => ALERT_RULE_AUDIENCE_LABELS[role]);
    return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

/** The period a new rule of this trigger starts with; null when the trigger has none. */
export function windowDefault(kind: AlertRuleTrigger): number | null {
    return (ALERT_RULE_TRIGGERS[kind] as AlertRuleTriggerConfig).window?.default ?? null;
}

export function emptyAlertRuleInput(kind: AlertRuleTrigger = 'missed_streak'): AlertRuleInput {
    return { id: null, kind, threshold: ALERT_RULE_TRIGGERS[kind].default, windowDays: windowDefault(kind), audience: ['vendedor'], severity: 'warning', escalateMinutes: ALERT_RULE_ESCALATION.default, enabled: true };
}

export function alertRuleToInput(rule: AlertRule): AlertRuleInput {
    return { id: rule.id, kind: rule.kind, threshold: rule.threshold, windowDays: rule.windowDays, audience: [...rule.audience], severity: rule.severity, escalateMinutes: rule.escalateMinutes, enabled: rule.enabled };
}

/** Minutes as the person reads them: "4 horas", "30 minutos". */
export function minutesText(minutes: number): string {
    if (minutes % 60 === 0) return plural(minutes / 60, 'hora', 'horas');
    return plural(minutes, 'minuto', 'minutos');
}
