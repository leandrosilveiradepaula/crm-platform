'use client';

import { useMemo } from 'react';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { Edit, Megaphone, MessageCircle, Phone } from 'lucide-react';
import { toast } from 'sonner';
import { Lead } from '@/types/lead';
import { updateLeadStage } from '@/app/(dashboard)/leads/actions';
import { groupLeadsByStage, leadStageKeyFor, leadStageKind, type LeadFunnel, type LeadStageTone } from '@/config/lead-funnel';
import { Button } from '@/components/ui/button';
import { whatsappDigits } from '@/utils/whatsapp';

const TONE_CLASSES: Record<LeadStageTone, { accent: string; surface: string }> = {
    new: { accent: 'bg-primary', surface: 'bg-primary/5 border-primary/20' },
    qualification: { accent: 'bg-stage-qualification', surface: 'bg-stage-qualification/5 border-stage-qualification/20' },
    proposal: { accent: 'bg-stage-proposal', surface: 'bg-stage-proposal/5 border-stage-proposal/20' },
    negotiation: { accent: 'bg-stage-negotiation', surface: 'bg-stage-negotiation/5 border-stage-negotiation/20' },
    won: { accent: 'bg-stage-won', surface: 'bg-stage-won/5 border-stage-won/20' },
    lost: { accent: 'bg-stage-lost', surface: 'bg-stage-lost/5 border-stage-lost/20' },
};


const daysSince = (iso: string | undefined) => {
    if (!iso) return null;
    const ms = Date.now() - new Date(iso).getTime();
    return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : null;
};

interface LeadKanbanProps {
    funnel: LeadFunnel;
    leads: Lead[];
    onEdit: (lead: Lead) => void;
    /** Applies a status locally (optimistic move and rollback). */
    onStatusChange: (leadId: string, status: string, lostReason: string | null) => void;
}

export function LeadKanban({ funnel, leads, onEdit, onStatusChange }: LeadKanbanProps) {
    const columns = useMemo(() => groupLeadsByStage(funnel, leads), [funnel, leads]);

    /** Move a lead, or set its exit reason when `lostReason` is given on a lost column. */
    const moveLead = async (leadId: string, status: string, lostReason: string | null = null) => {
        const lead = leads.find((item) => item.id === leadId);
        if (!lead) return;
        const sameColumn = leadStageKeyFor(funnel, lead.status) === status;
        if (sameColumn && (lead.lost_reason || null) === lostReason) return;
        const previous = { status: lead.status, reason: lead.lost_reason || null };
        onStatusChange(leadId, status, lostReason);
        try {
            const result = await updateLeadStage(leadId, status, lostReason);
            if (!result.success) throw new Error(result.error);
            const label = funnel.stages.find((stage) => stage.key === status)?.label || status;
            if (sameColumn) toast.success('Motivo registrado.');
            else if (leadStageKind(funnel, status) === 'lost') toast.success(`Lead movido para ${label}. Registre o motivo no cartão.`);
            else toast.success(`Lead movido para ${label}.`);
        } catch {
            onStatusChange(leadId, previous.status, previous.reason);
            toast.error('Não foi possível mover o lead.');
        }
    };

    const onDragEnd = (result: DropResult) => {
        const { destination, source, draggableId } = result;
        if (!destination || destination.droppableId === source.droppableId) return;
        void moveLead(draggableId, destination.droppableId);
    };

    return (
        <DragDropContext onDragEnd={onDragEnd}>
            <div role="region" aria-label="Quadro de leads" tabIndex={0} data-qa-region="leads-kanban" className="min-w-0 flex-1 overflow-visible pb-4 focus-ring xl:overflow-x-auto">
                <div className="flex min-h-[var(--ds-kanban-board-min-height)] flex-col gap-[var(--ds-stat-gap)] xl:flex-row">
                    {funnel.stages.map((stage) => {
                        const stageLeads = columns[stage.key] || [];
                        const tone = TONE_CLASSES[stage.tone];
                        return (
                            <section
                                key={stage.key}
                                data-qa-lead-stage={stage.key}
                                aria-label={`${stage.label}: ${stageLeads.length} leads`}
                                className="flex w-full shrink-0 flex-col xl:w-auto xl:grow xl:shrink xl:basis-[var(--ds-kanban-column-width)] xl:min-w-[var(--ds-kanban-column-min-width)]"
                            >
                                <header className="mb-2 rounded-[var(--radius-panel)] border border-border bg-card p-3 shadow-[var(--shadow-card)]">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex min-w-0 items-center gap-2">
                                            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${tone.accent}`} />
                                            <h3 className="ds-type-body font-semibold text-foreground [overflow-wrap:anywhere]">{stage.label}</h3>
                                        </div>
                                        <span className="ds-type-body font-semibold text-foreground">{stageLeads.length}</span>
                                    </div>
                                    <p className="mt-1 ds-type-label text-muted-foreground">{stage.description}</p>
                                </header>

                                <Droppable droppableId={stage.key}>
                                    {(provided, snapshot) => (
                                        <div
                                            ref={provided.innerRef}
                                            {...provided.droppableProps}
                                            className={`min-h-[var(--ds-kanban-column-min-height)] flex-1 space-y-2 rounded-[var(--radius-panel)] border p-2 transition-colors ${tone.surface} ${snapshot.isDraggingOver ? 'ring-2 ring-primary/30' : ''}`}
                                        >
                                            {stageLeads.map((lead, index) => (
                                                <LeadKanbanCard
                                                    key={lead.id}
                                                    lead={lead}
                                                    index={index}
                                                    funnel={funnel}
                                                    onEdit={onEdit}
                                                    onMove={moveLead}
                                                />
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
    funnel: LeadFunnel;
    onEdit: (lead: Lead) => void;
    onMove: (leadId: string, status: string, lostReason?: string | null) => void;
}

function LeadKanbanCard({ lead, index, funnel, onEdit, onMove }: LeadKanbanCardProps) {
    const name = lead.contact_name || lead.company || 'Lead sem nome';
    const company = lead.company && lead.company !== lead.contact_name ? lead.company : null;
    const source = lead.source || lead.origin || null;
    const phone = lead.mobile_phone || lead.phone;
    const whatsapp = whatsappDigits(phone);
    const age = daysSince(lead.created_at);
    const currentKey = leadStageKeyFor(funnel, lead.status);
    const selectId = `lead-stage-${lead.id}`;
    const reasonId = `lead-reason-${lead.id}`;
    const isLost = leadStageKind(funnel, currentKey) === 'lost';

    return (
        <Draggable draggableId={lead.id} index={index}>
            {(provided, snapshot) => (
                <article
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    aria-label={`Lead ${name}`}
                    data-qa-lead-card={lead.id}
                    className={`rounded-[var(--radius-panel)] border border-border bg-card p-3 shadow-[var(--shadow-card)] outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring ${snapshot.isDragging ? 'shadow-card-ui ring-2 ring-primary/30' : ''}`}
                >
                    <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                            <p className="ds-type-body font-semibold text-foreground [overflow-wrap:anywhere]">{name}</p>
                            {company && <p className="ds-type-label text-muted-foreground [overflow-wrap:anywhere]">{company}</p>}
                        </div>
                        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={`Editar ${name}`} onClick={() => onEdit(lead)}>
                            <Edit className="h-3.5 w-3.5" />
                        </Button>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 ds-type-label text-muted-foreground">
                        {source && (
                            <span className="inline-flex items-center gap-1"><Megaphone aria-hidden="true" className="h-3 w-3" />{source}</span>
                        )}
                        {lead.interest && <span>{lead.interest}</span>}
                        {age !== null && <span>{age === 0 ? 'Chegou hoje' : `Há ${age} ${age === 1 ? 'dia' : 'dias'}`}</span>}
                    </div>

                    {isLost && (
                        <div className="mt-2">
                            <label htmlFor={reasonId} className="sr-only">Motivo de saída de {name}</label>
                            <select
                                id={reasonId}
                                value={lead.lost_reason || ''}
                                onChange={(event) => onMove(lead.id, currentKey, event.target.value || null)}
                                className={`focus-ring h-8 w-full rounded-[var(--radius-control)] border bg-background px-2 ds-type-label text-foreground ${lead.lost_reason ? 'border-border' : 'border-destructive/50'}`}
                            >
                                <option value="">Motivo: escolher…</option>
                                {funnel.lossReasons.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                            </select>
                        </div>
                    )}

                    <div className="mt-3 flex items-center gap-2">
                        <label htmlFor={selectId} className="sr-only">Mover {name} para outra etapa</label>
                        <select
                            id={selectId}
                            value={currentKey}
                            onChange={(event) => onMove(lead.id, event.target.value)}
                            className="focus-ring h-8 min-w-0 flex-1 rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-label text-foreground"
                        >
                            {funnel.stages.map((stage) => (
                                <option key={stage.key} value={stage.key}>{stage.label}</option>
                            ))}
                        </select>
                        {whatsapp && (
                            <Button asChild variant="outline" size="icon" className="h-8 w-8 shrink-0">
                                <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" aria-label={`Abrir conversa de WhatsApp com ${name}`}>
                                    <MessageCircle className="h-4 w-4" />
                                </a>
                            </Button>
                        )}
                        {phone && !whatsapp && (
                            <Button asChild variant="outline" size="icon" className="h-8 w-8 shrink-0">
                                <a href={`tel:${phone}`} aria-label={`Ligar para ${name}`}><Phone className="h-4 w-4" /></a>
                            </Button>
                        )}
                    </div>
                </article>
            )}
        </Draggable>
    );
}
