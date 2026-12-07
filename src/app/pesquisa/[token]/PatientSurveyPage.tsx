'use client';

import { SurveyForm, type SurveyFormView } from '@/components/survey/SurveyForm';
import { optOutOfPatientSurveys, submitPatientSurvey } from './actions';

export function PatientSurveyPage({ token, view }: { token: string; view: SurveyFormView }) {
    return (
        <>
            <h1 className="sr-only">Pesquisa de satisfação</h1>
            <SurveyForm
                view={view}
                onSubmit={(answers) => submitPatientSurvey(token, answers)}
                onOptOut={() => optOutOfPatientSurveys(token)}
            />
        </>
    );
}
