import type { Metadata } from 'next';
import { CheckCircle2, Clock, SearchX } from 'lucide-react';
import { PatientSurveyService } from '@/services/PatientSurveyService';
import { SURVEY_TOKEN } from '@/config/patient-survey';
import { SurveyFrame } from '@/components/survey/SurveyForm';
import { PatientSurveyPage } from './PatientSurveyPage';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
    title: 'Pesquisa de satisfação',
    // A private link: keep it out of search engines and do not leak it in referrers.
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
};

export default async function PatientSurveyRoute({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const view = SURVEY_TOKEN.test(token) ? await PatientSurveyService.page(token).catch(() => null) : null;

    if (!view || view.status === 'missing') {
        return (
            <SurveyFrame clinic="" logoUrl={null}>
                <Message icon={<SearchX aria-hidden="true" className="mx-auto size-10 text-muted-foreground" />} title="Pesquisa não encontrada" text="Confira se o link está completo." />
            </SurveyFrame>
        );
    }
    if (view.status === 'answered') {
        return (
            <SurveyFrame clinic={view.clinic} logoUrl={view.logoUrl}>
                <Message icon={<CheckCircle2 aria-hidden="true" className="mx-auto size-10 text-success-readable" />} title="Esta pesquisa já foi respondida" text={view.thanks} />
            </SurveyFrame>
        );
    }
    if (view.status === 'expired') {
        return (
            <SurveyFrame clinic={view.clinic} logoUrl={view.logoUrl}>
                <Message icon={<Clock aria-hidden="true" className="mx-auto size-10 text-muted-foreground" />} title="O prazo desta pesquisa terminou" text="Obrigado pelo interesse. Se quiser falar com a clínica, responda pelo WhatsApp." />
            </SurveyFrame>
        );
    }
    return (
        <SurveyFrame clinic={view.clinic} logoUrl={view.logoUrl}>
            <PatientSurveyPage token={token} view={view} />
        </SurveyFrame>
    );
}

function Message({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
    return (
        <div className="space-y-3 py-6 text-center">
            {icon}
            <h1 className="ds-type-section-title font-semibold text-foreground">{title}</h1>
            <p className="ds-type-body text-muted-foreground">{text}</p>
        </div>
    );
}
