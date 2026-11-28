import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useDialogBackgroundInert } from '@/components/ui/useDialogBackgroundInert';
import { useRouter } from 'next/navigation'; // Next.js adaptation
import {
    LayoutDashboard, Briefcase, Users, Plus, Sparkles, ArrowRight, Loader2
} from 'lucide-react';
import { useDeals } from '../../hooks/useDeals';
import { searchGlobal } from '@/app/(dashboard)/dashboard/actions';
import './CommandPalette.css';

interface CommandBarProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onAskAI?: (query: string) => void;
}

export const CommandBar = ({ open, onOpenChange, onAskAI }: CommandBarProps) => {
    const [search, setSearch] = useState('');
    useDialogBackgroundInert(open);
    const [pages, setPages] = useState<string[]>([]);
    const activePage = pages[pages.length - 1];

    // Sub-command State
    const [selectedDealId, setSelectedDealId] = useState<string | null>(null);

    // Search Results State
    const [isSearching, setIsSearching] = useState(false);
    const [foundDeals, setFoundDeals] = useState<any[]>([]);
    const [foundCustomers, setFoundCustomers] = useState<any[]>([]);

    const router = useRouter(); // Next.js adaptation
    const { deals, updateDealStage } = useDeals();

    // Reset state when closing
    useEffect(() => {
        if (!open) {
            setSearch('');
            setPages([]);
            setSelectedDealId(null);
            setFoundDeals([]);
            setFoundCustomers([]);
        }
    }, [open]);

    // Debounced Global Search
    useEffect(() => {
        // Only search if we are on root page (not in sub-menu) and have enough chars
        if (activePage || search.length < 2) {
            if (!activePage && search.length < 2) {
                setFoundDeals([]);
                setFoundCustomers([]);
            }
            return;
        }

        const timer = setTimeout(async () => {
            setIsSearching(true);
            try {
                const searchTerm = `%${search}%`;

                const { deals, customers } = await searchGlobal(search);
                setFoundDeals(deals);
                setFoundCustomers(customers);

            } catch (error) {
                console.error("Global Search Error:", error);
            } finally {
                setIsSearching(false);
            }
        }, 300);

        return () => clearTimeout(timer);
    }, [search, activePage]);


    const handleSelect = (callback: () => void) => {
        callback();
        onOpenChange(false);
    };

    const pushPage = (page: string) => {
        setPages([...pages, page]);
        setSearch(''); // Clear search when entering sub-menu
    };

    const popPage = () => {
        setPages(pages.slice(0, -1));
        setSearch('');
    };

    const handleMoveDeal = async (stage: string) => {
        if (selectedDealId) {
            await updateDealStage(selectedDealId, stage);
            // alert(`Oportunidade movida para ${stage.toUpperCase()}!`); // Removed alert for cleaner UX, or use toast
            onOpenChange(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                showCloseButton={false}
                className="w-full max-w-[var(--ds-command-max-width)] max-h-[90dvh] overflow-hidden rounded-[var(--radius-panel)] border border-border bg-popover p-0 text-popover-foreground shadow-overlay-ui"
            >
                <DialogTitle className="sr-only">Pesquisa e comandos do CRM</DialogTitle>
                <DialogDescription className="sr-only">
                    Pesquise oportunidades, empresas e navegue entre páginas do CRM.
                </DialogDescription>
                <Command
                    className="command-palette"
                    onKeyDown={(e) => {
                        if (e.key === 'Escape' && pages.length > 0) {
                            e.preventDefault();
                            popPage();
                        }
                    }}
                    shouldFilter={false}
                >
                    <div className="command-palette-wrapper">
                <Command.Input
                    placeholder={!activePage ? "Digite um comando ou pesquise..." : activePage === 'move-deal' ? "Selecione a oportunidade..." : "Selecione o estágio..."}
                    value={search}
                    onValueChange={setSearch}
                    className="command-input"
                    aria-label="Pesquisar oportunidades, empresas e comandos"
                    autoFocus
                />

                <Command.List className="command-list">
                    <Command.Empty className="command-empty">
                        {isSearching ? (
                            <div className="flex items-center justify-center gap-2 py-4 text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin" />
                                <span>Buscando no CRM...</span>
                            </div>
                        ) : 'Nenhum resultado encontrado.'}
                    </Command.Empty>

                    {/* --- ASK AI FUNCTION --- */}
                    {onAskAI && search.length > 2 && (
                        <Command.Group heading="Assistente IA" className="command-group">
                            <Command.Item
                                value="ask-ai"
                                onSelect={() => {
                                    onAskAI(search);
                                    setSearch('');
                                    onOpenChange(false);
                                }}
                                className="command-item"
                            >
                                <Sparkles className="command-icon text-info" />
                                <div className="flex-1">
                                    <div className="font-semibold">Perguntar ao Assistente IA...</div>
                                    <div className="text-metadata-ui text-muted-foreground">"{search}"</div>
                                    - </div>
                                <kbd className="command-kbd">↵</kbd>
                            </Command.Item>
                        </Command.Group>
                    )}

                    {/* --- ROOT PAGE --- */}
                    {!activePage && (
                        <>
                            {/* SEARCH RESULTS MODE */}
                            {(foundDeals.length > 0 || foundCustomers.length > 0) && (
                                <>
                                    {foundDeals.length > 0 && (
                                        <Command.Group heading="Oportunidades encontradas" className="command-group">
                                            {foundDeals.map(deal => (
                                                <Command.Item
                                                    key={deal.id}
                                                    onSelect={() => handleSelect(() => router.push(`/pipeline?view=deal&id=${deal.id}`))}
                                                    className="command-item"
                                                >
                                                    <Briefcase className="command-icon text-primary" />
                                                    <div className="flex-1">
                                                        <div className="font-semibold">{deal.title}</div>
                                                        <div className="text-metadata-ui text-muted-foreground">{deal.company} • {deal.stage}</div>
                                                    </div>
                                                </Command.Item>
                                            ))}
                                        </Command.Group>
                                    )}

                                    {foundCustomers.length > 0 && (
                                        <Command.Group heading="Empresas encontradas" className="command-group">
                                            {foundCustomers.map(client => (
                                                <Command.Item
                                                    key={client.id}
                                                    onSelect={() => handleSelect(() => router.push(`/customers?id=${client.id}`))}
                                                    className="command-item"
                                                >
                                                    <Users className="command-icon text-info" />
                                                    <div className="flex-1">
                                                        <div className="font-semibold">{client.name}</div>
                                                        <div className="text-metadata-ui text-muted-foreground">{client.segment}</div>
                                                    </div>
                                                </Command.Item>
                                            ))}
                                        </Command.Group>
                                    )}
                                </>
                            )}

                            {/* DEFAULT MODE (No Search or No Results) */}
                            {search.length < 2 && (
                                <>
                                    <Command.Group heading="Ações rápidas" className="command-group">
                                        <Command.Item value="new-deal" onSelect={() => handleSelect(() => router.push('/pipeline?newDeal=true'))} className="command-item">
                                            <Plus className="command-icon text-success-readable" />
                                            <span>Criar Nova Oportunidade</span>
                                            <kbd className="command-kbd">SHIFT+C</kbd>
                                        </Command.Item>
                                        <Command.Item value="new-customer" onSelect={() => handleSelect(() => router.push('/customers?new=true'))} className="command-item">
                                            <Users className="command-icon text-primary" />
                                            <span>Cadastrar Nova Empresa</span>
                                        </Command.Item>
                                        <Command.Item value="move-opportunity" onSelect={() => pushPage('move-deal')} className="command-item">
                                            <ArrowRight className="command-icon text-warning-readable" />
                                            <span>Mover Oportunidade...</span>
                                        </Command.Item>
                                    </Command.Group>

                                    <Command.Group heading="Navegação" className="command-group">
                                        <Command.Item value="nav-dashboard" onSelect={() => handleSelect(() => router.push('/dashboard'))} className="command-item">
                                            <LayoutDashboard className="command-icon" />
                                            <span>Dashboard</span>
                                        </Command.Item>
                                        <Command.Item value="nav-pipeline" onSelect={() => handleSelect(() => router.push('/pipeline'))} className="command-item">
                                            <Briefcase className="command-icon" />
                                            <span>Pipeline</span>
                                            <kbd className="command-kbd">G P</kbd>
                                        </Command.Item>
                                        <Command.Item value="nav-customers" onSelect={() => handleSelect(() => router.push('/customers'))} className="command-item">
                                            <Users className="command-icon" />
                                            <span>Empresas</span>
                                            <kbd className="command-kbd">G C</kbd>
                                        </Command.Item>
                                    </Command.Group>
                                </>
                            )}
                        </>
                    )}

                    {/* --- SUB-PAGE: MOVE DEAL --- */}
                    {activePage === 'move-deal' && (
                        <Command.Group heading="Selecione uma oportunidade" className="command-group">
                            {deals.slice(0, 20).map(deal => (
                                <Command.Item
                                    key={deal.id}
                                    onSelect={() => {
                                        setSelectedDealId(deal.id);
                                        pushPage('pick-stage');
                                    }}
                                    className="command-item"
                                >
                                    <Briefcase className="command-icon text-primary" />
                                    <div className="flex-1">
                                        <div className="font-semibold">{deal.company}</div>
                                        <div className="text-metadata-ui text-muted-foreground">{deal.title}</div>
                                    </div>
                                    <span className="text-metadata-ui text-muted-foreground ml-auto">
                                        {deal.stage}
                                    </span>
                                </Command.Item>
                            ))}
                        </Command.Group>
                    )}

                    {/* --- SUB-PAGE: PICK STAGE --- */}
                    {activePage === 'pick-stage' && (
                        <Command.Group heading="Selecione um estágio" className="command-group">
                            {['qualification', 'proposal', 'negotiation', 'won', 'lost'].map(stage => (
                                <Command.Item key={stage} onSelect={() => handleMoveDeal(stage)} className="command-item">
                                    <div className={`h-2 w-2 rounded-full mr-2 ${stage === 'won' ? 'bg-success' :
                                        stage === 'lost' ? 'bg-destructive' :
                                            'bg-primary'
                                        }`} />
                                    <span className="capitalize">{stage}</span>
                                </Command.Item>
                            ))}
                        </Command.Group>
                    )}

                </Command.List>

                <div className="command-footer">
                    <div className="flex items-center gap-4 text-metadata-ui text-muted-foreground">
                        {pages.length > 0 && (
                            <span className="flex items-center gap-1">
                                <kbd className="command-kbd-small">Esc</kbd> Voltar
                            </span>
                        )}
                        <span className="flex items-center gap-1">
                            <span className="font-medium text-foreground">Setas:</span> Navegar
                        </span>
                        <span className="flex items-center gap-1">
                            <kbd className="command-kbd-small">Enter</kbd> Selecionar
                        </span>
                    </div>
                </div>
            </div>
                </Command>
            </DialogContent>
        </Dialog>
    );
};
