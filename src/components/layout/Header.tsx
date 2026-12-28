'use client';

import { useState, useEffect } from 'react';
import { PanelLeft, Search, Moon, Sun, Bell, Bot } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/components/providers/ThemeProvider';
import { Button } from '@/components/ui/button';
import { AiAssistant } from '@/components/ai/AiAssistant';
import { CommandBar } from './CommandBar';
import { CareCommandBar } from './CareCommandBar';
import { brandInitials, type WorkspaceLayout } from '@/config/workspace';
import { AlertBell } from './AlertBell';
import { OPEN_SEARCH_EVENT } from './CareNav';
import type { ShellBrand } from './Sidebar';
import { cn } from '@/lib/utils';
import { useBillingOnly, useProfessionalOnly } from '@/components/providers/WorkspaceLayoutProvider';

interface HeaderProps {
    /** The care layout searches people and hides the sales assistant. */
    layout?: WorkspaceLayout;
    brand?: ShellBrand;
    isMobileMenuOpen?: boolean;
    isSidebarCollapsed?: boolean;
    onToggleSidebar?: () => void;
}

export function Header({ layout = 'sales', brand, isMobileMenuOpen = false, isSidebarCollapsed, onToggleSidebar }: HeaderProps) {
    const { toggleTheme } = useTheme();
    const { profile } = useAuth();
    const [isAiOpen, setIsAiOpen] = useState(false);
    const [isCommandOpen, setIsCommandOpen] = useState(false);
    // Someone who only sees their own agenda has no people search.
    const professionalOnly = useProfessionalOnly();
    const billingOnly = useBillingOnly();

    useEffect(() => {
        if (professionalOnly || billingOnly) return;
        const onGlobalKeyDown = (event: KeyboardEvent) => {
            if (!isMobileMenuOpen && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                setIsCommandOpen(open => !open);
            }
        };
        const onOpenSearch = () => setIsCommandOpen(true);
        window.addEventListener('keydown', onGlobalKeyDown);
        window.addEventListener(OPEN_SEARCH_EVENT, onOpenSearch);
        return () => {
            window.removeEventListener('keydown', onGlobalKeyDown);
            window.removeEventListener(OPEN_SEARCH_EVENT, onOpenSearch);
        };
    }, [isMobileMenuOpen, professionalOnly, billingOnly]);
    
    const care = layout === 'care';
    const firstName = profile?.full_name?.split(' ')[0] || 'Usuário';

    if (care) {
        // On a computer the rail carries search, theme and account; the phone keeps a slim bar.
        return (
            <header data-slot="crm-care-mobile-header" className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-2 border-b border-border bg-card px-3 lg:hidden">
                <span className="flex min-w-0 items-center gap-2">
                    {brand?.logoUrl ? (
                        <span aria-hidden="true" className={cn('flex h-9 items-center rounded-[var(--radius-control)] px-2 py-1', brand.logoTone === 'light' ? 'bg-primary dark:bg-muted' : 'border border-border bg-white')}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={brand.logoUrl} alt="" className="h-full w-auto max-w-[8rem] object-contain" />
                        </span>
                    ) : (
                        <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-[var(--radius-control)] bg-primary font-bold text-primary-foreground">{brandInitials(brand?.name || '')}</span>
                    )}
                    <span className={cn('truncate ds-type-body font-semibold text-foreground', brand?.logoUrl && 'sr-only')}>{brand?.name}</span>
                </span>
                <span className="flex items-center gap-1">
                    <AlertBell variant="bar" />
                    {!professionalOnly && !billingOnly && (
                        <Button variant="ghost" size="icon" aria-label="Buscar pessoa" onClick={() => setIsCommandOpen(true)}>
                            <Search className="h-5 w-5" />
                        </Button>
                    )}
                    <Button variant="ghost" size="icon" onClick={toggleTheme} title="Alternar Tema" aria-label="Alternar tema">
                        <Sun className="h-5 w-5 dark:hidden" aria-hidden="true" />
                        <Moon className="hidden h-5 w-5 dark:block" aria-hidden="true" />
                    </Button>
                </span>
                {!professionalOnly && !billingOnly && <CareCommandBar open={isCommandOpen} onOpenChange={setIsCommandOpen} />}
            </header>
        );
    }

    return (
        <header className="sticky top-0 z-30 flex min-h-[var(--ds-header-height)] items-center justify-between border-b border-border bg-background px-[var(--ds-page-header-inline)] py-[var(--ds-header-padding-y)]">
            <div className="flex min-w-0 items-center gap-2 sm:gap-4">
                <div className="hidden lg:flex items-center gap-2">
                    <button
                        type="button"
                        aria-controls="crm-sidebar"
                        aria-expanded={!isSidebarCollapsed}
                        onClick={onToggleSidebar}
                        className="focus-ring rounded-[var(--radius-control)] p-2 text-muted-foreground hover:bg-muted transition-colors"
                        title={isSidebarCollapsed ? "Expandir menu" : "Recolher menu"}
                        aria-label={isSidebarCollapsed ? "Expandir menu" : "Recolher menu"}
                    >
                        <PanelLeft className={cn("h-5 w-5 transition-transform duration-300", isSidebarCollapsed && "rotate-180")} />
                    </button>
                </div>
                <p className="truncate ds-type-body font-medium text-muted-foreground sm:text-body-ui">Olá, <span className="font-semibold text-foreground">{firstName}</span></p>
            </div>

            <div className="flex shrink-0 items-center gap-1 sm:gap-2 lg:gap-3">
                {!billingOnly && <button
                    type="button"
                    onClick={() => setIsCommandOpen(true)}
                    aria-label={care ? "Buscar pessoa" : "Buscar no CRM"}
                    title={care ? "Buscar pessoa (Ctrl+K)" : "Buscar no CRM (Ctrl+K)"}
                    className="hidden md:flex w-48 items-center gap-2 rounded-[var(--radius-control)] border border-input bg-surface-raised px-3 py-2 text-body-ui text-muted-foreground transition-colors hover:border-ring hover:text-foreground focus-ring lg:w-64"
                >
                    <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="flex-1 text-left">{care ? 'Buscar pessoa...' : 'Buscar...'}</span>
                    <kbd className="text-metadata-ui text-muted-foreground">Ctrl K</kbd>
                </button>}

                {!billingOnly && <Button variant="ghost" size="icon" className="md:hidden" aria-label={care ? "Buscar pessoa" : "Buscar no CRM"} onClick={() => setIsCommandOpen(true)}>
                    <Search className="h-5 w-5" />
                </Button>}
                {/* The sales assistant reads deals; the care layout has its own assistant in Settings. */}
                {!care && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setIsAiOpen(true)}
                        className="text-primary hover:bg-accent"
                        title="Assistente IA"
                        aria-label="Assistente IA"
                    >
                        <Bot className="h-5 w-5" />
                    </Button>
                )}

                <Button
                    variant="ghost"
                    size="icon"
                    onClick={toggleTheme}
                    title="Alternar Tema"
                    aria-label="Alternar tema"
                >
                    <Sun className="h-5 w-5 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
                    <Moon className="absolute h-5 w-5 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
                    <span className="sr-only">Alternar tema</span>
                </Button>

                {/* No notification feed is connected here. Do not imply unread events. */}
                <Button variant="ghost" size="icon" disabled aria-label="Notificações indisponíveis" title="Notificações indisponíveis">
                    <Bell className="h-5 w-5" aria-hidden="true" />
                </Button>
            </div>

            {care ? (
                !billingOnly &&
                <CareCommandBar open={isCommandOpen} onOpenChange={setIsCommandOpen} />
            ) : (
                <>
                    <AiAssistant isOpen={isAiOpen} onClose={() => setIsAiOpen(false)} />
                    <CommandBar open={isCommandOpen} onOpenChange={setIsCommandOpen} />
                </>
            )}
        </header>
    );
}
