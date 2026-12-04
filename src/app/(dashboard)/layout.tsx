import DashboardShell from '@/components/layout/DashboardShell';
import { VocabularyProvider } from '@/components/providers/VocabularyProvider';
import { DEFAULT_VOCABULARY } from '@/config/vocabulary';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { getOrganizationVocabulary } from './settings/actions';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

/** The only screen of a role confined to its own agenda (Terapeuta). */
const OWN_AGENDA_PATH = '/minha-agenda';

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

    return (
        <VocabularyProvider vocabulary={vocabulary}>
            <DashboardShell layout={shell.workspace.layout} brand={shell.brand} receptionMenu={shell.workspace.receptionMenu} professionalOnly={shell.professionalOnly}>
                {children}
            </DashboardShell>
        </VocabularyProvider>
    );
}
