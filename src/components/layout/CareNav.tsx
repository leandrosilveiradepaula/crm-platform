'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut, Moon, Search, Sun, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/components/providers/ThemeProvider';
import { activeNavHref, brandInitials, careNavigationFor, usesReceptionMenu } from '@/config/workspace';
import { useProfessionalOnly } from '@/components/providers/WorkspaceLayoutProvider';
import { NAV_ICONS } from './nav-icons';
import type { ShellBrand } from './Sidebar';

/** Opens the people search owned by the Header (Ctrl+K) from anywhere in the shell. */
export const OPEN_SEARCH_EVENT = 'crm:open-search';
export const openShellSearch = () => window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));

const ROLE_LABELS: Record<string, string> = {
    admin: 'Administrador',
    manager: 'Gestor',
    vendedor: 'Recepção',
    support: 'Suporte',
};

function BrandMark({ brand, size }: { brand: ShellBrand; size: 'rail' | 'drawer' }) {
    const box = size === 'rail' ? 'h-12 w-[4.5rem] p-1' : 'h-11 max-w-[11rem] px-2.5';
    if (brand.logoUrl) {
        return (
            <span data-slot="crm-brand-logo" aria-hidden="true"
                className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-control)] p-1.5',
                    brand.logoTone === 'light' ? 'bg-primary dark:bg-muted' : 'border border-border bg-white', box)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={brand.logoUrl} alt="" className="max-h-full w-auto max-w-full object-contain" />
            </span>
        );
    }
    return (
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-primary ds-type-section-title font-bold text-primary-foreground">
            {brandInitials(brand.name)}
        </span>
    );
}

function UserMenu({ placement }: { placement: 'rail' | 'drawer' }) {
    const { profile, signOut } = useAuth();
    const name = profile?.full_name || 'Carregando...';
    const role = (profile?.role && ROLE_LABELS[profile.role]) || profile?.role || '';
    const handleLogout = async () => {
        try {
            await signOut();
        } catch (err) {
            console.error('Logout falhou:', err);
            window.location.href = '/login';
        }
    };
    return (
        <DropdownMenu>
            <DropdownMenuTrigger aria-label={`Conta de ${name}`} title={name}
                className={cn('focus-ring flex items-center gap-3 rounded-[var(--radius-control)] text-left hover:bg-muted',
                    placement === 'rail' ? 'justify-center p-1' : 'w-full p-2')}>
                <Avatar className="size-9">
                    <AvatarImage src={profile?.avatar_url || ''} alt="" />
                    <AvatarFallback className="bg-primary/12 font-semibold text-primary">{name.charAt(0)}</AvatarFallback>
                </Avatar>
                {placement === 'drawer' && (
                    <span className="min-w-0 flex-1">
                        <span className="block truncate ds-type-body font-medium text-foreground">{name}</span>
                        <span className="block truncate ds-type-label text-muted-foreground">{role}</span>
                    </span>
                )}
            </DropdownMenuTrigger>
            <DropdownMenuContent side={placement === 'rail' ? 'right' : 'top'} align="end" className="w-56">
                <DropdownMenuLabel>
                    <span className="block truncate">{name}</span>
                    {role && <span className="block truncate ds-type-label font-normal text-muted-foreground">{role}</span>}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={handleLogout}>
                    <LogOut className="size-4" aria-hidden="true" /> Sair do sistema
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function ThemeButton({ withLabel }: { withLabel: boolean }) {
    const { toggleTheme } = useTheme();
    return (
        <button type="button" onClick={toggleTheme} aria-label="Alternar tema claro e escuro" title="Alternar tema"
            className={cn('focus-ring relative flex items-center gap-3 rounded-[var(--radius-control)] text-muted-foreground hover:bg-muted hover:text-foreground',
                withLabel ? 'min-h-[var(--ds-nav-target-size)] w-full px-3 ds-type-body' : 'size-10 justify-center')}>
            <Sun className="size-5 dark:hidden" aria-hidden="true" />
            <Moon className="hidden size-5 dark:block" aria-hidden="true" />
            {withLabel && <span>Tema claro ou escuro</span>}
        </button>
    );
}

interface CareNavProps {
    brand: ShellBrand;
    /** Organization switch: the reception team gets the short menu. */
    receptionMenu?: boolean;
    isMobileMenuOpen: boolean;
    setIsMobileMenuOpen: (open: boolean) => void;
}

/**
 * Service layout navigation. On a computer it is a light, narrow rail: the
 * organization's mark on top, one icon with a short name per destination and,
 * at the bottom, search, theme and the account menu. On a phone the same
 * destinations open as a drawer from the "Menu" button of the bottom bar.
 */
export function CareNav({ brand, receptionMenu = true, isMobileMenuOpen, setIsMobileMenuOpen }: CareNavProps) {
    const pathname = usePathname();
    const { profile } = useAuth();
    // Full menu (WORKSPACE_NAVIGATION.care) for administrators and managers;
    // the reception team gets the short one unless the organization turned it off.
    const professionalOnly = useProfessionalOnly();
    const navigation = careNavigationFor(profile?.role, receptionMenu, professionalOnly);
    const reception = usesReceptionMenu(profile?.role, receptionMenu, professionalOnly);
    const activeHref = activeNavHref(navigation, pathname);
    const close = () => setIsMobileMenuOpen(false);

    return (
        <aside id="crm-sidebar" role={isMobileMenuOpen ? 'dialog' : undefined}
            aria-modal={isMobileMenuOpen ? true : undefined}
            aria-label={isMobileMenuOpen ? 'Menu de navegação' : undefined}
            data-layout="care"
            data-menu={reception ? 'reception' : 'full'}
            className={cn(
                'fixed inset-y-0 left-0 z-50 flex h-full flex-col border-r border-border bg-card text-foreground transition-transform duration-200 lg:static lg:w-[var(--ds-care-rail-width)] lg:translate-x-0 lg:border-r-0 lg:bg-transparent',
                isMobileMenuOpen ? 'visible w-[var(--ds-nav-expanded-width)] max-w-full translate-x-0' : 'invisible -translate-x-full lg:visible lg:translate-x-0',
            )}>
            <div className="flex items-center gap-3 px-3 pb-2 pt-3 lg:justify-center lg:px-0 lg:pt-4">
                <Link href={navigation.home} aria-label={`${brand.name}: início`} onClick={close}
                    className="focus-ring flex min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-control)] lg:flex-none">
                    <span className="lg:hidden"><BrandMark brand={brand} size="drawer" /></span>
                    <span className="hidden lg:block"><BrandMark brand={brand} size="rail" /></span>
                    <span className={cn('min-w-0 truncate ds-type-body font-semibold lg:sr-only', brand.logoUrl && 'sr-only')}>{brand.name}</span>
                </Link>
                <button type="button" data-slot="crm-mobile-menu-close" aria-label="Fechar menu" onClick={close}
                    className="focus-ring rounded-[var(--radius-control)] p-2 text-muted-foreground hover:bg-muted lg:hidden"><X className="size-5" /></button>
            </div>

            {isMobileMenuOpen && <h2 className="sr-only">Menu de navegação</h2>}
            <nav aria-label="Navegação principal" className="flex-1 overflow-y-auto px-3 py-2 lg:px-1 lg:[scrollbar-width:thin]">
                {navigation.sections.map((section, index) => (
                    <div key={section.label || index}
                        className={cn('space-y-1', index > 0 && 'mt-3 border-t border-border pt-3')}>
                        {section.label && <p className="px-3 pb-1 ds-type-label font-semibold text-muted-foreground lg:sr-only">{section.label}</p>}
                        {section.items.map((item) => {
                            const Icon = NAV_ICONS[item.icon];
                            const isActive = item.href === activeHref;
                            return (
                                <Link key={item.href} href={item.href} aria-current={isActive ? 'page' : undefined} onClick={close}
                                    data-slot="crm-care-nav-item"
                                    className={cn(
                                        'focus-ring group flex items-center gap-3 rounded-[var(--radius-control)] transition-colors',
                                        'min-h-[var(--ds-nav-target-size)] px-3 ds-type-body lg:min-h-0 lg:flex-col lg:gap-1 lg:px-0 lg:py-1.5',
                                        isActive ? 'font-semibold text-foreground max-lg:bg-primary/10' : 'text-muted-foreground hover:text-foreground max-lg:hover:bg-muted',
                                    )}>
                                    <span className={cn('flex items-center justify-center rounded-[var(--radius-control)] transition-colors lg:h-8 lg:w-12',
                                        isActive ? 'text-primary lg:bg-primary/12' : 'lg:group-hover:bg-muted')}>
                                        <Icon className="size-5 shrink-0" aria-hidden="true" />
                                    </span>
                                    {/* The rail is narrow: long labels break (with a hyphen) instead of being cut. */}
                                    <span className="truncate lg:max-w-full lg:overflow-visible lg:whitespace-normal lg:text-clip lg:text-center lg:hyphens-auto lg:[overflow-wrap:anywhere] ds-care-nav-label">{item.label}</span>
                                </Link>
                            );
                        })}
                    </div>
                ))}
            </nav>

            <div className="space-y-1 border-t border-border p-3 lg:flex lg:flex-col lg:items-center lg:border-t-0 lg:px-0 lg:pb-4">
                {/* Someone who only sees their own agenda does not search the clinic's patients. */}
                {!professionalOnly && (
                <button type="button" onClick={() => { close(); openShellSearch(); }} aria-label="Buscar pessoa (Ctrl+K)" title="Buscar pessoa (Ctrl+K)"
                    className="focus-ring flex min-h-[var(--ds-nav-target-size)] w-full items-center gap-3 rounded-[var(--radius-control)] px-3 ds-type-body text-muted-foreground hover:bg-muted hover:text-foreground lg:size-10 lg:min-h-0 lg:justify-center lg:px-0">
                    <Search className="size-5" aria-hidden="true" />
                    <span className="lg:sr-only">Buscar pessoa</span>
                </button>
                )}
                <span className="lg:hidden"><ThemeButton withLabel /></span>
                <span className="hidden lg:block"><ThemeButton withLabel={false} /></span>
                <span className="block lg:hidden"><UserMenu placement="drawer" /></span>
                <span className="hidden lg:block"><UserMenu placement="rail" /></span>
            </div>
        </aside>
    );
}
