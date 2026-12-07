import React from 'react';
import { CalendarDays } from 'lucide-react';

interface ProfessionalSelectProps {
    id: string;
    value: string;
    onChange: (professionalId: string) => void;
    professionals: Array<{ id: string; name: string }>;
    /** Terapeuta: without a professional "Minha agenda" stays empty. */
    required?: boolean;
    /** Who each professional is linked to now (professional id → name), to warn before moving a link. */
    linkedNames?: Record<string, string>;
}

/** Which professional of the Agenda (Configurações → Agenda) this person is. */
export function ProfessionalSelect({ id, value, onChange, professionals, required = false, linkedNames = {} }: ProfessionalSelectProps) {
    const movingFrom = value ? linkedNames[value] : undefined;
    return (
        <div className="space-y-2">
            <label htmlFor={id} className="flex items-center gap-2 font-bold text-muted-foreground text-body-ui">
                <CalendarDays className="h-4 w-4" aria-hidden="true" /> Profissional da agenda{required ? '' : ' (opcional)'}
            </label>
            {professionals.length === 0 ? (
                <p className="rounded-[var(--radius-control)] border border-warning/30 bg-warning/10 p-3 text-foreground text-metadata-ui">
                    Ainda não há profissionais em Configurações → Agenda. Cadastre lá e depois volte aqui para ligar esta pessoa à agenda dela.
                </p>
            ) : (
                <>
                    <select
                        id={id}
                        value={value}
                        onChange={(event) => onChange(event.target.value)}
                        className="h-11 w-full rounded-[var(--radius-panel)] border border-border bg-background px-3 text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/40 text-body-ui"
                    >
                        <option value="">{required ? 'Escolha o profissional' : 'Não atende como profissional'}</option>
                        {professionals.map((item) => (
                            <option key={item.id} value={item.id}>{item.name}{linkedNames[item.id] ? ` (hoje ligado a ${linkedNames[item.id]})` : ''}</option>
                        ))}
                    </select>
                    <p className="text-muted-foreground text-metadata-ui">
                        {movingFrom
                            ? `Este profissional sai de ${movingFrom} e passa para esta pessoa.`
                            : 'A pessoa vê a agenda deste profissional em “Minha agenda” e as próprias anotações de atendimento.'}
                    </p>
                </>
            )}
        </div>
    );
}
