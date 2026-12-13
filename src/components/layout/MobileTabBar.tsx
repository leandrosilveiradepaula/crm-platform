'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BILLING_NAVIGATION, WORKSPACE_NAVIGATION, activeNavHref, careNavigationFor, type WorkspaceLayout } from '@/config/workspace';
import { useAuth } from '@/hooks/useAuth';
import { useBillingOnly, useProfessionalOnly } from '@/components/providers/WorkspaceLayoutProvider';
import { NAV_ICONS } from './nav-icons';

/**
 * Phone navigation: the three main destinations of the layout stay one tap
 * away at the bottom of the screen; "Menu" opens the full drawer.
 */
export function MobileTabBar({ layout, onMenuClick, isMenuOpen, receptionMenu = true }: { layout: WorkspaceLayout; onMenuClick: () => void; isMenuOpen: boolean; receptionMenu?: boolean }) {
    const pathname = usePathname();
    const { profile } = useAuth();
    const professionalOnly = useProfessionalOnly();
    const billingOnly = useBillingOnly();
    const navigation = billingOnly ? BILLING_NAVIGATION : layout === 'care' ? careNavigationFor(profile?.role, receptionMenu, professionalOnly) : WORKSPACE_NAVIGATION[layout];
    const activeHref = activeNavHref(navigation, pathname);
    const tabClass = 'focus-ring flex min-h-[3.25rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-control)] ds-type-label transition-colors';

    return (
        <nav aria-label="Atalhos" data-slot="crm-mobile-tabbar"
            // While the drawer is open the bar sits under it, inert: take it out
            // of the page so it neither peeks beside the drawer nor muddles it.
            className={cn('fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-card px-2 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1 lg:hidden', isMenuOpen && 'hidden')}>
            {navigation.tabs.map((item) => {
                const Icon = NAV_ICONS[item.icon];
                const isActive = item.href === activeHref;
                return (
                    <Link key={item.href} href={item.href} aria-current={isActive ? 'page' : undefined}
                        className={cn(tabClass, isActive ? 'font-semibold text-primary' : 'text-muted-foreground hover:text-foreground')}>
                        <Icon className="size-5" aria-hidden="true" />
                        {item.label}
                    </Link>
                );
            })}
            <button type="button" data-slot="crm-mobile-menu-trigger" aria-label="Abrir menu" aria-controls="crm-sidebar" aria-expanded={isMenuOpen} onClick={onMenuClick}
                className={cn(tabClass, 'text-muted-foreground hover:text-foreground')}>
                <Menu className="size-5" aria-hidden="true" />
                Menu
            </button>
        </nav>
    );
}
