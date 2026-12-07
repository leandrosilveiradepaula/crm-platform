'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { PatientSurveyService, type LeadSurveyView, type SurveyAlertItem, type SurveyTodayItem } from '@/services/PatientSurveyService';
import {
    SURVEY_MIN_GROUP_ANSWERS, SURVEY_REPORT_PERIODS, isSurveyReportPeriod, teamReportOf,
    type SurveyReport, type SurveyReportPeriod, type SurveyTeamReport,
} from '../../../config/patient-survey';

/**
 * Pesquisa de satisfação for the team. Administrators see answers, names,
 * comments and the comparison between professionals; the rest of the team
 * (leads:edit) sees only the waiting sends and the averages of the questions
 * marked for the team. Professionals see nothing here.
 */

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

async function isAdmin(): Promise<{ userId: string; organizationId: string } | null> {
    try { return await requirePermission('settings:manage_organization'); } catch { return null; }
}

export type SurveyReportResult =
    | { kind: 'admin'; period: SurveyReportPeriod; enabled: boolean; report: SurveyReport; timeZone: string; minGroupAnswers: number; aiSummary: boolean; summaries: Array<{ month: string; summary: string; comments: number; generatedAt: string }> }
    | { kind: 'team'; period: SurveyReportPeriod; enabled: boolean; report: SurveyTeamReport };

export async function getSurveyReport(period: unknown = '90'): Promise<SurveyReportResult> {
    const key: SurveyReportPeriod = isSurveyReportPeriod(period) ? period : '90';
    const days = SURVEY_REPORT_PERIODS.find((item) => item.key === key)?.days ?? 90;
    const admin = await isAdmin();
    if (admin) {
        const [{ report, settings, timeZone }, summaries] = await Promise.all([
            PatientSurveyService.report(admin.organizationId, days),
            PatientSurveyService.summaries(admin.organizationId),
        ]);
        return { kind: 'admin', period: key, enabled: settings.enabled, report, timeZone, minGroupAnswers: SURVEY_MIN_GROUP_ANSWERS, aiSummary: settings.aiSummary, summaries };
    }
    const { organizationId } = await requirePermission('leads:edit');
    const { report, settings } = await PatientSurveyService.report(organizationId, days);
    return { kind: 'team', period: key, enabled: settings.enabled, report: teamReportOf(report) };
}

/** "Gerar resumo": the AI summarizes one month's comments (administrators). */
export async function summarizeSurveyMonth(month: string): Promise<{ success: true; summary: string; comments: number } | { success: false; error: string }> {
    const { organizationId, userId } = await requireAuditedAdminAction('patient_survey.summary');
    const result = await PatientSurveyService.summarize(organizationId, month, userId).catch(() => ({ ok: false as const, message: 'Não foi possível gerar o resumo agora.' }));
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/leads/indicadores/satisfacao');
    return { success: true, summary: result.summary, comments: result.comments };
}

export interface SurveyTodayResult {
    waiting: SurveyTodayItem[];
    /** null when the viewer is not an administrator (alerts are theirs). */
    alerts: SurveyAlertItem[] | null;
}

/** The survey block of "Hoje": sends waiting for the team, and low ratings for administrators. */
export async function getSurveyToday(): Promise<SurveyTodayResult> {
    const { organizationId } = await requirePermission('leads:edit');
    const admin = await isAdmin();
    const [waiting, alerts] = await Promise.all([
        PatientSurveyService.waitingForTeam(organizationId).catch(() => []),
        admin ? PatientSurveyService.openAlerts(organizationId).catch(() => []) : Promise.resolve(null),
    ]);
    return { waiting, alerts };
}

export async function retrySurvey(surveyId: string): Promise<{ success: true; sent: boolean; note: string | null } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(surveyId)) return { success: false, error: 'Pesquisa inválida.' };
    const result = await PatientSurveyService.retry(organizationId, surveyId).catch(() => ({ ok: false as const, message: 'Não foi possível enviar agora.' }));
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/hoje');
    return { success: true, sent: result.sent, note: result.note };
}

export async function getSurveyLink(surveyId: string): Promise<{ success: true; link: string } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(surveyId)) return { success: false, error: 'Pesquisa inválida.' };
    const link = await PatientSurveyService.linkOf(organizationId, surveyId).catch(() => null);
    return link ? { success: true, link } : { success: false, error: 'Esta pesquisa não está mais aberta.' };
}

export async function dismissSurvey(surveyId: string): Promise<{ success: boolean }> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(surveyId)) return { success: false };
    const success = await PatientSurveyService.dismiss(organizationId, surveyId).catch(() => false);
    if (success) revalidatePath('/hoje');
    return { success };
}

/** The administrator called the patient after a low rating. */
export async function handleSurveyAlert(surveyId: string, note: string | null = null): Promise<{ success: boolean }> {
    const { organizationId, userId } = await requirePermission('settings:manage_organization');
    if (!isId(surveyId)) return { success: false };
    const success = await PatientSurveyService.handleAlert(organizationId, surveyId, userId, typeof note === 'string' ? note : null).catch(() => false);
    if (success) { revalidatePath('/hoje'); revalidatePath('/leads/indicadores/satisfacao'); }
    return { success };
}

/** Surveys on the patient's record: administrators only. */
export async function getLeadSurveys(leadId: string): Promise<{ allowed: false } | { allowed: true; surveys: LeadSurveyView[]; optedOut: boolean } | { allowed: true; error: string }> {
    const admin = await isAdmin();
    if (!admin || !isId(leadId)) return { allowed: false };
    try {
        const value = await PatientSurveyService.forLead(admin.organizationId, leadId);
        return { allowed: true, ...value };
    } catch {
        return { allowed: true, error: 'Não foi possível carregar as pesquisas.' };
    }
}

export async function sendLeadSurvey(leadId: string): Promise<{ success: true; sent: boolean; note: string | null } | { success: false; error: string }> {
    const { organizationId, userId } = await requirePermission('settings:manage_organization');
    if (!isId(leadId)) return { success: false, error: 'Paciente inválido.' };
    const result = await PatientSurveyService.sendNow(organizationId, leadId, userId).catch(() => ({ ok: false as const, message: 'Não foi possível enviar a pesquisa agora.' }));
    if (!result.ok) return { success: false, error: result.message };
    revalidatePath('/hoje');
    return { success: true, sent: result.sent, note: result.note };
}

export async function setLeadSurveyOptOut(leadId: string, optedOut: boolean): Promise<{ success: boolean }> {
    const { organizationId, userId } = await requirePermission('settings:manage_organization');
    if (!isId(leadId) || typeof optedOut !== 'boolean') return { success: false };
    const success = await PatientSurveyService.setOptOut(organizationId, leadId, optedOut, 'team', userId).catch(() => false);
    return { success };
}
