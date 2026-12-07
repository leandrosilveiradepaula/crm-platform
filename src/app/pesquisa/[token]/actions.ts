'use server';

import { PatientSurveyService } from '@/services/PatientSurveyService';
import { SURVEY_TOKEN } from '@/config/patient-survey';

/**
 * The patient's survey page has no session: the random token in the link is
 * the only key, and it opens one survey. Each survey takes one answer.
 */
export async function submitPatientSurvey(token: string, answers: unknown): Promise<{ ok: true; thanks: string } | { ok: false; message: string }> {
    if (typeof token !== 'string' || !SURVEY_TOKEN.test(token)) return { ok: false, message: 'Pesquisa não encontrada.' };
    try {
        return await PatientSurveyService.submit(token, answers);
    } catch {
        return { ok: false, message: 'Não foi possível registrar sua resposta. Tente de novo.' };
    }
}

export async function optOutOfPatientSurveys(token: string): Promise<boolean> {
    if (typeof token !== 'string' || !SURVEY_TOKEN.test(token)) return false;
    return PatientSurveyService.optOutByToken(token).catch(() => false);
}
