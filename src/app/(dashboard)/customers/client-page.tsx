'use client';

import { useState, useMemo } from 'react';
import { type Account } from '@/types/account';
import { CustomerCard } from '@/components/customers/CustomerCard';
import { CustomersTable } from '@/components/customers/CustomersTable';
import { Button } from '@/components/ui/button';
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';
import { Plus, Search, Download, Building, Briefcase, MapPin, User, X, FileSpreadsheet } from 'lucide-react';
import { deleteAccount } from '@/app/(dashboard)/customers/actions';
import { useRouter } from 'next/navigation';
import { ViewToggle, type ViewMode } from '@/components/ui/ViewToggle';

import { CustomerFormModal } from '@/components/customers/CustomerFormModal';
import { ViewAccountModal } from '@/components/customers/ViewAccountModal';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { FilterBar } from '@/components/layout/FilterBar';
import { DirectoryResults } from '@/components/layout/DirectoryResults';
import { ImportCustomersModal } from '@/components/customers/ImportCustomersModal';
import { useVocabulary } from '@/components/providers/VocabularyProvider';
import { RELATIONSHIP_TYPE_MANUFACTURER, RELATIONSHIP_TYPE_SUPPLIER } from '@/config/vocabulary';

interface CustomersClientPageProps {
    initialAccounts: Account[];
}

export default function CustomersClientPage({ initialAccounts }: CustomersClientPageProps) {
    const vocabulary = useVocabulary();
    const router = useRouter();
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('Todos');
    const [segmentFilter, setSegmentFilter] = useState('Todos');
    const [relationshipFilter, setRelationshipFilter] = useState('Todos');
    const [view, setView] = useState<ViewMode>('cards');

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingAccount, setEditingAccount] = useState<Account | null>(null);
    const [viewingAccount, setViewingAccount] = useState<Account | null>(null);
    const [isViewModalOpen, setIsViewModalOpen] = useState(false);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);

    // Get unique segments for filter
    const uniqueSegments = useMemo(() => {
        return Array.from(new Set(initialAccounts.map(c => c.segment).filter(Boolean)));
    }, [initialAccounts]);

    // Filtering Logic
    const filteredAccounts = useMemo(() => {
        return initialAccounts.filter(acc => {
            const matchesSearch = searchTerm === '' ||
                acc.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                acc.cnpj?.includes(searchTerm) ||
                acc.city?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                acc.segment?.toLowerCase().includes(searchTerm.toLowerCase());

            const matchesStatus = statusFilter === 'Todos' || acc.status === statusFilter;
            const matchesSegment = segmentFilter === 'Todos' || acc.segment === segmentFilter;
            const matchesRelationship = relationshipFilter === 'Todos' || (acc.relationship_type || 'Cliente') === relationshipFilter;

            return matchesSearch && matchesStatus && matchesSegment && matchesRelationship;
        });
    }, [initialAccounts, searchTerm, statusFilter, segmentFilter, relationshipFilter]);

    const handleDelete = async (id: string) => {
        if (confirm('Tem certeza que deseja remover este cliente?')) {
            await deleteAccount(id);
            router.refresh();
        }
    };

    const handleEdit = (customer: Account) => {
        setEditingAccount(customer);
        setIsModalOpen(true);
    };

    const handleView = (customer: Account) => {
        setViewingAccount(customer);
        setIsViewModalOpen(true);
    };

    const handleCreate = () => {
        setEditingAccount(null);
        setIsModalOpen(true);
    };

    const clearFilters = () => {
        setSearchTerm('');
        setStatusFilter('Todos');
        setSegmentFilter('Todos');
        setRelationshipFilter('Todos');
    };

    // Calculate Top Segment
    const topSegment = useMemo(() => {
        const segments = initialAccounts.map(c => c.segment).filter(Boolean);
        if (segments.length === 0) return 'N/A';
        return segments.sort((a, b) =>
            segments.filter(v => v === a).length - segments.filter(v => v === b).length
        ).pop();
    }, [initialAccounts]);

    // Calculate Top City
    const topCity = useMemo(() => {
        const cities = initialAccounts.map(c => c.city).filter(Boolean);
        if (cities.length === 0) return 'N/A';
        return cities.sort((a, b) =>
            cities.filter(v => v === a).length - cities.filter(v => v === b).length
        ).pop();
    }, [initialAccounts]);

    const hasFilters = searchTerm !== '' || statusFilter !== 'Todos' || segmentFilter !== 'Todos' || relationshipFilter !== 'Todos';

    return (
        <div className="space-y-6 pb-10">
            {/* Header */}
            <PageHeader
                title="Minhas Empresas"
                description="Base de empresas, parceiros e fornecedores."
            >
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => setIsImportModalOpen(true)}>
                        <FileSpreadsheet />
                        Importar Planilha
                    </Button>
                    <Button variant="outline" disabled aria-label="Exportação CSV indisponível">
                        <Download />
                        CSV indisponível
                    </Button>
                    <Button size="lg" onClick={handleCreate}>
                        <Plus />
                        Novo Cadastro
                    </Button>
                </div>
            </PageHeader>

            {/* KPIs Dashboard */}
            <StatsGrid density="directory" items={[
                {
                    label: "Empresas Ativas",
                    value: initialAccounts.filter(c => c.status === 'Ativo').length,
                    description: `de ${initialAccounts.length} total`,
                    icon: Building,
                    tone: 'primary'
                },
                {
                    label: "Segmento Principal",
                    value: topSegment || 'N/A',
                    description: `${uniqueSegments.length} segmentos`,
                    icon: Briefcase,
                    tone: 'info'
                },
                {
                    label: "Cidade Principal",
                    value: topCity || 'N/A',
                    description: `${Array.from(new Set(initialAccounts.map(c => c.city).filter(Boolean))).length} cidades`,
                    icon: MapPin,
                    tone: 'success'
                },
                {
                    label: "Total de Contatos",
                    value: initialAccounts.reduce((sum, c) => sum + (c.contacts?.length || 0), 0),
                    description: `Média ${(initialAccounts.length > 0 ? (initialAccounts.reduce((sum, c) => sum + (c.contacts?.length || 0), 0) / initialAccounts.length).toFixed(1) : 0)} por empresa`,
                    icon: User,
                    tone: 'warning'
                }
            ]} />

            {/* Filters */}
            <FilterBar>
                <div className="relative flex-1 w-full group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                    <ThemeInput
                        aria-label="Buscar empresas"
                        placeholder="Buscar por nome, cidade ou segmento..."
                        className="h-10 w-full pl-11"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>
                <div className="grid w-full grid-cols-1 gap-3 px-2 sm:grid-cols-2 lg:w-auto xl:flex xl:items-center">
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                        <SelectTrigger aria-label="Filtrar empresas por status" className="w-full xl:w-[140px] text-muted-foreground hover:text-foreground font-bold h-11 rounded-[var(--radius-control)] text-body-ui bg-surface-raised border-border hover:bg-muted transition-colors">
                            <SelectValue placeholder="Status" />
                        </SelectTrigger>
                        <SelectContent className="bg-popover border-border text-popover-foreground">
                            <SelectItem value="Todos">Status: Todos</SelectItem>
                            <SelectItem value="Ativo">Ativo</SelectItem>
                            <SelectItem value="Inativo">Inativo</SelectItem>
                        </SelectContent>
                    </Select>

                    <Select value={segmentFilter} onValueChange={setSegmentFilter}>
                        <SelectTrigger aria-label="Filtrar empresas por segmento" className="w-full xl:w-[160px] text-muted-foreground hover:text-foreground font-bold h-11 rounded-[var(--radius-control)] text-body-ui bg-surface-raised border-border hover:bg-muted transition-colors">
                            <SelectValue placeholder="Segmento" />
                        </SelectTrigger>
                        <SelectContent className="bg-popover border-border text-popover-foreground">
                            <SelectItem value="Todos">Segmento: Todos</SelectItem>
                            {uniqueSegments.map(seg => (
                                <SelectItem key={seg} value={seg}>{seg}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>

                    <Select value={relationshipFilter} onValueChange={setRelationshipFilter}>
                        <SelectTrigger aria-label="Filtrar empresas por relacionamento" className="w-full xl:w-[180px] text-muted-foreground hover:text-foreground font-bold h-11 rounded-[var(--radius-control)] text-body-ui bg-surface-raised border-border hover:bg-muted transition-colors">
                            <SelectValue placeholder="Relacionamento" />
                        </SelectTrigger>
                        <SelectContent className="bg-popover border-border text-popover-foreground">
                            <SelectItem value="Todos">Relacionamento: Todos</SelectItem>
                            <SelectItem value="Cliente">Cliente</SelectItem>
                            <SelectItem value={RELATIONSHIP_TYPE_MANUFACTURER}>{vocabulary.manufacturer}</SelectItem>
                            <SelectItem value={RELATIONSHIP_TYPE_SUPPLIER}>{vocabulary.supplier}</SelectItem>
                            <SelectItem value="Parceiro">Parceiro</SelectItem>
                            <SelectItem value="Outro">Outro</SelectItem>
                        </SelectContent>
                    </Select>

                    <ViewToggle view={view} onViewChange={setView} />
                </div>
            </FilterBar>

            {/* Grid / Table */}
            <DirectoryResults shown={filteredAccounts.length} total={initialAccounts.length} hasFilters={hasFilters} onReset={clearFilters} resetLabel="Limpar filtros de empresas" />

            {filteredAccounts.length > 0 && (view === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 pb-20">
                    {filteredAccounts.map(account => (
                        <CustomerCard
                            key={account.id}
                            customer={account}
                            onEdit={handleEdit}
                            onDelete={handleDelete}
                            onView={handleView}
                        />
                    ))}
                </div>
            ) : (
                <CustomersTable
                    accounts={filteredAccounts}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                    onView={handleView}
                />
            ))}

            {filteredAccounts.length === 0 && (
                <PremiumEmptyState
                    icon={Building}
                    title="Nenhuma empresa encontrada"
                    description={initialAccounts.length === 0 ? 'Cadastre a primeira empresa para iniciar a base comercial.' : 'Ajuste os filtros para localizar outras empresas.'}
                    actionLabel={initialAccounts.length === 0 ? 'Novo cadastro' : undefined}
                    onAction={initialAccounts.length === 0 ? handleCreate : undefined}
                />
            )}

            <CustomerFormModal
                open={isModalOpen}
                onOpenChange={setIsModalOpen}
                customer={editingAccount}
            />

            <ViewAccountModal
                open={isViewModalOpen}
                onOpenChange={setIsViewModalOpen}
                account={viewingAccount}
                onEdit={handleEdit}
            />

            <ImportCustomersModal
                isOpen={isImportModalOpen}
                onClose={() => setIsImportModalOpen(false)}
            />
        </div>
    );
}
