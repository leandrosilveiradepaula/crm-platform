'use client';

import { useEffect, useState } from 'react';
import { searchPeople, type PersonSearchResult } from '@/app/(dashboard)/leads/actions';
import { SchedulingSheet } from '@/components/inbox/SchedulingSheet';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { FreeWindow } from '@/config/agenda';

export function AgendaBooking({ slot, onClose, onChanged }: { slot: FreeWindow; onClose: () => void; onChanged: () => void }) {
    const [query, setQuery] = useState('');
    const [people, setPeople] = useState<PersonSearchResult[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(false);
    const [person, setPerson] = useState<PersonSearchResult | null>(null);

    useEffect(() => {
        const term = query.trim();
        if (term.length < 2) return;
        let current = true;
        const timer = window.setTimeout(() => {
            searchPeople(term).then((found) => { if (current) setPeople(found); })
                .catch(() => { if (current) { setPeople([]); setError(true); } })
                .finally(() => { if (current) setLoading(false); });
        }, 300);
        return () => { current = false; window.clearTimeout(timer); };
    }, [query]);

    if (person) return <SchedulingSheet open onOpenChange={(open) => { if (!open) onClose(); }}
        target={{ leadId: person.id }} contactName={person.name}
        preferredSlot={{ professionalId: slot.professionalId, start: slot.start }} onChanged={onChanged} />;

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Agendar horário</DialogTitle>
                    <DialogDescription>Escolha a pessoa para continuar o agendamento.</DialogDescription>
                </DialogHeader>
                <Input aria-label="Buscar pessoa por nome ou telefone" placeholder="Nome ou telefone" value={query} onChange={(event) => {
                    const value = event.target.value;
                    setQuery(value); setPeople([]); setError(false); setLoading(value.trim().length >= 2);
                }} autoFocus />
                {loading && <p role="status" className="ds-type-label text-muted-foreground">Buscando...</p>}
                {error && <p role="alert" className="ds-type-label text-destructive">Não foi possível buscar. Tente novamente.</p>}
                {!loading && !error && query.trim().length >= 2 && people.length === 0 && <p className="ds-type-label text-muted-foreground">Nenhuma pessoa encontrada.</p>}
                <ul className="max-h-72 space-y-1 overflow-y-auto">
                    {people.map((item) => <li key={item.id}><Button type="button" variant="ghost" className="h-auto w-full justify-start whitespace-normal py-2 text-left" onClick={() => setPerson(item)}>
                        <span>{item.name}{item.phone ? ` · ${item.phone}` : ''}</span>
                    </Button></li>)}
                </ul>
            </DialogContent>
        </Dialog>
    );
}
