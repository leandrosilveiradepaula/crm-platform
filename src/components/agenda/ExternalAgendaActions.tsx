import { Button } from '@/components/ui/button';

/** Clínica Total remains read-only: show the intended actions without implying a write occurred. */
export function ExternalAgendaActions({ canManage }: { canManage: boolean }) {
    return (
        <div className="space-y-2">
            <div role="group" aria-label="Ações do atendimento" className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled>Veio</Button>
                <Button type="button" size="sm" variant="outline" disabled>Faltou</Button>
                {canManage && <Button type="button" size="sm" variant="outline" disabled>Remarcar</Button>}
                {canManage && <Button type="button" size="sm" variant="outline" disabled>Cancelar</Button>}
            </div>
            <p className="ds-type-label text-muted-foreground">Disponíveis na agenda do CRM. Este horário é do Clínica Total.</p>
        </div>
    );
}

export function ExternalAgendaBooking() {
    return (
        <div className="mt-2 space-y-1">
            <Button type="button" size="sm" disabled>Agendar neste horário</Button>
            <p className="ds-type-label text-muted-foreground">Disponível na agenda do CRM. Esta vaga é do Clínica Total.</p>
        </div>
    );
}
