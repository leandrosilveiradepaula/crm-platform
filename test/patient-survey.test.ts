import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_PATIENT_SURVEY_SETTINGS, buildSurveyReport, isLowAnswer, monthBounds, npsOf, patientSurveyIssues, previousMonth, questionText,
    sanitizePatientSurveySettings, sanitizeSurveyAnswers, summaryInput, surveyMessage, surveyReasonFor, surveySendingHour, teamReportOf,
    type SurveyCandidate, type SurveyReportRow,
} from '../src/config/patient-survey';

const DAY = 86_400_000;
const now = Date.parse('2026-12-04T13:00:00Z');
const ago = (days: number) => new Date(now - days * DAY).toISOString();
const read = (path: string) => readFileSync(path, 'utf8');
const on = sanitizePatientSurveySettings({ enabled: true });

const candidate = (patch: Partial<SurveyCandidate> = {}): SurveyCandidate => ({
    visits: [ago(1)], latestVisit: ago(1), lastSurveyAt: null, closedAt: null, closingSurveyed: false, optedOut: false, ...patch,
});

describe('Pesquisa de satisfação: configurações', () => {
    it('starts off, with the three approved areas, the 0-10 question, a comment and the approved rules', () => {
        const settings = sanitizePatientSurveySettings(null);
        expect(settings.enabled).toBe(false);
        expect(settings.questions.map((question) => question.id)).toEqual(['reception', 'admin', 'professional']);
        expect(settings.questions.find((question) => question.id === 'professional')).toMatchObject({ about: 'professional', team: false });
        expect(settings.questions.find((question) => question.id === 'reception')?.team).toBe(true);
        expect(settings.nps.enabled).toBe(true);
        expect(settings.comment.enabled).toBe(true);
        expect(settings.triggers).toEqual({ first: true, periodicDays: 60, closing: true });
        expect(settings.minDaysBetween).toBe(30);
        expect(settings.alertMaxScore).toBe(2);
        expect(settings.aiSummary).toBe(true);
        expect(DEFAULT_PATIENT_SURVEY_SETTINGS.message).toContain('{link}');
    });

    it('keeps every text editable and refuses values outside the lists', () => {
        const settings = sanitizePatientSurveySettings({
            enabled: true,
            questions: [{ id: 'reception', text: '  Recepção?  ', about: 'clinic', team: true }, { id: 'x', text: '' }, { text: 'Estrutura da clínica?' }],
            message: 'Oi {nome}, responda: {link}', thanks: 'Valeu', intro: '',
            triggers: { first: false, periodicDays: 45, closing: true }, minDaysBetween: 7, alertMaxScore: 1, npsAlertMax: 6,
            template: { name: 'Pesquisa Nova', language: 'pt_BR' },
        });
        expect(settings.questions).toHaveLength(2);
        expect(settings.questions[0]).toEqual({ id: 'reception', text: 'Recepção?', about: 'clinic', team: true });
        expect(settings.questions[1].id).toMatch(/^q2-/);
        expect(settings.message).toBe('Oi {nome}, responda: {link}');
        expect(settings.intro).toBe('');
        expect(settings.triggers).toEqual({ first: false, periodicDays: 45, closing: true });
        expect(settings.minDaysBetween).toBe(30); // 7 is not offered
        expect(settings.alertMaxScore).toBe(1);
        expect(settings.npsAlertMax).toBe(6);
        expect(settings.template.name).toBe(''); // Meta template names are lowercase with underscores
        expect(sanitizePatientSurveySettings({ questions: Array.from({ length: 10 }, (_, i) => ({ text: `P${i}` })) }).questions).toHaveLength(6);
    });

    it('never saves a message without the link', () => {
        expect(sanitizePatientSurveySettings({ message: 'Responda nossa pesquisa!' }).message).toBe(DEFAULT_PATIENT_SURVEY_SETTINGS.message);
    });

    it('warns when nothing would be asked or nothing would be sent', () => {
        expect(patientSurveyIssues(on)).toEqual([]);
        expect(patientSurveyIssues(sanitizePatientSurveySettings({ questions: [], nps: { enabled: false }, comment: { enabled: false } }))).toHaveLength(1);
        expect(patientSurveyIssues(sanitizePatientSurveySettings({ triggers: { first: false, periodicDays: 0, closing: false } }))).toHaveLength(1);
    });

    it('fills the WhatsApp text with the first name, the clinic and the link', () => {
        const text = surveyMessage(on, { name: 'Maria Souza (simulado)', clinic: 'Clínica Exemplo', link: 'https://crm.example/pesquisa/abc' });
        expect(text).toContain('Olá, Maria!');
        expect(text).toContain('Clínica Exemplo');
        expect(text).toContain('https://crm.example/pesquisa/abc');
        expect(surveyMessage(on, { name: null, clinic: '', link: 'L' })).toMatch(/^Olá! Aqui é da clínica\./);
        expect(questionText({ text: 'Como foi com {profissional}?' }, 'Dra. Ana')).toBe('Como foi com Dra. Ana?');
        expect(questionText({ text: 'Como foi com {profissional}?' }, null)).toBe('Como foi com o profissional?');
    });
});

describe('Pesquisa de satisfação: quando enviar', () => {
    it('sends after the first appointment, the next day, only while the survey is on', () => {
        expect(surveyReasonFor(on, candidate(), now)).toBe('first');
        expect(surveyReasonFor(sanitizePatientSurveySettings(null), candidate(), now)).toBeNull();
        // Same day with the default delay of one day: not yet.
        expect(surveyReasonFor(on, candidate({ visits: [ago(0.2)], latestVisit: ago(0.2) }), now)).toBeNull();
        expect(surveyReasonFor(sanitizePatientSurveySettings({ enabled: true, delayDays: 0 }), candidate({ visits: [ago(0.2)], latestVisit: ago(0.2) }), now)).toBe('first');
    });

    it('never sends more than one in the minimum period, nor to who asked not to receive', () => {
        expect(surveyReasonFor(on, candidate({ lastSurveyAt: ago(10), visits: [ago(80), ago(1)] }), now)).toBeNull();
        expect(surveyReasonFor(on, candidate({ optedOut: true }), now)).toBeNull();
        expect(surveyReasonFor(on, candidate({ visits: [] }), now)).toBeNull();
    });

    it('sends during follow-up every chosen period, counted from the last survey or the first visit', () => {
        const weekly = Array.from({ length: 10 }, (_, i) => ago(64 - i * 7));
        expect(surveyReasonFor(on, candidate({ visits: weekly, latestVisit: weekly[weekly.length - 1], lastSurveyAt: ago(61) }), now)).toBe('periodic');
        expect(surveyReasonFor(on, candidate({ visits: weekly, latestVisit: weekly[weekly.length - 1], lastSurveyAt: ago(40) }), now)).toBeNull();
        expect(surveyReasonFor(on, candidate({ visits: weekly, latestVisit: weekly[weekly.length - 1], lastSurveyAt: null }), now)).toBe('periodic');
        const off = sanitizePatientSurveySettings({ enabled: true, triggers: { first: true, periodicDays: 0, closing: true } });
        expect(surveyReasonFor(off, candidate({ visits: weekly, latestVisit: weekly[weekly.length - 1], lastSurveyAt: ago(61) }), now)).toBeNull();
    });

    it('sends once at closing or discharge, before the other moments', () => {
        expect(surveyReasonFor(on, candidate({ closedAt: ago(1) }), now)).toBe('closing');
        expect(surveyReasonFor(on, candidate({ closedAt: ago(1), closingSurveyed: true }), now)).toBe('first');
        // An old visit and a recent closing still get the closing survey.
        expect(surveyReasonFor(on, candidate({ visits: [ago(30)], latestVisit: ago(30), closedAt: ago(1), lastSurveyAt: ago(31) }), now)).toBe('closing');
        // Visits too old to remember are not surveyed.
        expect(surveyReasonFor(on, candidate({ visits: [ago(10)], latestVisit: ago(10) }), now)).toBeNull();
    });

    it('sends only during the day', () => {
        expect(surveySendingHour(9)).toBe(true);
        expect(surveySendingHour(7)).toBe(false);
        expect(surveySendingHour(21)).toBe(false);
    });
});

describe('Pesquisa de satisfação: respostas e alertas', () => {
    const snapshot = { questions: on.questions, nps: true, comment: true };

    it('keeps only valid ratings of the questions sent, and refuses an empty answer', () => {
        const result = sanitizeSurveyAnswers({ scores: { reception: 5, admin: 0, professional: 3.5, extra: 4 }, nps: 11, comment: '  Ótimo!  ' }, snapshot);
        expect(result).toEqual({ ok: true, value: { scores: { reception: 5 }, nps: null, comment: 'Ótimo!' } });
        expect(sanitizeSurveyAnswers({ scores: {}, comment: '   ' }, snapshot).ok).toBe(false);
        expect(sanitizeSurveyAnswers({ nps: 0 }, snapshot)).toEqual({ ok: true, value: { scores: {}, nps: 0, comment: null } });
        expect(sanitizeSurveyAnswers({ comment: 'x'.repeat(5000) }, snapshot)).toMatchObject({ ok: true });
        const long = sanitizeSurveyAnswers({ comment: 'x'.repeat(5000) }, snapshot);
        expect(long.ok && long.value.comment?.length).toBe(1000);
        expect(sanitizeSurveyAnswers({ comment: 'oi' }, { ...snapshot, comment: false }).ok).toBe(false);
    });

    it('alerts on a rating of 1 or 2 (configurable), and on low recommendation only when chosen', () => {
        expect(isLowAnswer(on, { scores: { reception: 2 }, nps: 10 })).toBe(true);
        expect(isLowAnswer(on, { scores: { reception: 3 }, nps: 0 })).toBe(false);
        expect(isLowAnswer({ alertMaxScore: 1, npsAlertMax: -1 }, { scores: { reception: 2 }, nps: null })).toBe(false);
        expect(isLowAnswer({ alertMaxScore: 2, npsAlertMax: 6 }, { scores: { reception: 5 }, nps: 6 })).toBe(true);
    });
});

describe('Pesquisa de satisfação: indicadores', () => {
    const base = { leadId: 'l', leadName: 'Paciente', unit: 'Centro', reason: 'first' as const, questions: on.questions, comment: null, alert: null };
    const row = (patch: Partial<SurveyReportRow>): SurveyReportRow => ({
        ...base, id: Math.random().toString(36), professionalId: 'p1', professionalName: 'Dra. Ana', status: 'answered',
        createdAt: '2026-11-10T12:00:00Z', answeredAt: '2026-11-10T13:00:00Z', scores: {}, nps: null, ...patch,
    });

    it('computes the recommendation score from -100 to 100', () => {
        expect(npsOf([])).toBeNull();
        expect(npsOf([10, 9, 8, 6])).toBe(25);
        expect(npsOf([0, 0])).toBe(-100);
    });

    it('averages each question, each professional and each unit, and counts low ratings', () => {
        const rows = [
            row({ scores: { reception: 5, admin: 4, professional: 5 }, nps: 10, comment: 'Muito bom' }),
            row({ scores: { reception: 1, admin: 3, professional: 4 }, nps: 6, comment: 'Demoraram a responder', alert: 'open', unit: 'Norte' }),
            row({ professionalId: 'p2', professionalName: 'Dr. Bruno', scores: { professional: 2 }, nps: 9, alert: 'handled', answeredAt: '2026-12-01T10:00:00Z' }),
            row({ status: 'sent', answeredAt: null }),
            row({ status: 'waiting', answeredAt: null }),
        ];
        const report = buildSurveyReport(rows, on);
        expect(report.sent).toBe(4);
        expect(report.answered).toBe(3);
        expect(report.responseRate).toBe(75);
        expect(report.nps).toBe(33); // 2 promoters, 1 detractor of 3
        expect(report.lowAnswers).toBe(2);
        expect(report.openAlerts).toBe(1);
        const reception = report.questions.find((question) => question.id === 'reception');
        expect(reception).toMatchObject({ answers: 2, average: 3, distribution: [1, 0, 0, 0, 1] });
        expect(report.professionals.find((item) => item.key === 'p1')).toMatchObject({ answers: 2, average: 4.5, low: 1 });
        expect(report.professionals.find((item) => item.key === 'p2')).toMatchObject({ answers: 1, average: 2, low: 1 });
        expect(report.units.map((unit) => unit.label).sort()).toEqual(['Centro', 'Norte']);
        expect(report.months.map((month) => month.month)).toEqual(['2026-11', '2026-12']);
        expect(report.comments.map((comment) => comment.comment)).toEqual(['Muito bom', 'Demoraram a responder']);
        expect(report.comments[1]).toMatchObject({ lowest: 1, alert: 'open' });
    });

    it('shows the team only the averages of the questions marked for the team', () => {
        const report = buildSurveyReport([row({ scores: { reception: 4, admin: 2, professional: 1 }, comment: 'Sigiloso' })], on);
        const team = teamReportOf(report);
        expect(team.questions.map((question) => question.id)).toEqual(['reception']);
        expect(JSON.stringify(team)).not.toContain('Sigiloso');
        expect(JSON.stringify(team)).not.toContain('Dra. Ana');
        expect(JSON.stringify(team)).not.toContain('Paciente');
    });

    it('sends the AI only the comments and ratings, never names', () => {
        const input = summaryInput('2026-11', [row({ scores: { reception: 5 }, nps: 10, comment: 'Recepção\nmuito atenciosa' })]);
        expect(input).toContain('1. (notas 5; recomendação 10) Recepção muito atenciosa');
        expect(input).not.toContain('Paciente');
        expect(input).not.toContain('Dra. Ana');
        expect(previousMonth('2026-01')).toBe('2025-12');
        expect(monthBounds('2026-11', 'America/Sao_Paulo')).toEqual({ from: '2026-11-01T03:00:00.000Z', to: '2026-12-01T03:00:00.000Z' });
    });
});

describe('Pesquisa de satisfação: segurança e telas', () => {
    it('keeps the tables server-only, with RLS on and nothing granted to the browser', () => {
        const sql = read('supabase/migrations/20261218000000_platform_patient_surveys.sql');
        for (const table of ['patient_surveys', 'patient_survey_opt_outs', 'patient_survey_summaries']) {
            expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
            expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM anon;`);
            expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM authenticated;`);
        }
        expect(sql).not.toMatch(/GRANT [A-Z, ]+ ON TABLE public\.patient_\w+ TO (anon|authenticated)/);
        expect(sql).toContain("CHECK (token ~ '^[a-f0-9]{32}$')");
    });

    it('gives answers, names and comments only to administrators; the team only averages', () => {
        const actions = read('src/app/(dashboard)/leads/survey-actions.ts');
        expect(actions).toContain("requirePermission('settings:manage_organization')");
        expect(actions).toMatch(/kind: 'team'[\s\S]*teamReportOf\(report\)/);
        expect(actions).toMatch(/export async function getLeadSurveys[\s\S]*?const admin = await isAdmin\(\);\s*if \(!admin/);
        expect(actions).toMatch(/export async function handleSurveyAlert[\s\S]*?requirePermission\('settings:manage_organization'\)/);
        expect(read('src/lib/admin-audit.ts')).toContain("'patient_survey.save': 'settings:manage_organization'");
    });

    it('opens the public page only with the token and answers only once, before it expires', () => {
        const service = read('src/services/PatientSurveyService.ts');
        expect(service).toMatch(/if \(!SURVEY_TOKEN\.test\(token\)\) return null;/);
        expect(service).toMatch(/\.eq\('id', row\.id\)\.eq\('organization_id', row\.organization_id\)\.in\('status', \['waiting', 'sent'\]\)/);
        expect(service).toContain("Date.parse(row.expires_at) < now");
        // The page never shows the full name.
        expect(service).toContain('patientFirstName: firstName(');
    });

    it('runs with the daily scheduler and appears on Hoje, the record, Indicadores and Configurações', () => {
        expect(read('src/app/api/cron/appointment-reminders/route.ts')).toContain('PatientSurveyService.runAll()');
        expect(read('src/components/today/TodayView.tsx')).toContain('<SurveyTodayPanel />');
        expect(read('src/components/leads/LeadDrawer.tsx')).toContain('<PatientSurveys leadId={lead.id} />');
        expect(read('src/components/reports/ReportsTabs.tsx')).toContain('/leads/indicadores/satisfacao');
        expect(read('src/app/(dashboard)/settings/client-page.tsx')).toContain('<PatientSurveySettings');
    });
});

describe('Pesquisa de satisfação: paciente em risco', () => {
    it('adds low ratings to "Pacientes em risco" on Hoje, for administrators only', () => {
        const hoje = read('src/app/(dashboard)/hoje/actions.ts');
        expect(hoje).toContain('PatientSurveyService.lowScoreLeadIds(');
        expect(hoje).toMatch(/const low = admin \?/);
    });
});
