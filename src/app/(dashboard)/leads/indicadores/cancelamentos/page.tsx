import { ReportsTabs } from '@/components/reports/ReportsTabs';
import { redirect } from 'next/navigation';
import { getAttendanceReport } from '../../actions';
import { AttendanceReport } from '@/components/leads/AttendanceReport';

export const metadata = {
    title: 'Cancelamentos e faltas',
};

/** Administrators only: it compares professionals and shows what patients said. */
export default async function AttendanceIndicatorsPage() {
    let report;
    try {
        report = await getAttendanceReport('90');
    } catch {
        redirect('/leads/indicadores');
    }
    return <div className="space-y-4"><ReportsTabs /><AttendanceReport initial={report} /></div>;
}
