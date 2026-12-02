'use client';

import { useMemo, useState } from 'react';
import { AlarmClock, CalendarCheck, CalendarClock, Loader2, Tag, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Lead } from '@/types/lead';
import { leadStageKeyFor, type LeadFunnel } from '@/config/lead-funnel';
import { leadOwnerName, leadSourceOf, type LeadMember } from '@/config/lead-journey';
import { formatAppointmentShort, formatDaysAgo, type JourneyCardState } from '@/config/journey-board';
import { LEAD_TEMPERATURES, LEAD_TEMPERATURE_LABELS, cleanLeadTag, type LeadBulkChange } from '@/config/lead-tags';
import { bulkUpdateLeads } from '@/app/(dashboard)/leads/actions';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { TagChips, TemperatureBadge } from './LeadQualifiers';
import { LEAD_STAGE_TONE_RING } from './LeadKanban';

const formatArrival = (iso: string, timeZone: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone });
};

const SELECT = 'focus-ring h-9 min-w-0 rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-body text-foreground';

interface JourneyListProps {
    funnel: LeadFunnel;
    leads: Lead[];
    members: LeadMember[];
    cardState: (lead: Lead) => JourneyCardState;
    timeZone: string;
    now: number;
    canEdit: boolean;
    onOpen: (lead: Lead) => void;
    /** The bulk change was saved for these people. */
    onApplied: (leadIds: string[], change: LeadBulkChange) => void;
}

/**
 * The journey as a list: one row per person with stage, temperature, tags,
 * origin, owner and what comes next. Rows can be selected to move, assign,
 * set the temperature or tag several people at once.
 */
export function JourneyList({ funnel, leads, members, cardState, timeZone, now, canEdit, onOpen, onApplied }: JourneyListProps) {
    const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
    const [busy, setBusy] = useState(false);
    const [tagDraft, setTagDraft] = useState('');
    const visibleIds = useMemo(() => leads.map((lead) => lead.id), [leads]);
    const chosen = visibleIds.filter((id) => selected.has(id));
    const allChosen = chosen.length > 0 && chosen.length === visibleIds.length;
    const stageOf = (lead: Lead) => funnel.stages.find((stage) => stage.key === leadStageKeyFor(funnel, lead.status)) || funnel.stages[0];
    const moveTargets = funnel.stages.filter((stage) => stage.kind !== 'lost');
    const showValue = leads.some((lead) => Number(lead.value) > 0);

    const toggle = (id: string, on: boolean) => setSelected((current) => {
        const next = new Set(current);
        if (on) next.add(id); else next.delete(id);
        return next;
    });

    const apply = async (change: LeadBulkChange) => {
        if (!chosen.length) return;
        setBusy(true);
        try {
            const result = await bulkUpdateLeads(chosen, change);
            if (result.updated > 0) {
                onApplied(chosen, change);
                toast.success(result.updated === 1 ? '1 pessoa atualizada.' : `${result.updated} pessoas atualizadas.`);
            }
            if (result.error) toast.error(result.error);
            if (!result.failed) setSelected(new Set());
        } catch {
            toast.error('Não foi possível atualizar agora.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-2" data-qa-region="journey-list">
            {canEdit && chosen.length > 0 && (
                <div role="toolbar" aria-label="Ações para as pessoas selecionadas" data-qa-region="journey-bulk-bar"
                    className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-[var(--radius-panel)] border border-primary/30 bg-card p-2 shadow-[var(--shadow-card)]">
                    <span className="px-1 ds-type-body font-semibold text-foreground">{chosen.length === 1 ? '1 selecionada' : `${chosen.length} selecionadas`}</span>
                    <select aria-label="Mover para a etapa" className={SELECT} value="" disabled={busy}
                        onChange={(event) => { if (event.target.value) void apply({ kind: 'stage', status: event.target.value }); }}>
                        <option value="">Mover para…</option>
                        {moveTargets.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
                    </select>
                    <select aria-label="Trocar responsável" className={SELECT} value="" disabled={busy}
                        onChange={(event) => { const value = event.target.value; if (value) void apply({ kind: 'owner', ownerId: value === 'none' ? null : value }); }}>
                        <option value="">Responsável…</option>
                        <option value="none">Sem responsável</option>
                        {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                    </select>
                    <select aria-label="Definir temperatura" className={SELECT} value="" disabled={busy}
                        onChange={(event) => { const value = event.target.value; if (value) void apply({ kind: 'temperature', temperature: value === 'none' ? null : value as typeof LEAD_TEMPERATURES[number] }); }}>
                        <option value="">Temperatura…</option>
                        {LEAD_TEMPERATURES.map((item) => <option key={item} value={item}>{LEAD_TEMPERATURE_LABELS[item]}</option>)}
                        <option value="none">Sem temperatura</option>
                    </select>
                    <form className="flex min-w-0 items-center gap-1" onSubmit={(event) => {
                        event.preventDefault();
                        const tag = cleanLeadTag(tagDraft);
                        if (tag) { setTagDraft(''); void apply({ kind: 'tag', tag }); }
                    }}>
                        <label htmlFor="journey-bulk-tag" className="sr-only">Etiqueta para as selecionadas</label>
                        <input id="journey-bulk-tag" value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} placeholder="Etiqueta" disabled={busy}
                            className={`${SELECT} w-32`} />
                        <Button type="submit" size="sm" variant="outline" disabled={busy || !cleanLeadTag(tagDraft)}><Tag /> Etiquetar</Button>
                    </form>
                    {busy && <Loader2 aria-label="Salvando" className="size-4 animate-spin text-muted-foreground" />}
                    <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())} disabled={busy}><X /> Limpar seleção</Button>
                </div>
            )}

            <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card">
                <table className="w-full min-w-[46rem] border-collapse text-left">
                    <caption className="sr-only">Pessoas da jornada</caption>
                    <thead className="border-b border-border bg-surface-subtle">
                        <tr className="ds-type-label font-semibold text-muted-foreground">
                            {canEdit && (
                                <th scope="col" className="w-10 px-3 py-2">
                                    <Checkbox aria-label="Selecionar todas" checked={allChosen ? true : chosen.length ? 'indeterminate' : false}
                                        onCheckedChange={(value) => setSelected(value === true ? new Set(visibleIds) : new Set())} />
                                </th>
                            )}
                            <th scope="col" className="px-3 py-2">Pessoa</th>
                            <th scope="col" className="px-3 py-2">Etapa</th>
                            <th scope="col" className="px-3 py-2">Temperatura</th>
                            <th scope="col" className="px-3 py-2">Etiquetas</th>
                            <th scope="col" className="hidden px-3 py-2 lg:table-cell">Origem</th>
                            <th scope="col" className="hidden px-3 py-2 md:table-cell">Responsável</th>
                            <th scope="col" className="px-3 py-2">Próximo passo</th>
                            {showValue && <th scope="col" className="hidden px-3 py-2 text-right xl:table-cell">Valor</th>}
                            <th scope="col" className="hidden px-3 py-2 xl:table-cell">Chegou</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                        {leads.map((lead) => {
                            const stage = stageOf(lead);
                            const state = cardState(lead);
                            const name = lead.contact_name || lead.company || 'Pessoa sem nome';
                            const checked = selected.has(lead.id);
                            return (
                                <tr key={lead.id} data-qa-lead-row={lead.id} aria-selected={canEdit ? checked : undefined}
                                    className={`align-top ds-type-body transition-colors hover:bg-muted/50 ${checked ? 'bg-primary/5' : ''}`}>
                                    {canEdit && (
                                        <td className="px-3 py-2.5">
                                            <Checkbox aria-label={`Selecionar ${name}`} checked={checked} onCheckedChange={(value) => toggle(lead.id, value === true)} />
                                        </td>
                                    )}
                                    <td className="px-3 py-2.5">
                                        <button type="button" onClick={() => onOpen(lead)} className="focus-ring rounded-[var(--radius-control)] text-left">
                                            <span className="block font-semibold text-foreground hover:underline [overflow-wrap:anywhere]">{name}</span>
                                            {(lead.mobile_phone || lead.phone) && <span className="block ds-type-label text-muted-foreground">{lead.mobile_phone || lead.phone}</span>}
                                        </button>
                                    </td>
                                    <td className="px-3 py-2.5">
                                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                                            <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full border-2 bg-card ${LEAD_STAGE_TONE_RING[stage.tone]}`} />
                                            {stage.label}
                                        </span>
                                        {stage.kind === 'lost' && lead.lost_reason && <span className="block ds-type-label text-muted-foreground">{lead.lost_reason}</span>}
                                    </td>
                                    <td className="px-3 py-2.5"><TemperatureBadge temperature={lead.temperature} /></td>
                                    <td className="px-3 py-2.5"><TagChips tags={lead.tags} max={3} /></td>
                                    <td className="hidden px-3 py-2.5 text-muted-foreground lg:table-cell">{leadSourceOf(lead) || '—'}</td>
                                    <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{leadOwnerName(lead, members) || 'Sem responsável'}</td>
                                    <td className="px-3 py-2.5 ds-type-label">
                                        {state.appointment ? (
                                            <span className="flex items-start gap-1.5 font-medium text-foreground">
                                                {state.appointment.contactConfirmed ? <CalendarCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success-readable" /> : <CalendarClock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />}
                                                {formatAppointmentShort(state.appointment.start, timeZone, now)} · {state.appointment.professionalName}
                                            </span>
                                        ) : state.stalled ? (
                                            <span className="flex items-center gap-1.5 font-semibold text-warning-readable"><AlarmClock aria-hidden="true" className="size-3.5 shrink-0" />{`Parada ${formatDaysAgo(state.days)}`}</span>
                                        ) : (
                                            <span className="text-foreground">{state.nextStep || '—'}</span>
                                        )}
                                    </td>
                                    {showValue && (
                                        <td className="hidden whitespace-nowrap px-3 py-2.5 text-right text-foreground xl:table-cell">
                                            {Number(lead.value) > 0 ? Number(lead.value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }) : '—'}
                                        </td>
                                    )}
                                    <td className="hidden whitespace-nowrap px-3 py-2.5 text-muted-foreground xl:table-cell">{formatArrival(lead.created_at, timeZone)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                {leads.length === 0 && <p className="px-4 py-10 text-center ds-type-body text-muted-foreground">Ninguém com estes filtros.</p>}
            </div>
        </div>
    );
}
