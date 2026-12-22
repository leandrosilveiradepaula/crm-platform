'use client';

import { useEffect, useMemo, useState } from 'react';
import { NEW_PERSON_EVENT } from '@/components/layout/CareCommandBar';
import { Lead } from '@/types/lead';
import { LeadCard } from '@/components/leads/LeadCard';
import { LeadsTable } from '@/components/leads/LeadsTable';
import { LeadFormModal } from '@/components/leads/LeadFormModal';
import { LeadConversionModal } from '@/components/leads/LeadConversionModal';
import { LeadEnrichmentModal } from '@/components/leads/LeadEnrichmentModal';
import { LeadKanban, createLeadMover } from '@/components/leads/LeadKanban';
import { LeadDrawer } from '@/components/leads/LeadDrawer';
import { leadStageKeyFor, type LeadFunnel } from '@/config/lead-funnel';
import {
    EMPTY_LEAD_JOURNEY_FILTERS, LEAD_NO_OWNER, LEAD_PERIODS, leadFilterOptions, leadSourceLabel, leadSourceOf, matchesLeadJourneyFilters,
    type LeadJourneyFilters, type LeadMember, type LeadPeriodKey,
} from '@/config/lead-journey';
import { toast } from 'sonner';
import { deleteLead, type JourneyBoardContext } from '@/app/(dashboard)/leads/actions';
import { JourneyBoard, JourneyExits } from '@/components/leads/JourneyBoard';
import { JourneyList } from '@/components/leads/JourneyList';
import { addLeadTag, leadTagOptions, matchesLeadQualifiers, type LeadBulkChange } from '@/config/lead-tags';
import { usePermissions } from '@/hooks/usePermissions';
import {
    JOURNEY_QUICK_FILTERS, JOURNEY_QUICK_FILTER_LABELS, journeyCardState, matchesJourneyQuickFilter, type JourneyQuickFilter,
} from '@/config/journey-board';
import { BarChart3, DoorOpen, KanbanSquare, List, Plus, Search, Users, Target, TrendingUp, Zap } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { ViewToggle, type BoardViewMode } from '@/components/ui/ViewToggle';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { FilterBar } from '@/components/layout/FilterBar';
import { DirectoryResults } from '@/components/layout/DirectoryResults';
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';

interface LeadsClientPageProps {
    initialLeads: Lead[];
    funnel: LeadFunnel;
    /** Active members of the organization (lead owners). */
    members?: LeadMember[];
    /** Opens this lead's drawer on arrival (link from the service inbox). */
    initialLeadId?: string;
    /** Care layout: show the journey board with this context. */
    board?: JourneyBoardContext | null;
    /** Services offered as the lead's interest; empty uses the product lines. */
    interestOptions?: string[];
    /** Opens the new contact form on arrival (header search "Novo contato"). */
    openNewForm?: boolean;
}

export function LeadsClientPage({ initialLeads, funnel, members = [], initialLeadId, board = null, interestOptions = [], openNewForm = false }: LeadsClientPageProps) {
    const [leads] = useState<Lead[]>(initialLeads);
    // Local changes (Kanban moves, notes) applied on top of the loaded leads.
    const [leadPatches, setLeadPatches] = useState<Record<string, Partial<Lead>>>({});
    // Leads deleted or erased in this session leave the board right away.
    const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(() => new Set());
    const currentLeads = useMemo(
        () => leads.filter(lead => !removedIds.has(lead.id))
            .map(lead => (leadPatches[lead.id] ? { ...lead, ...leadPatches[lead.id] } : lead)),
        [leads, leadPatches, removedIds]
    );
    const removeLead = (leadId: string) => setRemovedIds(current => new Set(current).add(leadId));
    const patchLead = (leadId: string, patch: Partial<Lead>) =>
        setLeadPatches(current => ({ ...current, [leadId]: { ...current[leadId], ...patch } }));
    const [historyVersion, setHistoryVersion] = useState(0);
    const moveLead = createLeadMover(funnel, currentLeads, (leadId, status, lostReason) => patchLead(leadId, { status, lost_reason: lostReason }), () => setHistoryVersion(v => v + 1));
    const [drawerLeadId, setDrawerLeadId] = useState<string | null>(initialLeadId && initialLeads.some(lead => lead.id === initialLeadId) ? initialLeadId : null);
    const drawerLead = drawerLeadId ? currentLeads.find(lead => lead.id === drawerLeadId) || null : null;
    const [newLeadStatus, setNewLeadStatus] = useState<string | undefined>(undefined);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');
    const [filterInterest, setFilterInterest] = useState('all');
    const [journey, setJourney] = useState<LeadJourneyFilters>(EMPTY_LEAD_JOURNEY_FILTERS);
    const setJourneyFilter = (patch: Partial<LeadJourneyFilters>) => setJourney(current => ({ ...current, ...patch }));
    const personModel = funnel.contactModel === 'person';
    const [view, setView] = useState<BoardViewMode>('board');
    const [quick, setQuick] = useState<JourneyQuickFilter>('all');
    const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
    const [exitsOpen, setExitsOpen] = useState(false);
    const [careView, setCareView] = useState<'board' | 'list'>('board');
    const [qualifiers, setQualifiers] = useState({ temperature: 'all', tag: 'all' });
    const { can } = usePermissions();
    const tagOptions = useMemo(() => leadTagOptions(currentLeads), [currentLeads]);
    const tagsInUse = useMemo(() => leadTagOptions(currentLeads, []), [currentLeads]);
    const applyBulk = (leadIds: string[], change: LeadBulkChange) => {
        if (change.kind === 'stage') {
            for (const id of leadIds) patchLead(id, { status: change.status, lost_reason: null });
            setHistoryVersion(v => v + 1);
        } else if (change.kind === 'owner') {
            for (const id of leadIds) patchLead(id, { owner_id: change.ownerId });
        } else if (change.kind === 'temperature') {
            for (const id of leadIds) patchLead(id, { temperature: change.temperature });
        } else {
            for (const id of leadIds) {
                const lead = currentLeads.find(item => item.id === id);
                patchLead(id, { tags: addLeadTag(lead?.tags, change.tag) });
            }
        }
    };
    const boardNow = useMemo(() => (board ? Date.parse(board.serverNow) : 0), [board]);
    const cardState = (lead: Lead) => journeyCardState(funnel, lead, {
        lastMoves: board?.lastMoves || {}, appointments: board?.appointments || {}, now: boardNow,
    });

    // Modal States
    const [isFormOpen, setIsFormOpen] = useState(openNewForm);
    const [isConversionOpen, setIsConversionOpen] = useState(false);
    const [isEnrichOpen, setIsEnrichOpen] = useState(false);
    const [selectedLead, setSelectedLead] = useState<Lead | undefined>(undefined);
    useEffect(() => {
        const open = () => { setSelectedLead(undefined); setNewLeadStatus(undefined); setIsFormOpen(true); };
        window.addEventListener(NEW_PERSON_EVENT, open);
        return () => window.removeEventListener(NEW_PERSON_EVENT, open);
    }, []);

    // Advanced Metrics
    const topInterest = Object.entries(
        leads.reduce((acc, l) => {
            if (l.interest) acc[l.interest] = (acc[l.interest] || 0) + 1;
            return acc;
        }, {} as Record<string, number>)
    ).sort((a, b) => b[1] - a[1])[0]?.[0] || 'N/A';

    const topCity = Object.entries(
        leads.reduce((acc, l) => {
            if (l.city) acc[l.city] = (acc[l.city] || 0) + 1;
            return acc;
        }, {} as Record<string, number>)
    ).sort((a, b) => b[1] - a[1])[0]?.[0] || 'N/A';

    const topSource = Object.entries(
        leads.reduce((acc, l) => {
            const source = leadSourceOf(l);
            if (source) acc[source] = (acc[source] || 0) + 1;
            return acc;
        }, {} as Record<string, number>)
    ).sort((a, b) => b[1] - a[1])[0]?.[0] || 'N/A';
    const topSourceLabel = leadSourceLabel(topSource, personModel);

    // Unique Interests for filter
    const uniqueInterests = Array.from(new Set(leads.map(l => l.interest).filter(Boolean))).sort();

    const filteredLeads = currentLeads.filter(lead => {
        const matchesSearch = (lead.contact_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
            (lead.company || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
            (lead.email || '').toLowerCase().includes(searchTerm.toLowerCase());
        const matchesStatus = filterStatus === 'all' || leadStageKeyFor(funnel, lead.status) === filterStatus;
        const matchesInterest = filterInterest === 'all' || lead.interest === filterInterest;
        return matchesSearch && matchesStatus && matchesInterest && matchesLeadJourneyFilters(lead, journey) && matchesLeadQualifiers(lead, qualifiers);
    });
    const sourceOptions = leadFilterOptions(leads, leadSourceOf);
    const unitOptions = leadFilterOptions(leads, lead => lead.unit);

    const clearFilters = () => { setSearchTerm(''); setFilterStatus('all'); setFilterInterest('all'); setJourney(EMPTY_LEAD_JOURNEY_FILTERS); setQualifiers({ temperature: 'all', tag: 'all' }); };

    const handleEdit = (lead: Lead) => {
        setSelectedLead(lead);
        setIsFormOpen(true);
    };

    const handleConvert = (lead: Lead) => {
        // People are not converted into companies: the lead moves to the won column.
        if (personModel) {
            const won = funnel.stages.find(stage => stage.kind === 'won');
            if (won) void moveLead(lead.id, won.key); else toast.error('O funil não tem etapa final.');
            return;
        }
        setSelectedLead(lead);
        setIsConversionOpen(true);
    };

    const handleEnrich = (lead: Lead) => {
        setSelectedLead(lead);
        setIsEnrichOpen(true);
    };

    const onEnrichSubmit = (data: any) => {
        // Here you would typically update the lead in the backend using the enriched data
        console.log('Enriched Data:', data);
        // For visual feedback, we could assume we updated it locally
    };

    const handleDelete = async (lead: Lead) => {
        if (confirm(`Tem certeza que deseja apagar o lead "${lead.contact_name}"?`)) {
            try {
                await deleteLead(lead.id);
                removeLead(lead.id);
                toast.success(personModel ? 'Contato excluído.' : 'Lead excluído.');
            } catch {
                toast.error(personModel ? 'Você não tem permissão para excluir contatos, ou não foi possível excluir agora.' : 'Você não tem permissão para excluir leads, ou não foi possível excluir agora.');
            }
        }
    };

    const handleCloseForm = () => {
        setIsFormOpen(false);
        setNewLeadStatus(undefined);
        setSelectedLead(undefined);
    };

    const handleCloseConversion = () => {
        setIsConversionOpen(false);
        setSelectedLead(undefined);
    };

    const handleCloseEnrich = () => {
        setIsEnrichOpen(false);
        setSelectedLead(undefined);
    };

    const stats: StatItem[] = [
        {
            label: personModel ? "Total de pessoas" : "Total de Leads",
            value: leads.length,
            description: personModel ? "Pessoas na jornada" : "Base completa",
            icon: Users,
            tone: 'primary',
        },
        personModel ? {
            label: "Sem Responsável",
            value: currentLeads.filter(l => !l.owner_id && !l.owner?.trim()).length,
            description: "Pessoas sem responsável",
            icon: Target,
            tone: 'success',
        } : {
            label: "Interesse Principal",
            value: topInterest,
            description: "Maior volume",
            icon: Target,
            tone: 'success',
        },
        personModel ? {
            label: "Origem Principal",
            value: topSourceLabel,
            description: "Canal com mais pessoas",
            icon: TrendingUp,
            tone: 'info',
        } : {
            label: "Cidade Principal",
            value: topCity,
            description: "Localização chave",
            icon: TrendingUp,
            tone: 'info',
        },
        {
            label: personModel ? "Chegadas (mês)" : "Novos (Mês)",
            value: leads.filter(l => {
                const d = new Date(l.created_at);
                const now = new Date();
                return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
            }).length,
            description: personModel ? "Pessoas que chegaram neste mês" : "Aquisição recente",
            icon: Zap,
            tone: 'primary',
        }
    ];

    const hasFilters = searchTerm !== '' || filterStatus !== 'all' || filterInterest !== 'all'
        || journey.source !== 'all' || journey.unit !== 'all' || journey.owner !== 'all' || journey.period !== 'all'
        || qualifiers.temperature !== 'all' || qualifiers.tag !== 'all';

    const dialogs = (
        <>
            <LeadFormModal
                isOpen={isFormOpen}
                onClose={handleCloseForm}
                lead={selectedLead}
                contactModel={funnel.contactModel}
                defaultStatus={newLeadStatus}
                interestOptions={interestOptions}
            />

            <LeadDrawer
                lead={drawerLead}
                funnel={funnel}
                onClose={() => setDrawerLeadId(null)}
                onEdit={lead => { setDrawerLeadId(null); handleEdit(lead); }}
                onMove={moveLead}
                members={members}
                historyVersion={historyVersion}
                onOwnerChanged={(leadId, ownerId) => patchLead(leadId, { owner_id: ownerId })}
                onNotesSaved={(leadId, notes) => patchLead(leadId, { notes })}
                onErased={(leadId) => { setDrawerLeadId(null); removeLead(leadId); }}
                tagOptions={tagOptions}
                onQualifiersChanged={(leadId, patch) => patchLead(leadId, patch)}
            />

            {selectedLead && (
                <LeadConversionModal
                    isOpen={isConversionOpen}
                    onClose={handleCloseConversion}
                    lead={selectedLead}
                />
            )}

            {selectedLead && isEnrichOpen && (
                <LeadEnrichmentModal
                    key={selectedLead.id}
                    isOpen={isEnrichOpen}
                    onClose={handleCloseEnrich}
                    onEnrich={onEnrichSubmit}
                    initialCompany={selectedLead.company}
                    initialWebsite={''} // Add website if avail on lead
                />
            )}
        </>
    );

    if (board) {
        const lostKeys = new Set(funnel.stages.filter(stage => stage.kind === 'lost').map(stage => stage.key));
        const boardLeads = filteredLeads.filter(lead => !lostKeys.has(leadStageKeyFor(funnel, lead.status))
            && matchesJourneyQuickFilter(quick, lead, cardState(lead), board.userId));
        const exits = filteredLeads.filter(lead => lostKeys.has(leadStageKeyFor(funnel, lead.status)));
        const inJourney = currentLeads.filter(lead => !lostKeys.has(leadStageKeyFor(funnel, lead.status))).length;
        const exitLabel = funnel.stages.find(stage => stage.kind === 'lost')?.label || 'Saíram';
        const quickActive = quick !== 'all';
        return (
            <div className="flex-1 space-y-4 pb-10">
                <PageHeader title="Jornada" description={inJourney === 1 ? '1 pessoa na jornada' : `${inJourney} pessoas na jornada`}>
                    <Button onClick={() => { setSelectedLead(undefined); setIsFormOpen(true); }} size="lg">
                        <Plus />
                        Novo contato
                    </Button>
                </PageHeader>

                <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
                    <div className="relative w-full xl:max-w-xs">
                        <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <ThemeInput aria-label="Buscar pessoa" placeholder="Buscar pessoa" className="h-10 w-full pl-9" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
                    </div>
                    <div role="group" aria-label="Mostrar" tabIndex={0} className="focus-ring flex min-w-0 gap-1.5 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
                        {JOURNEY_QUICK_FILTERS.map(item => (
                            <button key={item} type="button" aria-pressed={quick === item} onClick={() => setQuick(item)}
                                className={`focus-ring shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 ds-type-label font-semibold transition-colors ${quick === item ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-muted-foreground hover:text-foreground'}`}>
                                {JOURNEY_QUICK_FILTER_LABELS[item]}
                            </button>
                        ))}
                    </div>
                    <p className="ds-type-label text-muted-foreground md:hidden">Deslize as opções para ver mais filtros rápidos.</p>
                    <button type="button" className="focus-ring rounded-[var(--radius-control)] border border-border bg-card px-3 py-2 text-left ds-type-label font-semibold md:hidden" aria-expanded={mobileFiltersOpen} aria-controls="journey-extra-filters" onClick={() => setMobileFiltersOpen(open => !open)}>
                        Filtros {mobileFiltersOpen ? '−' : '+'}
                    </button>
                    <div className="flex flex-wrap gap-2 ds-type-label text-muted-foreground md:hidden" aria-label="Filtros ativos">
                        {journey.source !== 'all' && <span>Origem: {leadSourceLabel(journey.source, personModel)}</span>}
                        {journey.unit !== 'all' && <span>Unidade: {journey.unit}</span>}
                        {journey.owner !== 'all' && <span>Responsável: {members.find(member => member.id === journey.owner)?.name ?? (journey.owner === LEAD_NO_OWNER ? 'Sem responsável' : journey.owner)}</span>}
                        {qualifiers.tag !== 'all' && <span>Etiqueta: {qualifiers.tag}</span>}
                    </div>
                    <div id="journey-extra-filters" className={`${mobileFiltersOpen ? 'flex' : 'hidden'} min-w-0 flex-wrap items-center gap-2 md:flex xl:flex-nowrap`}>
                        {sourceOptions.length > 0 && (
                            <ThemeSelect aria-label="Filtrar por origem" value={journey.source} onChange={e => setJourneyFilter({ source: e.target.value })} fullWidth={false} className="h-10 min-w-0 flex-1 basis-[8rem] md:flex-none md:w-auto">
                                <option value="all">Origem: todas</option>
                                {sourceOptions.map(source => <option key={source} value={source}>{leadSourceLabel(source, personModel)}</option>)}
                            </ThemeSelect>
                        )}
                        {unitOptions.length > 0 && (
                            <ThemeSelect aria-label="Filtrar por unidade" value={journey.unit} onChange={e => setJourneyFilter({ unit: e.target.value })} fullWidth={false} className="h-10 min-w-0 flex-1 basis-[8rem] md:flex-none md:w-auto">
                                <option value="all">Unidade: todas</option>
                                {unitOptions.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                            </ThemeSelect>
                        )}
                        <ThemeSelect aria-label="Filtrar por responsável" value={journey.owner} onChange={e => setJourneyFilter({ owner: e.target.value })} fullWidth={false} className="h-10 min-w-0 flex-1 basis-[8rem] md:flex-none md:w-auto">
                            <option value="all">Responsável: todos</option>
                            <option value={LEAD_NO_OWNER}>Sem responsável</option>
                            {members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
                        </ThemeSelect>
                        {tagsInUse.length > 0 && (
                            <ThemeSelect aria-label="Filtrar por etiqueta" value={qualifiers.tag} onChange={e => setQualifiers(current => ({ ...current, tag: e.target.value }))} fullWidth={false} className="h-10 min-w-0 flex-1 basis-[8rem] md:flex-none md:w-auto">
                                <option value="all">Etiqueta: todas</option>
                                {tagsInUse.map(tag => <option key={tag} value={tag}>{tag}</option>)}
                            </ThemeSelect>
                        )}
                    </div>
                    <div role="group" aria-label="Visualização" className="flex shrink-0 rounded-[var(--radius-control)] border border-border bg-card p-0.5 xl:ml-auto" data-qa-region="journey-view-toggle">
                        {([['board', 'Quadro', KanbanSquare], ['list', 'Lista', List]] as const).map(([key, label, Icon]) => (
                            <button key={key} type="button" aria-pressed={careView === key} onClick={() => setCareView(key)}
                                className={`focus-ring inline-flex items-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-3 py-1.5 ds-type-label font-semibold transition-colors ${careView === key ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'}`}>
                                <Icon aria-hidden="true" className="size-4" />{label}
                            </button>
                        ))}
                    </div>
                    <Button type="button" variant="outline" onClick={() => setExitsOpen(true)}>
                        <DoorOpen /> {exitLabel} · {exits.length}
                    </Button>
                </div>

                {(hasFilters || quickActive) && (
                    <DirectoryResults shown={boardLeads.length} total={inJourney} hasFilters onReset={() => { clearFilters(); setQuick('all'); }} resetLabel="Limpar filtros" />
                )}

                {currentLeads.length === 0 ? (
                    <PremiumEmptyState icon={Users} title="Ninguém na jornada ainda" description="Os contatos chegam aqui pelo WhatsApp, pelo site ou cadastrados pela equipe." actionLabel="Novo contato" onAction={() => setIsFormOpen(true)} />
                ) : careView === 'list' ? (
                    <JourneyList funnel={funnel} leads={filteredLeads.filter(lead => matchesJourneyQuickFilter(quick, lead, cardState(lead), board.userId))}
                        members={members} cardState={cardState} timeZone={board.timeZone} now={boardNow} canEdit={can('leads:edit')}
                        onOpen={lead => setDrawerLeadId(lead.id)} onApplied={applyBulk} />
                ) : (
                    <JourneyBoard funnel={funnel} leads={boardLeads} members={members} cardState={cardState} timeZone={board.timeZone} now={boardNow}
                        onOpen={lead => setDrawerLeadId(lead.id)} onMove={(leadId, status) => void moveLead(leadId, status)} />
                )}

                <JourneyExits funnel={funnel} leads={exits} open={exitsOpen} onOpenChange={setExitsOpen}
                    onOpenLead={lead => { setExitsOpen(false); setDrawerLeadId(lead.id); }} />
                {dialogs}
            </div>
        );
    }

    return (
        <div className="flex-1 space-y-6 pb-10">
            <PageHeader
                title="Gestão de Leads"
                description="Capture, qualifique e converta interessados em clientes."
            >
                <Button asChild variant="outline" size="lg">
                    <Link href="/leads/indicadores"><BarChart3 /> Indicadores</Link>
                </Button>
                <Button onClick={() => setIsFormOpen(true)} size="lg">
                    <Plus />
                    Novo Lead
                </Button>
            </PageHeader>

            <StatsGrid density="directory" items={stats} />

            <FilterBar>
                <div className="relative flex-1 w-full group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                    <ThemeInput
                        aria-label={personModel ? 'Buscar pessoas' : 'Buscar leads'}
                        placeholder={personModel ? 'Buscar pessoas por nome, telefone ou e-mail...' : 'Buscar leads por nome, empresa ou email...'}
                        className="h-10 w-full pl-11"
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                    />
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto">
                    <ThemeSelect
                        aria-label={personModel ? 'Filtrar pessoas por etapa' : 'Filtrar leads por status'}
                        value={filterStatus}
                        onChange={e => setFilterStatus(e.target.value)}
                        className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none"
                    >
                        <option value="all">Etapa: Todas</option>
                        {funnel.stages.map(stage => (
                            <option key={stage.key} value={stage.key}>{stage.label}</option>
                        ))}
                    </ThemeSelect>

                    {uniqueInterests.length > 0 && (
                        <ThemeSelect
                            aria-label="Filtrar leads por interesse"
                            value={filterInterest}
                            onChange={e => setFilterInterest(e.target.value)}
                            className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none"
                        >
                            <option value="all">Interesse: Todos</option>
                            {uniqueInterests.map(interest => (
                                <option key={interest} value={interest || ''}>{interest}</option>
                            ))}
                        </ThemeSelect>
                    )}

                    {sourceOptions.length > 0 && (
                        <ThemeSelect aria-label={personModel ? 'Filtrar pessoas por origem' : 'Filtrar leads por origem'} value={journey.source} onChange={e => setJourneyFilter({ source: e.target.value })} className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none">
                            <option value="all">Origem: Todas</option>
                            {sourceOptions.map(source => <option key={source} value={source}>{leadSourceLabel(source, personModel)}</option>)}
                        </ThemeSelect>
                    )}

                    {unitOptions.length > 0 && (
                        <ThemeSelect aria-label="Filtrar leads por unidade" value={journey.unit} onChange={e => setJourneyFilter({ unit: e.target.value })} className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none">
                            <option value="all">Unidade: Todas</option>
                            {unitOptions.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                        </ThemeSelect>
                    )}

                    <ThemeSelect aria-label="Filtrar leads por responsável" value={journey.owner} onChange={e => setJourneyFilter({ owner: e.target.value })} className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none">
                        <option value="all">Responsável: Todos</option>
                        <option value={LEAD_NO_OWNER}>Sem responsável</option>
                        {members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
                    </ThemeSelect>

                    <ThemeSelect aria-label="Filtrar leads por data de chegada" value={journey.period} onChange={e => setJourneyFilter({ period: e.target.value as LeadPeriodKey })} className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none">
                        {LEAD_PERIODS.map(period => <option key={period.key} value={period.key}>{period.key === 'all' ? 'Chegada: Qualquer data' : `Chegada: ${period.label}`}</option>)}
                    </ThemeSelect>

                    <ViewToggle view={view} onViewChange={setView} boardLabel="Visualização em quadro (Kanban)" />
                </div>
            </FilterBar>

            <DirectoryResults shown={filteredLeads.length} total={leads.length} hasFilters={hasFilters} onReset={clearFilters} resetLabel="Limpar filtros de leads" />

            {filteredLeads.length > 0 && (view === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 pb-20">
                    {filteredLeads.map(lead => (
                        <LeadCard
                            key={lead.id}
                            lead={lead}
                            onEdit={handleEdit}
                            onDelete={handleDelete}
                            onConvert={handleConvert}
                            onEnrich={handleEnrich}
                            funnel={funnel}
                        />
                    ))}
                </div>
            ) : view === 'list' ? (
                <LeadsTable
                    onEnrich={handleEnrich}
                    leads={filteredLeads}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                    onConvert={handleConvert}
                    funnel={funnel}
                />
            ) : (
                <LeadKanban
                    funnel={funnel}
                    leads={filteredLeads}
                    onOpen={lead => setDrawerLeadId(lead.id)}
                    onCreate={status => { setSelectedLead(undefined); setNewLeadStatus(status); setIsFormOpen(true); }}
                    onMove={moveLead}
                    members={members}
                />
            ))}

            {filteredLeads.length === 0 && (
                <PremiumEmptyState
                    icon={Users}
                    title="Nenhum lead encontrado"
                    description={leads.length === 0 ? 'Cadastre o primeiro lead para começar a qualificação.' : 'Ajuste ou limpe os filtros para ver outros leads.'}
                    actionLabel={leads.length === 0 ? 'Novo lead' : undefined}
                    onAction={leads.length === 0 ? () => setIsFormOpen(true) : undefined}
                />
            )}

            {dialogs}
        </div>
    );
}
