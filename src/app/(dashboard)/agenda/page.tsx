import { PageHeader } from '@/components/layout/PageHeader';
import { AgendaView } from '@/components/agenda/AgendaView';
import { AgendaMonthView } from '@/components/agenda/AgendaMonthView';
import { PlanPendingPanel } from '@/components/agenda/PlanPendingPanel';
import { parseAgendaDate } from '@/config/agenda';
import { getAgendaMonth, getAgendaWeek } from './actions';

export const metadata = {
    title: 'Agenda',
};

type Search = { semana?: string | string[]; mes?: string | string[]; dia?: string | string[]; ver?: string | string[] };
const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : null;
const failure = (error: unknown) => (error instanceof Error && error.message.startsWith('Forbidden') ? 'forbidden' as const : 'unavailable' as const);

export default async function AgendaPage({ searchParams }: { searchParams: Promise<Search> }) {
    const params = await searchParams;
    const requestedMonth = one(params.mes);
    // Month view: ?mes=YYYY-MM. Day and week: ?semana=any date of the week, &dia=the day open, &ver=semana.
    const month = requestedMonth !== null ? await getAgendaMonth(requestedMonth).catch(failure) : null;
    const showMonth = typeof month === 'object' && month !== null && month.settings.provider !== 'none';
    const week = showMonth ? null : typeof month === 'string' ? month : await getAgendaWeek(one(params.semana)).catch(failure);
    const day = one(params.dia);

    return (
        <div className="flex-1 space-y-4 pb-10">
            <PlanPendingPanel />
            {showMonth ? (
                <AgendaMonthView month={month} />
            ) : typeof week === 'object' && week !== null ? (
                <AgendaView week={week} initialView={one(params.ver) === 'semana' ? 'week' : 'day'} initialDay={parseAgendaDate(day) ? day : null} />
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
