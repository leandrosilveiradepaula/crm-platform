import { Suspense } from 'react';
import { getJourneyBoardContext, getLeadFunnel, getLeadInterestOptions, getLeadMembers, getLeads } from './actions';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { DEFAULT_LEAD_FUNNEL } from '@/config/lead-funnel';
import { LeadsClientPage } from './client-page';

export async function generateMetadata() {
    const shell = await loadWorkspaceShell();
    return { title: shell.workspace.layout === 'care' ? 'Jornada' : 'Leads' };
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ lead?: string | string[]; novo?: string | string[] }> }) {
    const params = await searchParams;
    const requested = params.lead;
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
            <LeadsClientPage initialLeads={leads} funnel={funnel} members={members} initialLeadId={typeof requested === 'string' ? requested : undefined} board={board} interestOptions={interestOptions} openNewForm={params.novo === '1'} />
        </Suspense>
    );
}
