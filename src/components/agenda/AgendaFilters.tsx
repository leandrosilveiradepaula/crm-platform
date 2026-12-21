'use client';

import { useEffect, useId, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import { CalendarDays, CalendarRange, ChevronDown, Columns3, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { NO_AGENDA_FILTERS, type AgendaFilters, type AgendaShow } from '@/config/agenda';
import { SLOT_KIND_HELP, SLOT_KIND_LABELS, type SchedulingSettings } from '@/config/scheduling';

/** One colour per professional, from the person palette (same hue in both themes). */
export const PROFESSIONAL_TONES = [
    { border: 'border-l-person-1', dot: 'bg-person-1' },
    { border: 'border-l-person-2', dot: 'bg-person-2' },
    { border: 'border-l-person-3', dot: 'bg-person-3' },
    { border: 'border-l-person-4', dot: 'bg-person-4' },
    { border: 'border-l-person-5', dot: 'bg-person-5' },
] as const;


export type AgendaViewMode = 'day' | 'week' | 'month';
export interface AgendaProfessionalOption { key: string; name: string; about: string }
export const VIEW_ICONS: Readonly<Record<AgendaViewMode, ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>>> = { day: Columns3, week: CalendarDays, month: CalendarRange };
export const VIEW_LABELS: Readonly<Record<AgendaViewMode, string>> = { day: 'Dia', week: 'Semana', month: 'Mês' };

/** Professionals from the settings, plus any name found only on records (older ones or read from the external agenda). */
export function agendaProfessionalOptions(settings: Pick<SchedulingSettings, 'professionals'>, extra: Iterable<{ key: string; name: string }>): AgendaProfessionalOption[] {
    const list: AgendaProfessionalOption[] = settings.professionals.map((professional) => ({
        key: professional.id, name: professional.name,
        about: [professional.profession, professional.acceptsNewPatients === false ? 'não recebe novos pacientes' : '', professional.attendsInPerson === false ? 'só online' : '', professional.notes].filter(Boolean).join(' · '),
    }));
    for (const item of extra) if (!list.some((entry) => entry.key === item.key)) list.push({ ...item, about: '' });
    return list;
}

const STORAGE_KEY = 'crm.agenda.filters';
/**
 * Filters and the "Mostrar" choice of the Agenda, kept while the person
 * moves between day, week and month (in this tab only).
 */
export function useAgendaFilters() {
    const [filters, setFiltersState] = useState<AgendaFilters>(NO_AGENDA_FILTERS);
    const [show, setShowState] = useState<AgendaShow>('all');
    useEffect(() => {
        try {
            const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null') as { filters?: Partial<AgendaFilters>; show?: AgendaShow } | null;
            const text = (value: unknown) => typeof value === 'string' && value ? value : null;
            // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from this tab's storage after hydration
            if (saved?.filters) setFiltersState({ professional: text(saved.filters.professional), unit: text(saved.filters.unit), service: text(saved.filters.service) });
            if (saved?.show && ['all', 'booked', 'single_date', 'every_week'].includes(saved.show)) setShowState(saved.show);
        } catch { /* storage off or damaged: start clean */ }
    }, []);
    const save = (next: { filters: AgendaFilters; show: AgendaShow }) => { try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ } };
    const setFilters = (update: (current: AgendaFilters) => AgendaFilters) => setFiltersState((current) => { const next = update(current); save({ filters: next, show }); return next; });
    const setShow = (next: AgendaShow) => { setShowState(next); save({ filters, show: next }); };
    return { filters, setFilters, show, setShow };
}

/** Notes under the filters: what the counts leave out and what the agenda cannot show. */
export interface AgendaNotes {
    /** Times of professionals in more than one unit, under the unit filter: shown, not counted. */
    uncertain: number;
    /** Professionals without a link to the Clínica Total: their times never show up. */
    unlinked: { id: string; name: string }[];
    /** The Clínica Total sent more than the CRM reads at once. */
    truncated: boolean;
}

export function AgendaFiltersBar({ professionals, units, services, filters, setFilters, show, setShow, counts, scopeLabel, filtersLoaded, view, views, toneOf, notes }: {
    professionals: AgendaProfessionalOption[]; units: string[]; services: string[];
    filters: AgendaFilters; setFilters: (update: (current: AgendaFilters) => AgendaFilters) => void;
    show: AgendaShow; setShow: (show: AgendaShow) => void;
    counts: { booked: number | null; single_date: number | null; every_week: number | null };
    scopeLabel: string;
    filtersLoaded: boolean;
    view: AgendaViewMode;
    views: { value: AgendaViewMode; label: string; Icon: (typeof VIEW_ICONS)[AgendaViewMode]; href?: string; onSelect?: () => void }[];
    toneOf: (key: string) => (typeof PROFESSIONAL_TONES)[number];
    notes?: AgendaNotes;
}) {
    const filtered = filters.professional !== null || filters.unit !== null || filters.service !== null;
    const active = [filters.professional, filters.unit, filters.service].filter((value) => value !== null).length + (show !== 'all' ? 1 : 0);
    // On a phone the filters start folded behind one button, so the day shows first.
    const [open, setOpen] = useState(false);
    const folded = open ? '' : 'max-sm:hidden';
    return (
        <section aria-label="Filtros da agenda" data-qa-region="agenda-filters" className="space-y-2 rounded-[var(--radius-panel)] border border-border bg-card p-2.5 shadow-[var(--shadow-card)] lg:space-y-1.5 lg:p-2">
            <div className="flex items-center justify-between gap-2 sm:hidden">
                <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls="agenda-filter-fields" onClick={() => setOpen(!open)}>
                    <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> Filtros{active > 0 ? ` (${active})` : ''}
                    <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                </Button>
                {filtered && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setFilters(() => NO_AGENDA_FILTERS)}><X className="h-4 w-4" /> Limpar</Button>
                )}
            </div>
            <div id="agenda-filter-fields" className="flex flex-col gap-2 lg:flex-row lg:items-end lg:gap-2">
                <div className={`grid flex-1 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(14rem,1.4fr)_minmax(10rem,1fr)_minmax(10rem,1fr)] ${folded}`}>
                    <ProfessionalPicker options={professionals} value={filters.professional} dotOf={(key) => toneOf(key).dot}
                        onChange={(professional) => setFilters((current) => ({ ...current, professional }))} />
                    {units.length > 0 && (
                        <FilterField id="agenda-unit" label="Unidade">
                            <ThemeSelect id="agenda-unit" value={filters.unit ?? ''} onChange={(event) => setFilters((current) => ({ ...current, unit: event.target.value || null }))}>
                                <option value="">Todas as unidades</option>
                                {units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                            </ThemeSelect>
                        </FilterField>
                    )}
                    {services.length > 0 && (
                        <FilterField id="agenda-service" label="Serviço">
                            <ThemeSelect id="agenda-service" value={filters.service ?? ''} onChange={(event) => setFilters((current) => ({ ...current, service: event.target.value || null }))}>
                                <option value="">Todos os serviços</option>
                                {services.map((service) => <option key={service} value={service}>{service}</option>)}
                            </ThemeSelect>
                        </FilterField>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {filtered && (
                        <Button type="button" variant="ghost" size="sm" className="max-sm:hidden" onClick={() => setFilters(() => NO_AGENDA_FILTERS)}><X className="h-4 w-4" /> Limpar filtros</Button>
                    )}
                    <div role="group" aria-label="Ver por" className="flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border bg-muted p-0.5">
                        {views.map(({ value, label, Icon, href, onSelect }) => {
                            const on = view === value;
                            const className = `focus-ring inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3 py-1.5 ds-type-label font-semibold transition-colors ${on ? 'bg-background text-foreground shadow-control-ui' : 'text-muted-foreground hover:text-foreground'}`;
                            const content = <><Icon aria-hidden="true" className="h-4 w-4" /> {label}</>;
                            return href && !on
                                ? <Link key={value} href={href} className={className}>{content}</Link>
                                : <button key={value} type="button" aria-pressed={on} onClick={onSelect} className={className}>{content}</button>;
                        })}
                    </div>
                </div>
            </div>
            <p className="border-t border-border pt-1.5 ds-type-label text-muted-foreground">
                Contagens para {scopeLabel}; aplicam filtros de profissional, unidade e serviço. Independem de “Mostrar”.
                {!filtersLoaded && ' Contagens indisponíveis: a agenda não carregou.'}
            </p>
            <div role="group" aria-label="Mostrar" className={`flex flex-wrap items-center gap-1.5 ${folded}`}>
                <span className="mr-1 ds-type-label font-medium text-muted-foreground">Mostrar:</span>
                <ShowChip active={show === 'all'} onClick={() => setShow('all')}>Tudo</ShowChip>
                <ShowChip active={show === 'booked'} onClick={() => setShow('booked')}>Marcados <Count value={counts.booked} /></ShowChip>
                <ShowChip active={show === 'single_date'} onClick={() => setShow('single_date')} title={SLOT_KIND_HELP.single_date}
                    tone="border-warning bg-warning-subtle text-foreground">
                    <span aria-hidden="true" className="size-2.5 rounded-full bg-warning" /> {SLOT_KIND_LABELS.single_date} <Count value={counts.single_date} />
                </ShowChip>
                <ShowChip active={show === 'every_week'} onClick={() => setShow('every_week')} title={SLOT_KIND_HELP.every_week}
                    tone="border-success bg-success-subtle text-foreground">
                    <span aria-hidden="true" className="size-2.5 rounded-full bg-success" /> {SLOT_KIND_LABELS.every_week} <Count value={counts.every_week} />
                </ShowChip>
            </div>
            {notes && <div className={folded}><AgendaNoteList notes={notes} unit={filters.unit} /></div>}
        </section>
    );
}

function AgendaNoteList({ notes, unit }: { notes: AgendaNotes; unit: string | null }) {
    const lines: ReactNode[] = [];
    if (notes.truncated) {
        lines.push(<span key="truncated" className="text-warning-readable">O Clínica Total mandou mais horários do que o CRM lê de uma vez. Alguns podem faltar: veja por semana ou filtre por profissional.</span>);
    }
    if (unit && notes.uncertain > 0) {
        lines.push(<span key="uncertain">{`${notes.uncertain} ${notes.uncertain === 1 ? 'horário aparece' : 'horários aparecem'} mas não ${notes.uncertain === 1 ? 'entra' : 'entram'} na conta: ${notes.uncertain === 1 ? 'é de profissional' : 'são de profissionais'} que atendem em mais de uma unidade, e o Clínica Total não diz em qual.`}</span>);
    }
    if (notes.unlinked.length > 0) {
        const names = notes.unlinked.map((item) => item.name);
        const shown = names.length > 4 ? `${names.slice(0, 4).join(', ')} e mais ${names.length - 4}` : names.join(', ');
        lines.push(
            <span key="unlinked">
                {`Sem agenda ligada ao Clínica Total: ${shown}. Os horários ${names.length === 1 ? 'dessa pessoa' : 'dessas pessoas'} não aparecem. `}
                <Link href="/settings?tab=scheduling&area=official" className="font-semibold text-primary underline-offset-2 hover:underline">Ligar profissionais</Link>
            </span>,
        );
    }
    if (!lines.length) return null;
    return (
        <ul role="note" aria-label="Avisos da agenda" className="space-y-1 border-t border-border pt-1.5 ds-type-label text-muted-foreground">
            {lines.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
    );
}

export function FilterField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={id} className="ds-type-label font-medium text-muted-foreground">{label}</label>
            {children}
        </div>
    );
}

export function Count({ value }: { value: number | null }) {
    return <span className="rounded-full bg-background/80 px-1.5 ds-type-label font-semibold tabular-nums text-foreground">{value === null ? '—' : value}</span>;
}

export function ShowChip({ active, onClick, title, tone, children }: { active: boolean; onClick: () => void; title?: string; tone?: string; children: ReactNode }) {
    return (
        <button type="button" aria-pressed={active} title={title} onClick={onClick}
            className={`focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 ds-type-label font-semibold transition-colors ${active
                ? 'border-primary bg-primary text-primary-foreground'
                : tone ?? 'border-border bg-card text-foreground hover:bg-muted'}`}>
            {children}
        </button>
    );
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "Profissional" field: type part of the name and pick one, or leave empty for everyone. */
function ProfessionalPicker({ options, value, onChange, dotOf }: {
    options: { key: string; name: string; about: string }[]; value: string | null; onChange: (key: string | null) => void; dotOf: (key: string) => string;
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    const selected = options.find((item) => item.key === value) ?? null;
    const matches = useMemo(() => options.filter((item) => plain(item.name).includes(plain(query.trim()))), [options, query]);
    // The first row ("Todos") is index 0; professionals follow.
    const rows: ({ key: null; name: string; about: string } | (typeof options)[number])[] = [{ key: null, name: 'Todos os profissionais', about: '' }, ...matches];
    const choose = (key: string | null) => { onChange(key); setOpen(false); setQuery(''); };
    return (
        <div className="relative flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-input`} className="ds-type-label font-medium text-muted-foreground">Profissional</label>
            <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <ThemeInput id={`${id}-input`} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off"
                    aria-activedescendant={open && rows[active] ? `${id}-opt-${active}` : undefined}
                    className="pl-8 pr-8" placeholder={selected ? selected.name : 'Todos os profissionais'}
                    value={open ? query : selected?.name ?? ''}
                    onFocus={() => { setOpen(true); setQuery(''); setActive(0); }}
                    onBlur={() => setOpen(false)}
                    onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(event.target.value.trim() ? 1 : 0); }}
                    onKeyDown={(event) => {
                        if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((current) => Math.min(rows.length - 1, current + 1)); }
                        else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((current) => Math.max(0, current - 1)); }
                        else if (event.key === 'Enter' && open) { event.preventDefault(); const row = rows[active]; if (row) choose(row.key); }
                        else if (event.key === 'Escape') { setOpen(false); setQuery(''); }
                    }} />
                {selected && !open && (
                    <button type="button" aria-label="Mostrar todos os profissionais" onClick={() => choose(null)}
                        className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[var(--radius-control)] p-1 text-muted-foreground hover:text-foreground">
                        <X aria-hidden="true" className="h-4 w-4" />
                    </button>
                )}
            </div>
            {open && (
                <ul id={`${id}-list`} role="listbox" aria-label="Profissionais"
                    className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-[var(--radius-control)] border border-border bg-popover p-1 text-popover-foreground shadow-[var(--shadow-card)]">
                    {rows.map((row, index) => (
                        <li key={row.key ?? 'all'} id={`${id}-opt-${index}`} role="option" aria-selected={row.key === value}
                            onMouseDown={(event) => { event.preventDefault(); choose(row.key); }} onMouseEnter={() => setActive(index)}
                            className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 ds-type-body ${index === active ? 'bg-muted' : ''} ${row.key === value ? 'font-semibold' : ''}`}>
                            <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${row.key ? dotOf(row.key) : 'bg-border'}`} />
                            <span className="min-w-0 flex-1 truncate">{row.name}</span>
                            {row.about && <span className="hidden truncate ds-type-label text-muted-foreground sm:inline">{row.about}</span>}
                        </li>
                    ))}
                    {matches.length === 0 && <li className="px-2 py-1.5 ds-type-label text-muted-foreground">Nenhum profissional com esse nome.</li>}
                </ul>
            )}
        </div>
    );
}
