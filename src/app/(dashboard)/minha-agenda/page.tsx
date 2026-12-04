import { MyAgendaView } from '@/components/agenda/MyAgendaView';
import { getMyAgendaDay } from './actions';

export const metadata = {
    title: 'Minha agenda',
};

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : null);

export default async function MyAgendaPage({ searchParams }: { searchParams: Promise<{ dia?: string | string[]; profissional?: string | string[] }> }) {
    const params = await searchParams;
    const day = await getMyAgendaDay(one(params.dia), one(params.profissional)).catch(() => null);

    return (
        <div className="flex-1 pb-10">
            {day ? (
                <MyAgendaView day={day} />
            ) : (
                <p role="status" className="mx-auto max-w-xl rounded-[var(--radius-panel)] border border-border bg-card p-6 ds-type-body text-muted-foreground">
                    Não foi possível abrir a agenda agora. Tente de novo em instantes.
                </p>
            )}
        </div>
    );
}
