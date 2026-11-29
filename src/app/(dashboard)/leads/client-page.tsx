'use client';

import { useMemo, useState } from 'react';
import { Lead } from '@/types/lead';
import { LeadCard } from '@/components/leads/LeadCard';
import { LeadsTable } from '@/components/leads/LeadsTable';
import { LeadFormModal } from '@/components/leads/LeadFormModal';
import { LeadConversionModal } from '@/components/leads/LeadConversionModal';
import { LeadEnrichmentModal } from '@/components/leads/LeadEnrichmentModal';
import { LeadKanban, createLeadMover } from '@/components/leads/LeadKanban';
import { LeadDrawer } from '@/components/leads/LeadDrawer';
import { leadStageKeyFor, type LeadFunnel } from '@/config/lead-funnel';
import { deleteLead } from '@/app/(dashboard)/leads/actions';
import { Plus, Search, Users, Target, TrendingUp, Zap } from 'lucide-react';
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
    /** Opens this lead's drawer on arrival (link from the service inbox). */
    initialLeadId?: string;
}

export function LeadsClientPage({ initialLeads, funnel, initialLeadId }: LeadsClientPageProps) {
    const [leads] = useState<Lead[]>(initialLeads);
    // Local changes (Kanban moves, notes) applied on top of the loaded leads.
    const [leadPatches, setLeadPatches] = useState<Record<string, Partial<Lead>>>({});
    const currentLeads = useMemo(
        () => leads.map(lead => (leadPatches[lead.id] ? { ...lead, ...leadPatches[lead.id] } : lead)),
        [leads, leadPatches]
    );
    const patchLead = (leadId: string, patch: Partial<Lead>) =>
        setLeadPatches(current => ({ ...current, [leadId]: { ...current[leadId], ...patch } }));
    const moveLead = createLeadMover(funnel, currentLeads, (leadId, status, lostReason) => patchLead(leadId, { status, lost_reason: lostReason }));
    const [drawerLeadId, setDrawerLeadId] = useState<string | null>(initialLeadId && initialLeads.some(lead => lead.id === initialLeadId) ? initialLeadId : null);
    const drawerLead = drawerLeadId ? currentLeads.find(lead => lead.id === drawerLeadId) || null : null;
    const [newLeadStatus, setNewLeadStatus] = useState<string | undefined>(undefined);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');
    const [filterInterest, setFilterInterest] = useState('all');
    const [view, setView] = useState<BoardViewMode>('board');

    // Modal States
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [isConversionOpen, setIsConversionOpen] = useState(false);
    const [isEnrichOpen, setIsEnrichOpen] = useState(false);
    const [selectedLead, setSelectedLead] = useState<Lead | undefined>(undefined);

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

    // Unique Interests for filter
    const uniqueInterests = Array.from(new Set(leads.map(l => l.interest).filter(Boolean))).sort();

    const filteredLeads = currentLeads.filter(lead => {
        const matchesSearch = (lead.contact_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
            (lead.company || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
            (lead.email || '').toLowerCase().includes(searchTerm.toLowerCase());
        const matchesStatus = filterStatus === 'all' || leadStageKeyFor(funnel, lead.status) === filterStatus;
        const matchesInterest = filterInterest === 'all' || lead.interest === filterInterest;
        return matchesSearch && matchesStatus && matchesInterest;
    });

    const clearFilters = () => { setSearchTerm(''); setFilterStatus('all'); setFilterInterest('all'); };

    const handleEdit = (lead: Lead) => {
        setSelectedLead(lead);
        setIsFormOpen(true);
    };

    const handleConvert = (lead: Lead) => {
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
            await deleteLead(lead.id);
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
            label: "Total de Leads",
            value: leads.length,
            description: "Base completa",
            icon: Users,
            tone: 'primary',
        },
        {
            label: "Interesse Principal",
            value: topInterest,
            description: "Maior volume",
            icon: Target,
            tone: 'success',
        },
        {
            label: "Cidade Principal",
            value: topCity,
            description: "Localização chave",
            icon: TrendingUp,
            tone: 'info',
        },
        {
            label: "Novos (Mês)",
            value: leads.filter(l => {
                const d = new Date(l.created_at);
                const now = new Date();
                return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
            }).length,
            description: "Aquisição recente",
            icon: Zap,
            tone: 'primary',
        }
    ];

    const hasFilters = searchTerm !== '' || filterStatus !== 'all' || filterInterest !== 'all';

    return (
        <div className="flex-1 space-y-6 pb-10">
            <PageHeader
                title="Gestão de Leads"
                description="Capture, qualifique e converta interessados em clientes."
            >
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
                        aria-label="Buscar leads"
                        placeholder="Buscar leads por nome, empresa ou email..."
                        className="h-10 w-full pl-11"
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                    />
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto">
                    <ThemeSelect
                        aria-label="Filtrar leads por status"
                        value={filterStatus}
                        onChange={e => setFilterStatus(e.target.value)}
                        className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none"
                    >
                        <option value="all">Etapa: Todas</option>
                        {funnel.stages.map(stage => (
                            <option key={stage.key} value={stage.key}>{stage.label}</option>
                        ))}
                    </ThemeSelect>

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

            <LeadFormModal
                isOpen={isFormOpen}
                onClose={handleCloseForm}
                lead={selectedLead}
                contactModel={funnel.contactModel}
                defaultStatus={newLeadStatus}
            />

            <LeadDrawer
                lead={drawerLead}
                funnel={funnel}
                onClose={() => setDrawerLeadId(null)}
                onEdit={lead => { setDrawerLeadId(null); handleEdit(lead); }}
                onMove={moveLead}
                onNotesSaved={(leadId, notes) => patchLead(leadId, { notes })}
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
        </div>
    );
}
