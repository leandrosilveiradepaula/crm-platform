import { ReportsTabs } from '@/components/reports/ReportsTabs';
import { getLeadJourneyReport } from '../actions';
import { LeadJourneyReport } from '@/components/leads/LeadJourneyReport';

export const metadata = {
    title: 'Indicadores',
};

export default async function LeadIndicatorsPage() {
    const report = await getLeadJourneyReport('90');
    return <div className="space-y-4"><ReportsTabs /><LeadJourneyReport initial={report} /></div>;
}
