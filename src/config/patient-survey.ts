/**
 * Pesquisa de satisfação dos pacientes. After an appointment the CRM sends,
 * on WhatsApp, a short link to a page with a few 1-to-5 ratings (by default
 * the front desk, the administrative part and the professional), the 0-to-10
 * "would you recommend" question and an optional comment.
 *
 * Who sees what: administrators see every answer, who answered and the
 * comparison between professionals. The rest of the team sees only the
 * averages of the questions marked for the team, without names or comments.
 * Professionals never see their own ratings.
 *
 * Everything the patient reads and every rule (when to send, how often, what
 * counts as a low rating) is the clinic's choice, stored in app_settings
 * under `patient_survey`. Pure functions only: the service does the I/O.
 */

import { zonedParts, zonedTimeToUtc } from './scheduling';

export const PATIENT_SURVEY_SETTINGS_KEY = 'patient_survey';

export const PATIENT_SURVEY_LIMITS = {
    questions: 6, question: 160, message: 700, thanks: 300, comment: 1000, nps: 200, commentPrompt: 160, intro: 300,
    templateName: 120, templateLanguage: 12, summaryComments: 300,
} as const;

/** Options offered on the settings screen (anything else falls back to the default). */
export const SURVEY_PERIODIC_DAYS = [0, 30, 45, 60, 90, 120, 180] as const;
export const SURVEY_MIN_DAYS = [15, 30, 45, 60, 90] as const;
export const SURVEY_EXPIRES_DAYS = [3, 7, 14, 30] as const;
export const SURVEY_ALERT_MAX_SCORES = [1, 2, 3] as const;
export const SURVEY_NPS_ALERT_MAX = [-1, 0, 3, 6] as const;
/** Days after the appointment to send, given the daily scheduler (0 = the same day, if the run comes after it). */
export const SURVEY_DELAY_DAYS = [0, 1, 2] as const;
/** The scheduler sends only between these local hours, so nobody gets a survey at night. */
export const SURVEY_SEND_HOURS = { from: 8, to: 20 } as const;
/** Appointments older than this are no longer surveyed (they would arrive too late to remember). */
export const SURVEY_LOOKBACK_DAYS = 4;

export type SurveyQuestionAbout = 'clinic' | 'professional';
export interface SurveyQuestion {
    id: string;
    /** What the patient reads. {profissional} becomes the professional's name. */
    text: string;
    /** Rates the professional of the appointment (grouped by professional in the report, administrators only). */
    about: SurveyQuestionAbout;
    /** The rest of the team (not professionals) may see this question's average, without names. */
    team: boolean;
}

export type SurveyReason = 'first' | 'periodic' | 'closing' | 'manual';
export const SURVEY_REASON_LABELS: Record<SurveyReason, string> = {
    first: 'Depois da 1ª consulta',
    periodic: 'Acompanhamento',
    closing: 'Encerramento ou alta',
    manual: 'Enviada pela equipe',
};

export type SurveyStatus = 'waiting' | 'sent' | 'answered' | 'expired' | 'cancelled';

export interface PatientSurveySettings {
    enabled: boolean;
    /** Opening line on the page, above the questions. */
    intro: string;
    questions: SurveyQuestion[];
    nps: { enabled: boolean; text: string };
    comment: { enabled: boolean; text: string };
    /** WhatsApp text. {nome}, {clinica} and {link} are filled in. */
    message: string;
    /** Shown after the answer. */
    thanks: string;
    triggers: {
        /** After the patient's first appointment. */
        first: boolean;
        /** Every N days of follow-up (0 = off). */
        periodicDays: number;
        /** When the patient moves to a closing stage (discharge, ended). */
        closing: boolean;
    };
    /** Never more than one survey per patient in this many days. */
    minDaysBetween: number;
    /** Days after the appointment before sending. */
    delayDays: number;
    /** The link stops accepting answers after this many days. */
    expiresDays: number;
    /** A rating at or below this one (1 to 5 questions) opens an alert for administrators. */
    alertMaxScore: number;
    /** A recommendation at or below this one opens an alert too (-1 = off). */
    npsAlertMax: number;
    /** Approved WhatsApp template for sending outside the 24-hour window. Values: first name, link. */
    template: { name: string; language: string };
    /** Administrators can ask the AI for a summary of each month's comments. */
    aiSummary: boolean;
}

export const DEFAULT_SURVEY_QUESTIONS: readonly SurveyQuestion[] = Object.freeze([
    { id: 'reception', text: 'Como foi o atendimento da recepção (WhatsApp, telefone e na clínica)?', about: 'clinic', team: true },
    { id: 'admin', text: 'Como foi a parte administrativa (agendamento, horários e pagamento)?', about: 'clinic', team: false },
    { id: 'professional', text: 'Como foi o atendimento com {profissional}?', about: 'professional', team: false },
] as SurveyQuestion[]);

export const DEFAULT_PATIENT_SURVEY_SETTINGS: PatientSurveySettings = Object.freeze({
    enabled: false,
    intro: 'Sua opinião ajuda a clínica a cuidar melhor de você. Leva menos de 1 minuto e é opcional.',
    questions: DEFAULT_SURVEY_QUESTIONS.map((question) => ({ ...question })),
    nps: { enabled: true, text: 'De 0 a 10, quanto você recomendaria a clínica a um amigo ou familiar?' },
    comment: { enabled: true, text: 'Quer contar algo mais? Elogio, crítica ou sugestão (opcional).' },
    message: 'Olá, {nome}! Aqui é da {clinica}. Queremos saber como foi o seu atendimento. São só 3 perguntas, leva menos de 1 minuto e é opcional: {link}',
    thanks: 'Obrigado! Sua resposta foi registrada e vai ajudar a clínica a melhorar.',
    triggers: { first: true, periodicDays: 60, closing: true },
    minDaysBetween: 30,
    delayDays: 1,
    expiresDays: 14,
    alertMaxScore: 2,
    npsAlertMax: -1,
    template: { name: '', language: 'pt_BR' },
    aiSummary: true,
}) as PatientSurveySettings;

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max) : '';
const oneOf = <T extends number | string>(value: unknown, options: readonly T[], fallback: T): T =>
    (options as readonly unknown[]).includes(value) ? value as T : fallback;
const bool = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
const QUESTION_ID = /^[a-z0-9_-]{1,32}$/;

export function sanitizePatientSurveySettings(value: unknown): PatientSurveySettings {
    const raw = record(value);
    const defaults = DEFAULT_PATIENT_SURVEY_SETTINGS;
    const seen = new Set<string>();
    const questions: SurveyQuestion[] = [];
    const source = Array.isArray(raw.questions) ? raw.questions : defaults.questions;
    for (const item of source) {
        const row = record(item);
        const label = text(row.text, PATIENT_SURVEY_LIMITS.question);
        let id = typeof row.id === 'string' && QUESTION_ID.test(row.id) ? row.id : '';
        if (!label) continue;
        if (!id || seen.has(id)) id = `q${questions.length + 1}-${Math.random().toString(36).slice(2, 8)}`;
        seen.add(id);
        questions.push({ id, text: label, about: row.about === 'professional' ? 'professional' : 'clinic', team: row.team === true });
        if (questions.length >= PATIENT_SURVEY_LIMITS.questions) break;
    }
    const nps = record(raw.nps);
    const comment = record(raw.comment);
    const triggers = record(raw.triggers);
    const template = record(raw.template);
    const message = text(raw.message, PATIENT_SURVEY_LIMITS.message);
    return {
        enabled: bool(raw.enabled, defaults.enabled),
        intro: typeof raw.intro === 'string' ? text(raw.intro, PATIENT_SURVEY_LIMITS.intro) : defaults.intro,
        questions: Array.isArray(raw.questions) ? questions : defaults.questions.map((question) => ({ ...question })),
        nps: { enabled: bool(nps.enabled, defaults.nps.enabled), text: text(nps.text, PATIENT_SURVEY_LIMITS.nps) || defaults.nps.text },
        comment: { enabled: bool(comment.enabled, defaults.comment.enabled), text: text(comment.text, PATIENT_SURVEY_LIMITS.commentPrompt) || defaults.comment.text },
        // Without the link the patient could not answer, so a message without {link} falls back to the default.
        message: message.includes('{link}') ? message : defaults.message,
        thanks: text(raw.thanks, PATIENT_SURVEY_LIMITS.thanks) || defaults.thanks,
        triggers: {
            first: bool(triggers.first, defaults.triggers.first),
            periodicDays: oneOf(triggers.periodicDays, SURVEY_PERIODIC_DAYS, defaults.triggers.periodicDays),
            closing: bool(triggers.closing, defaults.triggers.closing),
        },
        minDaysBetween: oneOf(raw.minDaysBetween, SURVEY_MIN_DAYS, defaults.minDaysBetween),
        delayDays: oneOf(raw.delayDays, SURVEY_DELAY_DAYS, defaults.delayDays),
        expiresDays: oneOf(raw.expiresDays, SURVEY_EXPIRES_DAYS, defaults.expiresDays),
        alertMaxScore: oneOf(raw.alertMaxScore, SURVEY_ALERT_MAX_SCORES, defaults.alertMaxScore),
        npsAlertMax: oneOf(raw.npsAlertMax, SURVEY_NPS_ALERT_MAX, defaults.npsAlertMax),
        template: {
            name: /^[a-z0-9_]{0,120}$/.test(text(template.name, PATIENT_SURVEY_LIMITS.templateName)) ? text(template.name, PATIENT_SURVEY_LIMITS.templateName) : '',
            language: /^[a-z]{2}(_[A-Z]{2})?$/.test(text(template.language, PATIENT_SURVEY_LIMITS.templateLanguage)) ? text(template.language, PATIENT_SURVEY_LIMITS.templateLanguage) : defaults.template.language,
        },
        aiSummary: bool(raw.aiSummary, defaults.aiSummary),
    };
}

/** Problems that keep the survey from working, in the clinic's words. */
export function patientSurveyIssues(settings: PatientSurveySettings): string[] {
    const issues: string[] = [];
    if (!settings.questions.length && !settings.nps.enabled && !settings.comment.enabled) issues.push('Inclua pelo menos uma pergunta.');
    if (!settings.triggers.first && !settings.triggers.periodicDays && !settings.triggers.closing) issues.push('Escolha pelo menos um momento de envio, ou a pesquisa só sai quando a equipe enviar.');
    return issues;
}

export const firstName = (name: string | null | undefined) => (name || '').replace(/\s*\(simulado\)$/, '').trim().split(/\s+/)[0] || '';

/** The WhatsApp text with the patient's first name, the clinic and the link. */
export function surveyMessage(settings: Pick<PatientSurveySettings, 'message'>, values: { name: string | null; clinic: string; link: string }): string {
    const name = firstName(values.name);
    return settings.message
        .replace(/\{nome\}/g, name)
        .replace(/\{clinica\}/g, values.clinic.trim() || 'clínica')
        .replace(/\{link\}/g, values.link)
        // "Olá, !" when the name is unknown.
        .replace(/,\s*!/g, '!').replace(/\s{2,}/g, ' ').trim();
}

/** A question as the patient reads it. */
export function questionText(question: Pick<SurveyQuestion, 'text'>, professionalName: string | null): string {
    const professional = (professionalName || '').trim();
    return question.text.replace(/\{profissional\}/g, professional || 'o profissional').replace(/\s{2,}/g, ' ').trim();
}

export interface SurveyAnswers {
    scores: Record<string, number>;
    nps: number | null;
    comment: string | null;
}

/**
 * The patient's answer, kept only for the questions of the survey they got:
 * each rating a whole number from 1 to 5, the recommendation from 0 to 10.
 * Every question may be skipped, but an empty answer is refused.
 */
export function sanitizeSurveyAnswers(input: unknown, snapshot: { questions: Array<Pick<SurveyQuestion, 'id'>>; nps: boolean; comment: boolean }):
    { ok: true; value: SurveyAnswers } | { ok: false; message: string } {
    const raw = record(input);
    const given = record(raw.scores);
    const scores: Record<string, number> = {};
    for (const question of snapshot.questions) {
        const value = given[question.id];
        if (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5) scores[question.id] = value as number;
    }
    const nps = snapshot.nps && Number.isInteger(raw.nps) && (raw.nps as number) >= 0 && (raw.nps as number) <= 10 ? raw.nps as number : null;
    const comment = snapshot.comment ? text(typeof raw.comment === 'string' ? raw.comment.replace(/\s*\n\s*/g, '\n') : '', PATIENT_SURVEY_LIMITS.comment) || null : null;
    if (!Object.keys(scores).length && nps === null && !comment) return { ok: false, message: 'Responda pelo menos uma pergunta.' };
    return { ok: true, value: { scores, nps, comment } };
}

/** An answer with a rating at or below the alert line (or a low recommendation, when on). */
export function isLowAnswer(settings: Pick<PatientSurveySettings, 'alertMaxScore' | 'npsAlertMax'>, answers: Pick<SurveyAnswers, 'scores' | 'nps'>): boolean {
    if (Object.values(answers.scores).some((score) => score <= settings.alertMaxScore)) return true;
    return settings.npsAlertMax >= 0 && answers.nps !== null && answers.nps <= settings.npsAlertMax;
}

// ── When to send ─────────────────────────────────────────────────────────

export interface SurveyCandidate {
    /** Past appointments of the patient that were not missed, oldest first. */
    visits: string[];
    /** The appointment that would carry the survey (the latest visit). */
    latestVisit: string;
    /** Last survey of any reason (created), or null. */
    lastSurveyAt: string | null;
    /** The patient moved to a closing stage at this time (recently), or null. */
    closedAt: string | null;
    /** There is already a closing survey created after closedAt. */
    closingSurveyed: boolean;
    optedOut: boolean;
}

/**
 * Which survey, if any, a patient gets now. Never more than one in
 * `minDaysBetween` days; closing first, then the first appointment, then
 * the periodic one. The visit must be at least `delayDays` old (calendar
 * days are approximated in hours by the daily scheduler).
 */
export function surveyReasonFor(settings: PatientSurveySettings, candidate: SurveyCandidate, now = Date.now()): SurveyReason | null {
    if (!settings.enabled || candidate.optedOut || !candidate.visits.length) return null;
    const day = 86_400_000;
    if (candidate.lastSurveyAt && now - Date.parse(candidate.lastSurveyAt) < settings.minDaysBetween * day) return null;
    if (settings.triggers.closing && candidate.closedAt && !candidate.closingSurveyed && now - Date.parse(candidate.closedAt) <= SURVEY_LOOKBACK_DAYS * day) return 'closing';
    const latest = Date.parse(candidate.latestVisit);
    if (!Number.isFinite(latest) || now - latest > SURVEY_LOOKBACK_DAYS * day) return null;
    // Delay in whole days: a visit "yesterday" counts as 1 day old from 20 hours on.
    if (now - latest < Math.max(0, settings.delayDays * day - 4 * 3_600_000)) return null;
    if (settings.triggers.first && candidate.visits.length === 1 && !candidate.lastSurveyAt) return 'first';
    if (settings.triggers.periodicDays > 0) {
        const since = candidate.lastSurveyAt ?? candidate.visits[0];
        if (now - Date.parse(since) >= settings.triggers.periodicDays * day) return 'periodic';
    }
    return null;
}

/** Local hour inside the sending window. */
export const surveySendingHour = (hour: number) => hour >= SURVEY_SEND_HOURS.from && hour < SURVEY_SEND_HOURS.to;

// ── Report ───────────────────────────────────────────────────────────────

export const SURVEY_REPORT_PERIODS = [
    { key: '30', label: 'Últimos 30 dias', days: 30 },
    { key: '90', label: 'Últimos 90 dias', days: 90 },
    { key: '180', label: 'Últimos 6 meses', days: 180 },
    { key: '365', label: 'Últimos 12 meses', days: 365 },
] as const;
export type SurveyReportPeriod = typeof SURVEY_REPORT_PERIODS[number]['key'];
export const isSurveyReportPeriod = (value: unknown): value is SurveyReportPeriod => SURVEY_REPORT_PERIODS.some((period) => period.key === value);

/** One survey row as the report reads it. */
export interface SurveyReportRow {
    id: string;
    leadId: string | null;
    leadName: string | null;
    professionalId: string | null;
    professionalName: string | null;
    unit: string | null;
    reason: SurveyReason;
    status: SurveyStatus;
    createdAt: string;
    answeredAt: string | null;
    /** The questions as sent (id, text, about, team). */
    questions: SurveyQuestion[];
    scores: Record<string, number>;
    nps: number | null;
    comment: string | null;
    alert: 'open' | 'handled' | null;
}

export interface SurveyQuestionStat {
    id: string;
    text: string;
    about: SurveyQuestionAbout;
    team: boolean;
    answers: number;
    average: number | null;
    /** Count of each rating, index 0 = rating 1. */
    distribution: [number, number, number, number, number];
}

export interface SurveyGroupStat {
    key: string;
    label: string;
    answers: number;
    /** Average of the questions about the professional (or of every question, for units). */
    average: number | null;
    nps: number | null;
    low: number;
}

export interface SurveyComment {
    id: string;
    leadId: string | null;
    leadName: string | null;
    professionalName: string | null;
    unit: string | null;
    answeredAt: string;
    comment: string;
    lowest: number | null;
    nps: number | null;
    alert: 'open' | 'handled' | null;
}

export interface SurveyReport {
    sent: number;
    answered: number;
    responseRate: number | null;
    /** Net Promoter Score (-100 to 100): % 9-10 minus % 0-6. */
    nps: number | null;
    npsAnswers: number;
    npsBreakdown: { promoters: number; passives: number; detractors: number };
    average: number | null;
    lowAnswers: number;
    openAlerts: number;
    questions: SurveyQuestionStat[];
    professionals: SurveyGroupStat[];
    units: SurveyGroupStat[];
    months: Array<{ month: string; answers: number; average: number | null; nps: number | null }>;
    comments: SurveyComment[];
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const mean = (values: number[]) => values.length ? round1(values.reduce((sum, value) => sum + value, 0) / values.length) : null;

export function npsOf(values: number[]): number | null {
    if (!values.length) return null;
    const promoters = values.filter((value) => value >= 9).length;
    const detractors = values.filter((value) => value <= 6).length;
    return Math.round(((promoters - detractors) / values.length) * 100);
}

/**
 * Everything the "Satisfação" indicators show, from the surveys created in
 * the period. Questions are matched by id, so a question edited later keeps
 * its history under the current text.
 */
export function buildSurveyReport(rows: SurveyReportRow[], settings: Pick<PatientSurveySettings, 'questions' | 'alertMaxScore' | 'npsAlertMax'>, timeZone = 'America/Sao_Paulo'): SurveyReport {
    const sentRows = rows.filter((row) => row.status !== 'cancelled' && row.status !== 'waiting');
    const answered = rows.filter((row) => row.status === 'answered' && row.answeredAt);
    const questionMap = new Map<string, SurveyQuestionStat>();
    const current = new Map(settings.questions.map((question) => [question.id, question]));
    const ensure = (question: SurveyQuestion) => {
        let stat = questionMap.get(question.id);
        if (!stat) {
            const now = current.get(question.id) ?? question;
            stat = { id: question.id, text: now.text, about: now.about, team: now.team, answers: 0, average: null, distribution: [0, 0, 0, 0, 0] };
            questionMap.set(question.id, stat);
        }
        return stat;
    };
    for (const question of settings.questions) ensure(question);
    const sums = new Map<string, number>();
    const allScores: number[] = [];
    const npsValues: number[] = [];
    const byProfessional = new Map<string, { label: string; scores: number[]; nps: number[]; answers: number; low: number }>();
    const byUnit = new Map<string, { label: string; scores: number[]; nps: number[]; answers: number; low: number }>();
    const byMonth = new Map<string, { scores: number[]; nps: number[]; answers: number }>();
    const comments: SurveyComment[] = [];
    let lowAnswers = 0;

    for (const row of answered) {
        const low = isLowAnswer(settings, row);
        if (low) lowAnswers++;
        const professionalScores: number[] = [];
        const rowScores: number[] = [];
        for (const question of row.questions) {
            const score = row.scores[question.id];
            if (!Number.isInteger(score) || score < 1 || score > 5) continue;
            const stat = ensure(question);
            stat.answers++;
            stat.distribution[score - 1]++;
            sums.set(question.id, (sums.get(question.id) ?? 0) + score);
            rowScores.push(score);
            if ((current.get(question.id) ?? question).about === 'professional') professionalScores.push(score);
        }
        allScores.push(...rowScores);
        if (row.nps !== null) npsValues.push(row.nps);
        if (row.professionalId || row.professionalName) {
            const key = row.professionalId || row.professionalName || '';
            const group = byProfessional.get(key) ?? { label: row.professionalName || 'Profissional', scores: [], nps: [], answers: 0, low: 0 };
            group.answers++;
            group.scores.push(...professionalScores);
            if (row.nps !== null) group.nps.push(row.nps);
            if (low) group.low++;
            byProfessional.set(key, group);
        }
        if (row.unit) {
            const group = byUnit.get(row.unit) ?? { label: row.unit, scores: [], nps: [], answers: 0, low: 0 };
            group.answers++;
            group.scores.push(...rowScores);
            if (row.nps !== null) group.nps.push(row.nps);
            if (low) group.low++;
            byUnit.set(row.unit, group);
        }
        const month = localMonth(Date.parse(row.answeredAt as string), timeZone);
        const bucket = byMonth.get(month) ?? { scores: [], nps: [], answers: 0 };
        bucket.answers++;
        bucket.scores.push(...rowScores);
        if (row.nps !== null) bucket.nps.push(row.nps);
        byMonth.set(month, bucket);
        if (row.comment) {
            comments.push({
                id: row.id, leadId: row.leadId, leadName: row.leadName, professionalName: row.professionalName, unit: row.unit,
                answeredAt: row.answeredAt as string, comment: row.comment, lowest: rowScores.length ? Math.min(...rowScores) : null, nps: row.nps, alert: row.alert,
            });
        }
    }
    for (const stat of questionMap.values()) stat.average = stat.answers ? round1((sums.get(stat.id) ?? 0) / stat.answers) : null;
    const group = (entries: Map<string, { label: string; scores: number[]; nps: number[]; answers: number; low: number }>): SurveyGroupStat[] =>
        Array.from(entries.entries()).map(([key, item]) => ({ key, label: item.label, answers: item.answers, average: mean(item.scores), nps: npsOf(item.nps), low: item.low }))
            .sort((a, b) => b.answers - a.answers || a.label.localeCompare(b.label, 'pt-BR'));
    comments.sort((a, b) => b.answeredAt.localeCompare(a.answeredAt));
    return {
        sent: sentRows.length,
        answered: answered.length,
        responseRate: sentRows.length ? Math.round((answered.length / sentRows.length) * 100) : null,
        nps: npsOf(npsValues),
        npsAnswers: npsValues.length,
        npsBreakdown: {
            promoters: npsValues.filter((value) => value >= 9).length,
            passives: npsValues.filter((value) => value === 7 || value === 8).length,
            detractors: npsValues.filter((value) => value <= 6).length,
        },
        average: mean(allScores),
        lowAnswers,
        openAlerts: rows.filter((row) => row.alert === 'open').length,
        // Current questions first, in their order; removed ones after, only when they have answers.
        questions: Array.from(questionMap.values()).filter((stat) => current.has(stat.id) || stat.answers > 0)
            .sort((a, b) => (current.has(a.id) ? settings.questions.findIndex((q) => q.id === a.id) : 99) - (current.has(b.id) ? settings.questions.findIndex((q) => q.id === b.id) : 99)),
        professionals: group(byProfessional),
        units: group(byUnit),
        months: Array.from(byMonth.entries()).sort(([a], [b]) => a.localeCompare(b))
            .map(([month, item]) => ({ month, answers: item.answers, average: mean(item.scores), nps: npsOf(item.nps) })),
        comments,
    };
}

/** What the rest of the team may see: the averages of the questions marked for the team, nothing else. */
export interface SurveyTeamReport {
    answered: number;
    questions: Array<Pick<SurveyQuestionStat, 'id' | 'text' | 'answers' | 'average' | 'distribution'>>;
}
export function teamReportOf(report: SurveyReport): SurveyTeamReport {
    return {
        answered: report.answered,
        questions: report.questions.filter((question) => question.team && question.about === 'clinic')
            .map(({ id, text: label, answers, average, distribution }) => ({ id, text: label, answers, average, distribution })),
    };
}

/** Below this many answers a professional's average is shown with a warning: a single patient moves it too much. */
export const SURVEY_MIN_GROUP_ANSWERS = 5;

// ── Monthly summary by the AI ────────────────────────────────────────────

/** Instructions for the monthly summary. The comments go without names. */
export const SURVEY_SUMMARY_INSTRUCTIONS = [
    'Você ajuda a gestão de uma clínica a entender a pesquisa de satisfação dos pacientes.',
    'Receberá os comentários do mês (sem nomes), cada um com as notas dadas (1 a 5) e a nota de recomendação (0 a 10), quando houver.',
    'Escreva em português do Brasil, em linguagem simples, sem jargão, no máximo 12 linhas:',
    '1) Uma frase com o tom geral do mês.',
    '2) Os temas que mais aparecem, cada um com quantas pessoas falaram dele (ex.: "5 pessoas elogiaram a acolhida da recepção").',
    '3) As críticas que merecem atenção, também com a contagem.',
    '4) Até 3 sugestões práticas para a clínica.',
    'Não invente nada que não esteja nos comentários. Não repita dados pessoais ou de saúde que apareçam no texto; generalize (ex.: "uma pessoa citou um problema de saúde").',
    'Não cite nomes de pacientes. Pode citar o nome de um profissional só se aparecer no comentário.',
].join('\n');

export function summaryInput(month: string, rows: Array<Pick<SurveyReportRow, 'scores' | 'nps' | 'comment'>>): string {
    const lines = rows.filter((row) => row.comment).slice(0, PATIENT_SURVEY_LIMITS.summaryComments).map((row, index) => {
        const scores = Object.values(row.scores);
        const notes = [scores.length ? `notas ${scores.join(', ')}` : '', row.nps !== null ? `recomendação ${row.nps}` : ''].filter(Boolean).join('; ');
        return `${index + 1}. ${notes ? `(${notes}) ` : ''}${(row.comment || '').replace(/\s+/g, ' ').slice(0, 600)}`;
    });
    return `Mês: ${month}\nComentários (${lines.length}):\n${lines.join('\n')}`;
}

/** The month before the given one (YYYY-MM). */
export function previousMonth(month: string): string {
    const [year, value] = month.split('-').map(Number);
    return value === 1 ? `${year - 1}-12` : `${year}-${String(value - 1).padStart(2, '0')}`;
}

/** UTC bounds of a local month, for queries. */
export function monthBounds(month: string, timeZone: string): { from: string; to: string } {
    const [year, value] = month.split('-').map(Number);
    const [nextYear, nextMonth] = value === 12 ? [year + 1, 1] : [year, value + 1];
    return {
        from: new Date(zonedTimeToUtc(year, value, 1, 0, 0, timeZone)).toISOString(),
        to: new Date(zonedTimeToUtc(nextYear, nextMonth, 1, 0, 0, timeZone)).toISOString(),
    };
}

/** The local month (YYYY-MM) of a moment. */
export function localMonth(at: number, timeZone: string): string {
    const parts = zonedParts(at, timeZone);
    return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
}

export const SURVEY_TOKEN = /^[a-f0-9]{32}$/;
