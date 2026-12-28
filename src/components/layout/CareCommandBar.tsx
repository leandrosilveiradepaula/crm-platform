'use client';

import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowRight, Loader2, Plus, User } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useDialogBackgroundInert } from '@/components/ui/useDialogBackgroundInert';
import { CARE_SEARCH_EXTRAS, WORKSPACE_NAVIGATION, roleSeesNavItem } from '@/config/workspace';
import { useAuth } from '@/hooks/useAuth';
import { searchPeople, type PersonSearchResult } from '@/app/(dashboard)/leads/actions';
import './CommandPalette.css';

/** Opens the "Novo contato" form on the journey screen when it is already open. */
export const NEW_PERSON_EVENT = 'crm:new-person';

interface CareCommandBarProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

/**
 * Header search of the care layout: people in the journey by name or phone,
 * a new contact, and the layout's own destinations. No sales data is loaded.
 */
export function CareCommandBar({ open, onOpenChange }: CareCommandBarProps) {
    useDialogBackgroundInert(open);
    const router = useRouter();
    const pathname = usePathname();
    const { profile } = useAuth();
    const [search, setSearch] = useState('');
    const [people, setPeople] = useState<PersonSearchResult[]>([]);
    const [searching, setSearching] = useState(false);

    useEffect(() => {
        if (!open) { setSearch(''); setPeople([]); }
    }, [open]);

    useEffect(() => {
        const term = search.trim();
        if (term.length < 2) { setPeople([]); return; }
        let current = true;
        const timer = setTimeout(async () => {
            setSearching(true);
            const found = await searchPeople(term).catch(() => []);
            if (current) { setPeople(found); setSearching(false); }
        }, 300);
        return () => { current = false; clearTimeout(timer); };
    }, [search]);

    const go = (href: string) => { onOpenChange(false); router.push(href); };
    const newPerson = () => {
        onOpenChange(false);
        if (pathname === '/leads') window.dispatchEvent(new Event(NEW_PERSON_EVENT));
        else router.push('/leads?novo=1');
    };
    // Same rule as the menu: a role is not offered a screen it cannot open.
    const destinations = [...WORKSPACE_NAVIGATION.care.sections.flatMap(section => section.items), ...CARE_SEARCH_EXTRAS].filter(item => roleSeesNavItem(profile?.role, item));
    const term = search.trim().toLocaleLowerCase('pt-BR');
    const matchingDestinations = term ? destinations.filter(item => item.label.toLocaleLowerCase('pt-BR').includes(term)) : destinations;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                showCloseButton={false}
                className="w-full max-w-[var(--ds-command-max-width)] max-h-[90dvh] overflow-hidden rounded-[var(--radius-panel)] border border-border bg-popover p-0 text-popover-foreground shadow-overlay-ui"
            >
                <DialogTitle className="sr-only">Buscar pessoas e telas</DialogTitle>
                <DialogDescription className="sr-only">Busque uma pessoa pelo nome ou telefone, cadastre um contato ou vá para outra tela.</DialogDescription>
                <Command className="command-palette" shouldFilter={false}>
                    <div className="command-palette-wrapper">
                        <Command.Input
                            placeholder="Nome, telefone ou CPF da pessoa..."
                            value={search}
                            onValueChange={setSearch}
                            className="command-input"
                            aria-label="Buscar pessoa pelo nome, telefone ou CPF"
                            autoFocus
                        />
                        <Command.List className="command-list">
                            <Command.Empty className="command-empty">
                                {searching ? (
                                    <span className="flex items-center justify-center gap-2 py-4 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Buscando...</span>
                                ) : 'Ninguém encontrado com esse nome ou telefone.'}
                            </Command.Empty>

                            {people.length > 0 && (
                                <Command.Group heading="Pessoas" className="command-group">
                                    {people.map(person => (
                                        <Command.Item key={person.id} value={`person-${person.id}`} onSelect={() => go(`/leads?lead=${encodeURIComponent(person.id)}`)} className="command-item">
                                            <User className="command-icon text-primary" />
                                            <div className="flex-1">
                                                <div className="font-semibold">{person.name}</div>
                                                {person.phone && <div className="text-metadata-ui text-muted-foreground">{person.phone}</div>}
                                            </div>
                                        </Command.Item>
                                    ))}
                                </Command.Group>
                            )}

                            {!term && (
                                <Command.Group heading="Ações rápidas" className="command-group">
                                    <Command.Item value="new-person" onSelect={newPerson} className="command-item">
                                        <Plus className="command-icon text-success-readable" />
                                        <span>Novo contato</span>
                                    </Command.Item>
                                </Command.Group>
                            )}

                            {matchingDestinations.length > 0 && (
                                <Command.Group heading="Ir para" className="command-group">
                                    {matchingDestinations.map(item => (
                                        <Command.Item key={item.href} value={`nav-${item.href}`} onSelect={() => go(item.href)} className="command-item">
                                            <ArrowRight className="command-icon" />
                                            <span>{item.label}</span>
                                        </Command.Item>
                                    ))}
                                </Command.Group>
                            )}
                        </Command.List>
                    </div>
                </Command>
            </DialogContent>
        </Dialog>
    );
}
