import DashboardShell from '@/components/layout/DashboardShell';
import { VocabularyProvider } from '@/components/providers/VocabularyProvider';
import { DEFAULT_VOCABULARY } from '@/config/vocabulary';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { getOrganizationVocabulary } from './settings/actions';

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

    return (
        <VocabularyProvider vocabulary={vocabulary}>
            <DashboardShell layout={shell.workspace.layout} brand={shell.brand} receptionMenu={shell.workspace.receptionMenu} professionalOnly={shell.professionalOnly}>
                {children}
            </DashboardShell>
        </VocabularyProvider>
    );
}
