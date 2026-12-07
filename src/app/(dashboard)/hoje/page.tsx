import { redirect } from 'next/navigation';
import { TodayView } from '@/components/today/TodayView';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { getTodayOverview } from './actions';

export const metadata = {
    title: 'Hoje',
};

export default async function TodayPage() {
    // A psychologist who only attends patients starts on their own day.
    const shell = await loadWorkspaceShell();
    if (shell.ownAgendaOnly || (shell.workspace.layout === 'care' && shell.professionalOnly)) redirect('/minha-agenda');
    const overview = await getTodayOverview().catch((error: unknown) =>
        error instanceof Error && error.message.startsWith('Forbidden') ? 'forbidden' as const : 'unavailable' as const);

    if (typeof overview === 'string') {
        return (
            <p role="status" className="mt-6 rounded-[var(--radius-panel)] border border-border bg-card p-6 ds-type-body text-muted-foreground">
                {overview === 'forbidden'
                    ? 'Seu perfil não tem acesso ao resumo do dia. Fale com um administrador da organização.'
                    : 'Não foi possível carregar o resumo do dia agora. Tente de novo em instantes.'}
            </p>
        );
    }
    return <TodayView overview={overview} />;
}
