import { Suspense } from 'react';
import { getJourneyBoardContext, getLeadFunnel, getLeadInterestOptions, getLeadMembers, getLeads } from './actions';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { DEFAULT_LEAD_FUNNEL } from '@/config/lead-funnel';
import { LeadsClientPage } from './client-page';

export const metadata = {
    title: 'Leads | CRM Next Gen',
};

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ lead?: string | string[] }> }) {
    const requested = (await searchParams).lead;
    const [leads, funnel, members, shell, interestOptions] = await Promise.all([
        getLeads(),
        getLeadFunnel().catch(() => DEFAULT_LEAD_FUNNEL),
        getLeadMembers().catch(() => []),
        loadWorkspaceShell(),
        getLeadInterestOptions().catch(() => []),
    ]);
    // The care layout shows the journey board (phases, next step, exits apart).
    const board = shell.workspace.layout === 'care' ? await getJourneyBoardContext().catch(() => null) : null;

    return (
        <Suspense fallback={<div className="p-8 text-muted-foreground">Carregando...</div>}>
            <LeadsClientPage initialLeads={leads} funnel={funnel} members={members} initialLeadId={typeof requested === 'string' ? requested : undefined} board={board} interestOptions={interestOptions} />
        </Suspense>
    );
}
