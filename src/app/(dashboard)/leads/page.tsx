import { Suspense } from 'react';
import { getLeadFunnel, getLeads } from './actions';
import { DEFAULT_LEAD_FUNNEL } from '@/config/lead-funnel';
import { LeadsClientPage } from './client-page';

export const metadata = {
    title: 'Leads | CRM Next Gen',
};

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ lead?: string | string[] }> }) {
    const requested = (await searchParams).lead;
    const [leads, funnel] = await Promise.all([
        getLeads(),
        getLeadFunnel().catch(() => DEFAULT_LEAD_FUNNEL),
    ]);

    return (
        <Suspense fallback={<div className="text-white p-8">Carregando leads...</div>}>
            <LeadsClientPage initialLeads={leads} funnel={funnel} initialLeadId={typeof requested === 'string' ? requested : undefined} />
        </Suspense>
    );
}
