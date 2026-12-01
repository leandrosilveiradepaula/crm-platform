import { PageHeader } from '@/components/layout/PageHeader';
import { AgendaView } from '@/components/agenda/AgendaView';
import { getAgendaWeek } from './actions';

export const metadata = {
    title: 'Agenda',
};

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ semana?: string | string[] }> }) {
    const requested = (await searchParams).semana;
    const week = await getAgendaWeek(typeof requested === 'string' ? requested : null)
        .catch((error: unknown) => (error instanceof Error && error.message.startsWith('Forbidden') ? 'forbidden' as const : 'unavailable' as const));

    return (
        <div className="flex-1 space-y-4 pb-10">
            {typeof week === 'object' ? (
                <AgendaView week={week} />
            ) : (
                <>
                    <PageHeader title="Agenda" />
                    <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-6 ds-type-body text-muted-foreground">
                        {week === 'forbidden'
                            ? 'Seu perfil não tem acesso à agenda. Fale com um administrador da organização.'
                            : 'Não foi possível carregar a agenda agora. Tente de novo em instantes.'}
                    </p>
                </>
            )}
        </div>
    );
}
