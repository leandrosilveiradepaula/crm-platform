'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    Bell, Building2, CalendarDays, CircleDollarSign, Contact, FileText, Gauge, Inbox, Kanban, LayoutDashboard,
    ListChecks, LogOut, MessagesSquare, Package, PieChart, Plug, Receipt, Route, ScrollText, Settings, Sun, Tags, Target, Users, X, Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { useAuth } from '@/hooks/useAuth';
import { WORKSPACE_NAVIGATION, activeNavHref, brandInitials, type NavIcon, type WorkspaceLayout } from '@/config/workspace';

export const NAV_ICONS: Readonly<Record<NavIcon, LucideIcon>> = {
    today: Sun,
    dashboard: LayoutDashboard,
    conversations: MessagesSquare,
    journey: Route,
    agenda: CalendarDays,
    tasks: ListChecks,
    indicators: Gauge,
    settings: Settings,
    pipeline: Kanban,
    leads: Users,
    companies: Building2,
    contacts: Contact,
    contracts: ScrollText,
    sales: CircleDollarSign,
    orders: Receipt,
    products: Package,
    'price-lists': Tags,
    proposals: FileText,
    inbox: Inbox,
    automations: Zap,
    'service-desk': Bell,
    reports: PieChart,
    goals: Target,
    integrations: Plug,
};

export interface ShellBrand {
    name: string;
    logoUrl: string | null;
    /** Light logos sit on the dark menu as they are; dark ones on a white plate. */
    logoTone: 'light' | 'dark';
}

interface SidebarProps {
    layout: WorkspaceLayout;
    brand: ShellBrand;
    isMobileMenuOpen: boolean;
    setIsMobileMenuOpen: (open: boolean) => void;
    isCollapsed: boolean;
}

const ROLE_LABELS: Record<string, string> = {
    admin: 'Administrador',
    manager: 'Gestor',
    vendedor: 'Equipe',
    support: 'Suporte',
};

/**
 * One navigation column with names, grouped in sections, carrying the
 * organization's own name and logo. The layout (commercial or service)
 * decides which destinations appear; routes keep their own permission checks.
 */
export function Sidebar({ layout, brand, isMobileMenuOpen, setIsMobileMenuOpen, isCollapsed }: SidebarProps) {
    const pathname = usePathname();
    const { profile, signOut } = useAuth();
    const navigation = WORKSPACE_NAVIGATION[layout];
    const activeHref = activeNavHref(navigation, pathname);
    const userProfile = profile || { full_name: 'Carregando...', role: '', avatar_url: '' };
    const compact = isCollapsed && !isMobileMenuOpen;

    const handleLogout = async () => {
        try {
            await signOut();
        } catch (err) {
            console.error('Logout falhou:', err);
            window.location.href = '/login';
        }
    };

    return (
        <aside id="crm-sidebar" role={isMobileMenuOpen ? 'dialog' : undefined}
            aria-modal={isMobileMenuOpen ? true : undefined}
            aria-label={isMobileMenuOpen ? 'Menu de navegação' : undefined}
            data-layout={layout}
            className={cn(
                'fixed inset-y-0 left-0 z-50 flex h-full flex-col bg-sidebar text-sidebar-foreground transition-[width,transform] duration-200 lg:static lg:translate-x-0',
                isMobileMenuOpen ? 'visible w-[var(--ds-nav-expanded-width)] max-w-full translate-x-0' : 'invisible -translate-x-full lg:visible lg:translate-x-0',
                isCollapsed ? 'lg:w-[var(--ds-nav-rail-width)]' : 'lg:w-[var(--ds-nav-expanded-width)]',
            )}>
            <div className={cn('flex min-h-[var(--ds-header-height)] items-center gap-3 px-4 py-3', compact && 'lg:justify-center lg:px-2')}>
                <Link href={navigation.home} aria-label={`${brand.name}: início`} onClick={() => setIsMobileMenuOpen(false)}
                    className="focus-ring flex min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-control)]">
                    {brand.logoUrl && (
                        <span data-slot="crm-brand-logo" aria-hidden="true"
                            className={cn('flex h-11 min-w-0 max-w-full items-center', brand.logoTone === 'dark' && 'rounded-[var(--radius-control)] bg-white px-2 py-1', compact && 'lg:hidden')}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={brand.logoUrl} alt="" className="h-full w-auto max-w-[11rem] object-contain object-left" />
                        </span>
                    )}
                    <span className={cn('flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-control)] bg-sidebar-foreground text-sidebar ds-type-section-title font-bold', brand.logoUrl && !compact && 'hidden', brand.logoUrl && compact && 'hidden lg:flex')} aria-hidden="true">
                        {brandInitials(brand.name)}
                    </span>
                    <span className={cn('min-w-0', (compact || brand.logoUrl) && 'sr-only', compact && !brand.logoUrl && 'lg:sr-only')}>
                        <span className="block truncate ds-type-body font-semibold">{brand.name}</span>
                    </span>
                </Link>
                <button type="button" data-slot="crm-mobile-menu-close" aria-label="Fechar menu" onClick={() => setIsMobileMenuOpen(false)}
                    className="focus-ring rounded-[var(--radius-control)] p-2 text-sidebar-foreground/75 hover:bg-sidebar-accent lg:hidden"><X className="size-5" /></button>
            </div>

            {/* With the drawer open the page behind is inert; this heading keeps the dialog navigable by headings. */}
            {isMobileMenuOpen && <h2 className="sr-only">Menu de navegação</h2>}
            <nav aria-label="Navegação principal" className={cn('flex-1 space-y-5 overflow-y-auto px-3 pb-4 pt-2', compact && 'lg:px-2')}>
                {navigation.sections.map((section, index) => (
                    <div key={section.label || index} className="space-y-1">
                        {section.label && (
                            <p className={cn('px-3 pb-1 ds-type-label font-semibold uppercase tracking-wider text-sidebar-foreground/60', compact && 'lg:sr-only')}>{section.label}</p>
                        )}
                        {section.items.map((item) => {
                            const Icon = NAV_ICONS[item.icon];
                            const isActive = item.href === activeHref;
                            return (
                                <Link key={item.href} href={item.href} aria-current={isActive ? 'page' : undefined} title={compact ? item.label : undefined}
                                    onClick={() => setIsMobileMenuOpen(false)}
                                    className={cn(
                                        'focus-ring flex min-h-[var(--ds-nav-target-size)] items-center gap-3 rounded-[var(--radius-control)] px-3 ds-type-body transition-colors',
                                        compact && 'lg:justify-center lg:px-0',
                                        isActive ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground' : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
                                    )}>
                                    <Icon className={cn('size-[1.15rem] shrink-0', isActive ? 'text-sidebar-primary' : 'text-sidebar-foreground/65')} aria-hidden="true" />
                                    <span className={cn('truncate', compact && 'lg:sr-only')}>{item.label}</span>
                                </Link>
                            );
                        })}
                    </div>
                ))}
            </nav>

            <div className="border-t border-sidebar-border p-3">
                <div className={cn('flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-2', compact && 'lg:flex-col lg:px-0')}>
                    <Avatar className="size-8"><AvatarImage src={userProfile.avatar_url || ''} /><AvatarFallback className="bg-sidebar-accent text-sidebar-accent-foreground">{userProfile.full_name?.charAt(0) || 'U'}</AvatarFallback></Avatar>
                    <div className={cn('min-w-0 flex-1', compact && 'lg:hidden')}>
                        <p className="truncate ds-type-body font-medium">{userProfile.full_name}</p>
                        <p className="truncate ds-type-label text-sidebar-foreground/65">{(userProfile.role && ROLE_LABELS[userProfile.role]) || userProfile.role}</p>
                    </div>
                    <button type="button" onClick={handleLogout} className="focus-ring rounded-[var(--radius-control)] p-2 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground" title="Sair do sistema" aria-label="Sair do sistema"><LogOut className="size-4" /></button>
                </div>
            </div>
        </aside>
    );
}
