'use client';

import { useId, useState } from 'react';
import { Flame, Plus, Snowflake, Thermometer, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { setLeadTags, setLeadTemperature } from '@/app/(dashboard)/leads/actions';
import {
    LEAD_TAG_LIMITS, LEAD_TEMPERATURES, LEAD_TEMPERATURE_HINTS, LEAD_TEMPERATURE_LABELS, addLeadTag, cleanLeadTag, leadTagsOf, removeLeadTag,
    sanitizeLeadTemperature, type LeadTemperature,
} from '@/config/lead-tags';

export const TEMPERATURE_ICON = { hot: Flame, warm: Thermometer, cold: Snowflake } as const;

/** Text and surface of each temperature; readable in both themes. */
export const TEMPERATURE_TONE: Record<LeadTemperature, string> = {
    hot: 'border-destructive/40 bg-destructive/10 text-destructive-readable',
    warm: 'border-warning/50 bg-warning/10 text-warning-readable',
    cold: 'border-primary/30 bg-primary/10 text-primary',
};

export function TemperatureBadge({ temperature, className }: { temperature: unknown; className?: string }) {
    const value = sanitizeLeadTemperature(temperature);
    if (!value) return null;
    const Icon = TEMPERATURE_ICON[value];
    return (
        <span data-slot="lead-temperature" className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ds-type-label font-semibold', TEMPERATURE_TONE[value], className)}>
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />{LEAD_TEMPERATURE_LABELS[value]}
        </span>
    );
}

export function TagChips({ tags, max = 3, className }: { tags: unknown; max?: number; className?: string }) {
    const list = leadTagsOf({ tags });
    if (!list.length) return null;
    const shown = list.slice(0, max);
    return (
        <span className={cn('flex flex-wrap items-center gap-1', className)}>
            {shown.map((tag) => (
                <span key={tag} data-slot="lead-tag" className="rounded-[var(--radius-control)] bg-muted px-1.5 py-0.5 ds-type-label font-medium text-foreground">{tag}</span>
            ))}
            {list.length > shown.length && <span className="ds-type-label text-muted-foreground">+{list.length - shown.length}</span>}
        </span>
    );
}

/** Temperature of the person, chosen in the ficha. A second click clears it. */
export function LeadTemperaturePicker({ leadId, value, disabled, onChanged }: {
    leadId: string; value: unknown; disabled?: boolean; onChanged: (temperature: LeadTemperature | null) => void;
}) {
    const current = sanitizeLeadTemperature(value);
    const [saving, setSaving] = useState(false);
    const choose = async (next: LeadTemperature) => {
        const temperature = current === next ? null : next;
        setSaving(true);
        onChanged(temperature);
        const result = await setLeadTemperature(leadId, temperature).catch(() => ({ success: false, error: 'Não foi possível salvar a temperatura.' }));
        setSaving(false);
        if (!result.success) {
            onChanged(current);
            toast.error('error' in result && result.error ? result.error : 'Não foi possível salvar a temperatura.');
        }
    };
    return (
        <div role="group" aria-label="Temperatura" data-qa-region="lead-temperature" className="flex flex-wrap gap-1.5">
            {LEAD_TEMPERATURES.map((item) => {
                const Icon = TEMPERATURE_ICON[item];
                const active = current === item;
                return (
                    <button key={item} type="button" aria-pressed={active} disabled={disabled || saving} title={LEAD_TEMPERATURE_HINTS[item]} onClick={() => void choose(item)}
                        className={cn('focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1 ds-type-label font-semibold transition-colors disabled:opacity-60',
                            active ? TEMPERATURE_TONE[item] : 'border-border bg-card text-muted-foreground hover:text-foreground')}>
                        <Icon aria-hidden="true" className="size-3.5" />{LEAD_TEMPERATURE_LABELS[item]}
                    </button>
                );
            })}
        </div>
    );
}

/** Tags of the person: remove with the x, add by typing or picking a suggestion. */
export function LeadTagsEditor({ leadId, tags, options, disabled, onChanged }: {
    leadId: string; tags: unknown; options: string[]; disabled?: boolean; onChanged: (tags: string[]) => void;
}) {
    const list = leadTagsOf({ tags });
    const [draft, setDraft] = useState('');
    const [saving, setSaving] = useState(false);
    const listId = useId();
    const save = async (next: string[]) => {
        setSaving(true);
        onChanged(next);
        const result = await setLeadTags(leadId, next).catch(() => ({ success: false, error: 'Não foi possível salvar as etiquetas.' }));
        setSaving(false);
        if (!result.success) {
            onChanged(list);
            toast.error('error' in result && result.error ? result.error : 'Não foi possível salvar as etiquetas.');
        }
    };
    const add = () => {
        const tag = cleanLeadTag(draft);
        if (!tag) return;
        setDraft('');
        if (list.length >= LEAD_TAG_LIMITS.count) { toast.error(`No máximo ${LEAD_TAG_LIMITS.count} etiquetas por pessoa.`); return; }
        void save(addLeadTag(list, tag));
    };
    const free = options.filter((option) => !list.some((tag) => tag.toLocaleLowerCase('pt-BR') === option.toLocaleLowerCase('pt-BR')));
    return (
        <div data-qa-region="lead-tags" className="space-y-2">
            <ul aria-label="Etiquetas" className="flex flex-wrap gap-1.5">
                {list.map((tag) => (
                    <li key={tag} className="inline-flex items-center gap-1 rounded-[var(--radius-control)] bg-muted py-0.5 pl-2 pr-0.5 ds-type-label font-medium text-foreground">
                        {tag}
                        <button type="button" disabled={disabled || saving} aria-label={`Remover etiqueta ${tag}`} onClick={() => void save(removeLeadTag(list, tag))}
                            className="focus-ring rounded-[var(--radius-control)] p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"><X className="size-3.5" aria-hidden="true" /></button>
                    </li>
                ))}
                {list.length === 0 && <li className="ds-type-label text-muted-foreground">Nenhuma etiqueta.</li>}
            </ul>
            {!disabled && (
                <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); add(); }}>
                    <label className="sr-only" htmlFor={`${listId}-input`}>Nova etiqueta</label>
                    <input id={`${listId}-input`} list={listId} value={draft} maxLength={LEAD_TAG_LIMITS.length} onChange={(event) => setDraft(event.target.value)}
                        placeholder="Nova etiqueta" disabled={saving}
                        className="focus-ring h-8 min-w-0 flex-1 rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-body text-foreground" />
                    <datalist id={listId}>{free.map((option) => <option key={option} value={option} />)}</datalist>
                    <button type="submit" disabled={saving || !cleanLeadTag(draft)} aria-label="Adicionar etiqueta"
                        className="focus-ring inline-flex h-8 items-center gap-1 rounded-[var(--radius-control)] border border-border bg-card px-2 ds-type-label font-semibold text-foreground hover:bg-muted disabled:opacity-50">
                        <Plus className="size-3.5" aria-hidden="true" /> Adicionar
                    </button>
                </form>
            )}
            {!disabled && free.length > 0 && (
                <div className="flex flex-wrap gap-1" aria-label="Sugestões de etiqueta">
                    {free.slice(0, 6).map((option) => (
                        <button key={option} type="button" disabled={saving || list.length >= LEAD_TAG_LIMITS.count} onClick={() => void save(addLeadTag(list, option))}
                            className="focus-ring rounded-full border border-dashed border-border px-2 py-0.5 ds-type-label text-muted-foreground hover:border-primary/40 hover:text-foreground disabled:opacity-50">
                            + {option}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
