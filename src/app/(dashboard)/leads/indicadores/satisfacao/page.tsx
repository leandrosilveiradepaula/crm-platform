import { getSurveyReport } from '../../survey-actions';
import { SatisfactionReport } from '@/components/leads/SatisfactionReport';

export const metadata = {
    title: 'Satisfação',
};

export default async function SatisfactionPage() {
    const report = await getSurveyReport('90').catch(() => null);
    if (!report) {
        return (
            <p role="status" className="mt-6 rounded-[var(--radius-panel)] border border-border bg-card p-6 ds-type-body text-muted-foreground">
                Seu perfil não tem acesso à pesquisa de satisfação, ou ela não pôde ser carregada agora.
            </p>
        );
    }
    return <SatisfactionReport initial={report} />;
}
