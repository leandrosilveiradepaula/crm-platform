import DashboardShell from '@/components/layout/DashboardShell';
import { VocabularyProvider } from '@/components/providers/VocabularyProvider';
import { DEFAULT_VOCABULARY } from '@/config/vocabulary';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { WORKSPACE_NAVIGATION, isTurnedAwayInCare } from '@/config/workspace';
import { getOrganizationVocabulary } from './settings/actions';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

/** The only screen of a role confined to its own agenda (Terapeuta). */
const OWN_AGENDA_PATH = '/minha-agenda';
const BILLING_PATHS = ['/financeiro', '/financeiro/revisao', '/financeiro/saldos', '/financeiro/recebimentos', '/financeiro/conciliacao', '/financeiro/comprovantes', '/financeiro/convenios', '/financeiro/repasses'];

export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode
}) {
    // Unauthenticated requests are redirected by middleware; any failure here
    // falls back to the neutral vocabulary and the default layout instead of
    // breaking the shell.
    const [vocabulary, shell] = await Promise.all([
        getOrganizationVocabulary().catch(() => DEFAULT_VOCABULARY),
        loadWorkspaceShell(),
    ]);
    if (shell.ownAgendaOnly) {
        const pathname = (await headers()).get('X-Crm-Pathname') || '';
        if (pathname !== OWN_AGENDA_PATH && !pathname.startsWith(OWN_AGENDA_PATH + '/')) redirect(OWN_AGENDA_PATH);
    }
    if (shell.billingOnly) {
        const pathname = (await headers()).get('X-Crm-Pathname') || '';
        if (!BILLING_PATHS.includes(pathname)) redirect(BILLING_PATHS[0]);
    }
    // The clinic layout has no commercial screens: a bookmarked address goes home instead of opening an empty module.
    if (shell.workspace.layout === 'care') {
        const pathname = (await headers()).get('X-Crm-Pathname') || '';
        if (isTurnedAwayInCare(pathname)) redirect(WORKSPACE_NAVIGATION.care.home);
    }

    return (
        <VocabularyProvider vocabulary={vocabulary}>
            <DashboardShell layout={shell.billingOnly ? 'care' : shell.workspace.layout} brand={shell.brand} receptionMenu={shell.workspace.receptionMenu} professionalOnly={shell.professionalOnly} billingOnly={shell.billingOnly}>
                {children}
            </DashboardShell>
        </VocabularyProvider>
    );
}
