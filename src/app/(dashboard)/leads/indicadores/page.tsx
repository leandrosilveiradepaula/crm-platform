import { getLeadJourneyReport } from '../actions';
import { LeadJourneyReport } from '@/components/leads/LeadJourneyReport';

export const metadata = {
    title: 'Indicadores de leads | CRM Next Gen',
};

export default async function LeadIndicatorsPage() {
    const report = await getLeadJourneyReport('90');
    return <LeadJourneyReport initial={report} />;
}
