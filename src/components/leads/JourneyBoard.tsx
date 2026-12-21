'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { AlarmClock, CalendarCheck, CalendarClock, ChevronRight, Megaphone, MapPin } from 'lucide-react';
import type { Lead } from '@/types/lead';
import { groupLeadsByStage, type LeadFunnel, type LeadStage } from '@/config/lead-funnel';
import { leadOwnerName, leadSourceLabel, leadSourceOf, type LeadMember } from '@/config/lead-journey';
import { formatAppointmentShort, formatDaysAgo, journeyPhaseGroups, type JourneyCardState } from '@/config/journey-board';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { LEAD_STAGE_TONE_RING } from './LeadKanban';
import { TagChips } from './LeadQualifiers';
import { leadTagsOf } from '@/config/lead-tags';

const initials = (value?: string | null) =>
    (value || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

interface JourneyBoardProps {
    funnel: LeadFunnel;
    leads: Lead[];
    members: LeadMember[];
    cardState: (lead: Lead) => JourneyCardState;
    timeZone: string;
    now: number;
    onOpen: (lead: Lead) => void;
    onMove: (leadId: string, status: string) => void;
}

/**
 * The care layout's board: stages under three phase headings (Chegada,
 * Cuidado, Depois). Each card says what comes next and warns when the person
 * has not moved for days. Exits are not columns; see JourneyExits.
 */
export function JourneyBoard({ funnel, leads, members, cardState, timeZone, now, onOpen, onMove }: JourneyBoardProps) {
    const boardRef = useRef<HTMLDivElement>(null);
    const [hasOverflow, setHasOverflow] = useState(false);
    const columns = useMemo(() => groupLeadsByStage(funnel, leads), [funnel, leads]);
    const phases = useMemo(() => journeyPhaseGroups(funnel), [funnel]);

    const onDragEnd = (result: DropResult) => {
        const { destination, source, draggableId } = result;
        if (!destination || destination.droppableId === source.droppableId) return;
        onMove(draggableId, destination.droppableId);
    };

    useEffect(() => {
        const board = boardRef.current;
        if (!board) return;
        const update = () => setHasOverflow(board.scrollWidth > board.clientWidth + board.scrollLeft + 1);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(board);
        Array.from(board.children).forEach((child) => observer.observe(child));
        board.addEventListener('scroll', update, { passive: true });
        return () => { observer.disconnect(); board.removeEventListener('scroll', update); };
    }, [phases]);

    return (
        <DragDropContext onDragEnd={onDragEnd}>
            <div ref={boardRef} role="region" aria-label="Quadro da jornada" tabIndex={0} data-qa-region="journey-board" data-more-horizontal={hasOverflow || undefined} className="focus-ring min-w-0 overflow-visible pb-4 xl:overflow-x-auto">
                <div className="flex flex-col gap-5 xl:flex-row xl:gap-4">
                    {phases.map((phase) => {
                        const total = phase.stages.reduce((sum, stage) => sum + (columns[stage.key]?.length || 0), 0);
                        return (
                            <section key={phase.key} data-qa-journey-phase={phase.key} aria-labelledby={`journey-phase-${phase.key}`}
                                className="flex min-w-0 flex-col gap-2 xl:shrink-0" style={{ flexGrow: phase.stages.length }}>
                                <header className="flex items-baseline gap-2 border-b-2 border-primary/40 px-1 pb-1.5">
                                    <h2 id={`journey-phase-${phase.key}`} className="ds-type-section-title font-semibold text-foreground">{phase.label}</h2>
                                    <span className="ds-type-label text-muted-foreground">{phase.hint}</span>
                                    <span className="ml-auto ds-type-label font-medium text-muted-foreground">{total === 1 ? '1 pessoa' : `${total} pessoas`}</span>
                                </header>
                                <div className="flex flex-col gap-3 xl:flex-row">
                                    {phase.stages.map((stage) => (
                                        <StageColumn key={stage.key} stage={stage} leads={columns[stage.key] || []} members={members}
                                            cardState={cardState} timeZone={timeZone} now={now} onOpen={onOpen} />
                                    ))}
                                </div>
                            </section>
                        );
                    })}
                </div>
            </div>
        </DragDropContext>
    );
}

function StageColumn({ stage, leads, members, cardState, timeZone, now, onOpen }: {
    stage: LeadStage; leads: Lead[]; members: LeadMember[]; cardState: (lead: Lead) => JourneyCardState; timeZone: string; now: number; onOpen: (lead: Lead) => void;
}) {
    return (
        <section data-qa-lead-stage={stage.key} aria-label={`${stage.label}: ${leads.length === 1 ? '1 pessoa' : `${leads.length} pessoas`}`}
            className="flex w-full flex-col rounded-[var(--radius-panel)] bg-muted/50 p-2 xl:w-[var(--ds-journey-column-width)] xl:shrink-0">
            <header className="flex min-w-0 items-center gap-2 px-1.5 pb-2 pt-1" title={stage.description}>
                <span aria-hidden="true" className={`size-3 shrink-0 rounded-full border-[3px] bg-card ${LEAD_STAGE_TONE_RING[stage.tone]}`} />
                <h3 className="min-w-0 flex-1 [overflow-wrap:anywhere] ds-type-body font-semibold leading-snug text-foreground">{stage.label}</h3>
                <span className="rounded-full bg-card px-2 py-0.5 ds-type-label font-medium text-muted-foreground">{leads.length}</span>
            </header>
            <Droppable droppableId={stage.key}>
                {(provided, snapshot) => (
                    <div ref={provided.innerRef} {...provided.droppableProps}
                        className={`min-h-[var(--ds-journey-column-min-height-compact)] flex-1 xl:min-h-[var(--ds-kanban-column-min-height)] space-y-2 rounded-[var(--radius-control)] transition-colors ${snapshot.isDraggingOver ? 'bg-primary/5 ring-2 ring-primary/30' : ''}`}>
                        {leads.map((lead, index) => (
                            <JourneyCard key={lead.id} lead={lead} index={index} ownerName={leadOwnerName(lead, members)} state={cardState(lead)} timeZone={timeZone} now={now} onOpen={onOpen} />
                        ))}
                        {provided.placeholder}
                        {leads.length === 0 && !snapshot.isDraggingOver && (
                            <p className="px-2 py-6 text-center ds-type-label text-muted-foreground">Ninguém aqui.</p>
                        )}
                    </div>
                )}
            </Droppable>
        </section>
    );
}

function appointmentText(state: JourneyCardState, timeZone: string, now: number): string | null {
    if (!state.appointment) return null;
    const { start, professionalName } = state.appointment;
    return `${formatAppointmentShort(start, timeZone, now)} · ${professionalName}`;
}

function JourneyCard({ lead, index, ownerName, state, timeZone, now, onOpen }: {
    lead: Lead; index: number; ownerName: string | null; state: JourneyCardState; timeZone: string; now: number; onOpen: (lead: Lead) => void;
}) {
    const name = lead.contact_name || lead.company || 'Pessoa sem nome';
    const source = leadSourceOf(lead);
    const tags = leadTagsOf(lead).filter((tag) => !source || tag.trim().toLowerCase() !== source.trim().toLowerCase());
    const owner = initials(ownerName);
    const appointment = appointmentText(state, timeZone, now);

    return (
        <Draggable draggableId={lead.id} index={index}>
            {(provided, snapshot) => (
                <article ref={provided.innerRef} {...provided.draggableProps} data-qa-lead-card={lead.id} onClick={() => onOpen(lead)}
                    className={`relative cursor-pointer rounded-[var(--radius-control)] border bg-card shadow-[var(--shadow-card)] transition-[box-shadow,border-color] hover:border-primary/40 ${state.stalled ? 'border-warning' : 'border-border'} ${snapshot.isDragging ? 'ring-2 ring-primary/30' : ''}`}>
                    <div {...provided.dragHandleProps} data-qa-lead-card-handle=""
                        aria-label={`${name}. Enter abre a ficha; espaço move o cartão.`}
                        onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) { event.preventDefault(); onOpen(lead); } }}
                        className="rounded-[var(--radius-control)] p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <div className="flex items-start justify-between gap-2">
                            <p className="min-w-0 ds-type-body font-semibold text-foreground [overflow-wrap:anywhere]">{name}</p>
                            {owner && <span title={ownerName ? `Responsável: ${ownerName}` : ''} className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-surface-subtle ds-type-label font-medium text-foreground">{owner}<span className="sr-only">{`, responsável ${ownerName}`}</span></span>}
                        </div>
                        {/* A tag that only repeats the origin (the "kommo" import tag) is not shown twice. */}
                        {tags.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                <TagChips tags={tags} max={2} />
                            </div>
                        )}
                        {(source || lead.unit) && (
                            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 ds-type-label text-muted-foreground">
                                {source && <span className="inline-flex items-center gap-1 [overflow-wrap:anywhere]"><Megaphone aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{leadSourceLabel(source, true)}</span>}
                                {lead.unit && <span className="inline-flex items-center gap-1 [overflow-wrap:anywhere]"><MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{lead.unit}</span>}
                            </p>
                        )}
                        <div className="mt-2 ds-type-label">
                            {appointment ? (
                                <p className="flex items-start gap-1.5 font-medium text-foreground">
                                    {state.appointment?.contactConfirmed ? <CalendarCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success-readable" /> : <CalendarClock aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />}
                                    <span>{appointment}{state.appointment?.contactConfirmed ? <span className="font-normal text-success-readable"> · confirmou</span> : null}</span>
                                </p>
                            ) : state.stalled ? (
                                <p className="flex items-center gap-1.5 font-semibold text-warning-readable">
                                    <AlarmClock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{`Parada ${formatDaysAgo(state.days)}`}
                                </p>
                            ) : state.nextStep ? (
                                <p className="flex items-center gap-1.5 text-foreground"><ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-primary" />{state.nextStep}</p>
                            ) : (
                                <p className="text-muted-foreground">{state.days === null ? '' : `Nesta etapa ${formatDaysAgo(state.days)}`}</p>
                            )}
                            {state.stalled && state.nextStep && <p className="mt-0.5 pl-5 text-muted-foreground">{state.nextStep}</p>}
                        </div>
                    </div>
                </article>
            )}
        </Draggable>
    );
}

/** People who left before scheduling, with the reason, outside the board. */
export function JourneyExits({ funnel, leads, open, onOpenChange, onOpenLead }: {
    funnel: LeadFunnel; leads: Lead[]; open: boolean; onOpenChange: (open: boolean) => void; onOpenLead: (lead: Lead) => void;
}) {
    const stages = funnel.stages.filter((stage) => stage.kind === 'lost');
    const title = stages.map((stage) => stage.label).join(' · ') || 'Saídas';
    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-md" data-qa-region="journey-exits">
                <SheetHeader className="border-b border-border p-4">
                    <SheetTitle>{title}</SheetTitle>
                    <SheetDescription>Quem saiu da jornada antes de agendar. Abra a ficha para registrar o motivo ou trazer a pessoa de volta.</SheetDescription>
                </SheetHeader>
                <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
                    {leads.map((lead) => (
                        <li key={lead.id}>
                            <button type="button" onClick={() => onOpenLead(lead)} className="focus-ring flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-muted/60">
                                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted ds-type-label font-semibold text-foreground">{initials(lead.contact_name) || '?'}</span>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate ds-type-body font-medium text-foreground">{lead.contact_name || lead.company || 'Pessoa sem nome'}</span>
                                    <span className={`block ds-type-label ${lead.lost_reason ? 'text-muted-foreground' : 'text-destructive-readable'}`}>{lead.lost_reason ? `Motivo: ${lead.lost_reason}` : 'Falta registrar o motivo'}</span>
                                </span>
                            </button>
                        </li>
                    ))}
                    {leads.length === 0 && <li className="px-4 py-10 text-center ds-type-label text-muted-foreground">Ninguém saiu da jornada.</li>}
                </ul>
            </SheetContent>
        </Sheet>
    );
}
