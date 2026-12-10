'use client';

import { useState } from 'react';
import { Ban, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BLOCK_REASON_LIMITS, DEFAULT_BLOCK_REASONS } from '@/config/scheduling';

/**
 * Configurações → Agenda → Horários: the reasons a professional picks when
 * closing time in "Minha agenda". Saved with the rest of the agenda.
 */
export function BlockReasonsEditor({ reasons, onChange, disabled }: { reasons: string[]; onChange: (reasons: string[]) => void; disabled?: boolean }) {
    const [draft, setDraft] = useState('');
    const add = () => {
        const value = draft.replace(/\s+/g, ' ').trim().slice(0, BLOCK_REASON_LIMITS.reason);
        if (!value || reasons.some((item) => item.toLocaleLowerCase('pt-BR') === value.toLocaleLowerCase('pt-BR')) || reasons.length >= BLOCK_REASON_LIMITS.reasons) { setDraft(''); return; }
        onChange([...reasons, value]);
        setDraft('');
    };
    return (
        <section aria-labelledby="scheduling-block-reasons-title" className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
            <header className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><Ban aria-hidden="true" className="h-4 w-4" /></span>
                <div className="min-w-0">
                    <h3 id="scheduling-block-reasons-title" className="ds-type-body font-semibold text-foreground">Motivos para fechar horário</h3>
                    <p className="text-metadata-ui text-muted-foreground">O profissional escolhe um deles em Minha agenda → Fechar horário (é opcional). A recepção vê o motivo; a anotação dele fica só para ele.</p>
                </div>
            </header>
            <ul className="space-y-2">
                {reasons.map((reason, index) => (
                    <li key={index} className="flex items-center gap-2">
                        <Input aria-label={`Motivo ${index + 1}`} value={reason} maxLength={BLOCK_REASON_LIMITS.reason} disabled={disabled}
                            onChange={(event) => onChange(reasons.map((item, at) => at === index ? event.target.value : item))} />
                        <Button type="button" variant="ghost" size="icon" aria-label={`Apagar ${reason || 'motivo'}`} disabled={disabled}
                            onClick={() => onChange(reasons.filter((_, at) => at !== index))}>
                            <Trash2 className="h-4 w-4" />
                        </Button>
                    </li>
                ))}
                {reasons.length === 0 && <li className="text-metadata-ui text-muted-foreground">Sem motivos: o profissional fecha o horário sem escolher motivo.</li>}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
                <Input aria-label="Novo motivo" placeholder="Novo motivo" value={draft} maxLength={BLOCK_REASON_LIMITS.reason} disabled={disabled || reasons.length >= BLOCK_REASON_LIMITS.reasons}
                    className="min-w-0 flex-1" onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
                <Button type="button" variant="outline" disabled={disabled || !draft.trim()} onClick={add}><Plus className="h-4 w-4" /> Adicionar</Button>
                <Button type="button" variant="ghost" disabled={disabled} onClick={() => onChange([...DEFAULT_BLOCK_REASONS])}>Voltar ao padrão</Button>
            </div>
        </section>
    );
}
