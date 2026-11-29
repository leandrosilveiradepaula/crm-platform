import DashboardShell from '@/components/layout/DashboardShell';
import { VocabularyProvider } from '@/components/providers/VocabularyProvider';
import { DEFAULT_VOCABULARY } from '@/config/vocabulary';
import { getOrganizationVocabulary } from './settings/actions';

export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode
}) {
    // Unauthenticated requests are redirected by middleware; any failure here
    // falls back to the neutral vocabulary instead of breaking the shell.
    const vocabulary = await getOrganizationVocabulary().catch(() => DEFAULT_VOCABULARY);

    return (
        <VocabularyProvider vocabulary={vocabulary}>
            <DashboardShell>
                {children}
            </DashboardShell>
        </VocabularyProvider>
    );
}
