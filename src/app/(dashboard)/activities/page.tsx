import { ActivitiesClientPage } from './client-page';
import { loadWorkspaceShell } from '@/lib/workspace-shell';

export async function generateMetadata() {
    const shell = await loadWorkspaceShell();
    return { title: shell.workspace.layout === 'care' ? 'Tarefas' : 'Atividades' };
}

export default function ActivitiesPage() {
    return <ActivitiesClientPage />;
}
