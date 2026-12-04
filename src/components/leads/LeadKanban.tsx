'use client';

import { useMemo } from 'react';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { Megaphone, MessageCircle, Plus, User } from 'lucide-react';
import { toast } from 'sonner';
import { Lead } from '@/types/lead';
import { updateLeadStage } from '@/app/(dashboard)/leads/actions';
import { groupLeadsByStage, leadStageKeyFor, leadStageKind, type LeadFunnel, type LeadStageTone } from '@/config/lead-funnel';
import { Button } from '@/components/ui/button';
import { leadOwnerName, type LeadMember } from '@/config/lead-journey';
import { whatsappDigits } from '@/utils/whatsapp';

/** Stage colour as a ring marker (column header) and a dot (pills). */
export const LEAD_STAGE_TONE_RING: Record<LeadStageTone, string> = {
    new: 'border-primary',
    qualification: 'border-stage-qualification',
    proposal: 'border-stage-proposal',
    negotiation: 'border-stage-negotiation',
    won: 'border-stage-won',
    lost: 'border-stage-lost',
};

const daysSince = (iso: string | undefined) => {
    if (!iso) return null;
    const ms = Date.now() - new Date(iso).getTime();
    return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : null;
};

const initials = (value?: string | null) =>
    (value || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

export type LeadStatusChange = (leadId: string, status: string, lostReason: string | null) => void;

/**
 * Moves a lead (or records its exit reason on a lost column) with an
 * optimistic local update and rollback. Shared by the board and the drawer.
 */
export function createLeadMover(funnel: LeadFunnel, leads: Lead[], onStatusChange: LeadStatusChange, onSaved?: (leadId: string) => void) {
    return async (leadId: string, status: string, lostReason: string | null = null) => {
        const lead = leads.find((item) => item.id === leadId);
        if (!lead) return;
        const sameColumn = leadStageKeyFor(funnel, lead.status) === status;
        if (sameColumn && (lead.lost_reason || null) === lostReason) return;
        const previous = { status: lead.status, reason: lead.lost_reason || null };
        onStatusChange(leadId, status, lostReason);
        try {
            const result = await updateLeadStage(leadId, status, lostReason);
            if (!result.success) throw new Error(result.error);
            onSaved?.(leadId);
            const label = funnel.stages.find((stage) => stage.key === status)?.label || status;
            const who = funnel.contactModel === 'person' ? 'Contato' : 'Lead';
            if (sameColumn) toast.success('Motivo registrado.');
            else if (leadStageKind(funnel, status) === 'lost' || (leadStageKind(funnel, status) === 'closed' && funnel.endReasons.length > 0)) toast.success(`${who} movido para ${label}. Registre o motivo na ficha.`);
            else toast.success(`${who} movido para ${label}.`);
        } catch {
            onStatusChange(leadId, previous.status, previous.reason);
            toast.error(funnel.contactModel === 'person' ? 'Não foi possível mover o contato.' : 'Não foi possível mover o lead.');
        }
    };
}

interface LeadKanbanProps {
    funnel: LeadFunnel;
    leads: Lead[];
    /** Opens the lead drawer. */
    onOpen: (lead: Lead) => void;
    /** Opens the new-lead form preset to a column. */
    onCreate?: (status: string) => void;
    onMove: (leadId: string, status: string, lostReason?: string | null) => void;
    /** Members of the organization, to show who owns each lead. */
    members?: LeadMember[];
}

export function LeadKanban({ funnel, leads, onOpen, onCreate, onMove, members = [] }: LeadKanbanProps) {
    const columns = useMemo(() => groupLeadsByStage(funnel, leads), [funnel, leads]);

    const onDragEnd = (result: DropResult) => {
        const { destination, source, draggableId } = result;
        if (!destination || destination.droppableId === source.droppableId) return;
        void onMove(draggableId, destination.droppableId);
    };

    return (
        <DragDropContext onDragEnd={onDragEnd}>
            <div role="region" aria-label="Quadro de leads" tabIndex={0} data-qa-region="leads-kanban" className="min-w-0 flex-1 overflow-visible pb-4 focus-ring xl:overflow-x-auto">
                <div className="flex min-h-[var(--ds-kanban-board-min-height)] flex-col gap-3 xl:flex-row">
                    {funnel.stages.map((stage) => {
                        const stageLeads = columns[stage.key] || [];
                        return (
                            <section
                                key={stage.key}
                                data-qa-lead-stage={stage.key}
                                aria-label={`${stage.label}: ${stageLeads.length} leads`}
                                className="flex w-full shrink-0 flex-col rounded-[var(--radius-panel)] bg-muted/50 p-2 xl:w-auto xl:grow xl:shrink xl:basis-[var(--ds-kanban-column-width)] xl:min-w-[var(--ds-kanban-column-min-width)]"
                            >
                                <header className="px-1.5 pb-2 pt-1" title={stage.description}>
                                    <div className="flex min-w-0 items-center gap-2">
                                        <span aria-hidden="true" className={`size-3 shrink-0 rounded-full border-[3px] bg-card ${LEAD_STAGE_TONE_RING[stage.tone]}`} />
                                        <h3 className="min-w-0 truncate ds-type-body font-semibold text-foreground">{stage.label}</h3>
                                        <span className="rounded-full bg-card px-2 py-0.5 ds-type-label font-medium text-muted-foreground">{stageLeads.length}</span>
                                    </div>
                                    <p className="mt-1 line-clamp-1 ds-type-label text-muted-foreground">{stage.description}</p>
                                </header>

                                {onCreate && (
                                    <Button type="button" variant="outline" size="sm" className="mb-2 w-full rounded-full bg-card" onClick={() => onCreate(stage.key)}>
                                        <Plus className="h-4 w-4" /> Novo lead
                                    </Button>
                                )}

                                <Droppable droppableId={stage.key}>
                                    {(provided, snapshot) => (
                                        <div
                                            ref={provided.innerRef}
                                            {...provided.droppableProps}
                                            className={`min-h-[var(--ds-kanban-column-min-height)] flex-1 space-y-2 rounded-[var(--radius-control)] transition-colors ${snapshot.isDraggingOver ? 'bg-primary/5 ring-2 ring-primary/30' : ''}`}
                                        >
                                            {stageLeads.map((lead, index) => (
                                                <LeadKanbanCard key={lead.id} lead={lead} index={index} ownerName={leadOwnerName(lead, members)} lostReasonMissing={(stage.kind === 'lost' || (stage.kind === 'closed' && funnel.endReasons.length > 0)) && !lead.lost_reason} onOpen={onOpen} />
                                            ))}
                                            {provided.placeholder}
                                            {stageLeads.length === 0 && !snapshot.isDraggingOver && (
                                                <p className="px-2 py-6 text-center ds-type-label text-muted-foreground">Arraste um lead para cá.</p>
                                            )}
                                        </div>
                                    )}
                                </Droppable>
                            </section>
                        );
                    })}
                </div>
            </div>
        </DragDropContext>
    );
}

interface LeadKanbanCardProps {
    lead: Lead;
    index: number;
    ownerName: string | null;
    lostReasonMissing: boolean;
    onOpen: (lead: Lead) => void;
}

function LeadKanbanCard({ lead, index, ownerName, lostReasonMissing, onOpen }: LeadKanbanCardProps) {
    const name = lead.contact_name || lead.company || 'Lead sem nome';
    const detail = lead.interest || lead.unit || (lead.company && lead.company !== lead.contact_name ? lead.company : null);
    const source = lead.utm_campaign ? `${lead.source || 'Campanha'} · ${lead.utm_campaign}` : lead.source || lead.origin || null;
    const whatsapp = whatsappDigits(lead.mobile_phone || lead.phone);
    const age = daysSince(lead.created_at);
    const owner = initials(ownerName);

    return (
        <Draggable draggableId={lead.id} index={index}>
            {(provided, snapshot) => (
                <article
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    data-qa-lead-card={lead.id}
                    onClick={() => onOpen(lead)}
                    className={`relative cursor-pointer rounded-[var(--radius-control)] border border-border bg-card shadow-[var(--shadow-card)] transition-[box-shadow,border-color] hover:border-primary/30 ${snapshot.isDragging ? 'shadow-card-ui ring-2 ring-primary/30' : ''}`}
                >
                    {/* The drag handle holds no interactive children (axe nested-interactive). */}
                    <div
                        {...provided.dragHandleProps}
                        aria-label={`Lead ${name}. Enter abre a ficha; espaço move o cartão.`}
                        data-qa-lead-card-handle=""
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && event.target === event.currentTarget) { event.preventDefault(); onOpen(lead); }
                        }}
                        className="rounded-[var(--radius-control)] p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <div className="flex items-start justify-between gap-2">
                            <p className="min-w-0 ds-type-body font-semibold text-foreground [overflow-wrap:anywhere]">{name}</p>
                            {age === 0 && <span className="shrink-0 rounded-full border border-border bg-surface-subtle px-1.5 ds-type-label text-muted-foreground">Novo</span>}
                        </div>

                        <div className="mt-1.5 space-y-1 ds-type-label text-muted-foreground">
                            {detail && <p className="flex items-center gap-1.5 [overflow-wrap:anywhere]"><User aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{detail}</p>}
                            {source && <p className="flex items-center gap-1.5 [overflow-wrap:anywhere]"><Megaphone aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{source}</p>}
                            {lostReasonMissing && <p className="text-destructive-readable">Falta registrar o motivo</p>}
                            {lead.lost_reason && <p>Motivo: {lead.lost_reason}</p>}
                        </div>

                        <p className="mt-2 min-h-6 pr-16 ds-type-label leading-6 text-muted-foreground">{age === null ? '' : age === 0 ? 'Chegou hoje' : `Há ${age} ${age === 1 ? 'dia' : 'dias'}`}</p>
                    </div>

                    <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
                        {whatsapp && (
                            <a
                                href={`https://wa.me/${whatsapp}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(event) => event.stopPropagation()}
                                aria-label={`Abrir conversa de WhatsApp com ${name}`}
                                className="focus-ring flex size-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground"
                            >
                                <MessageCircle className="h-3.5 w-3.5" />
                            </a>
                        )}
                        {owner && <span title={ownerName ? `Responsável: ${ownerName}` : ''} className="flex size-6 items-center justify-center rounded-full border border-border bg-surface-subtle ds-type-label font-medium text-foreground">{owner}</span>}
                    </div>
                </article>
            )}
        </Draggable>
    );
}
