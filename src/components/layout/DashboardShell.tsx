'use client';

import { useEffect, useState } from 'react';
import { Sidebar } from './Sidebar';
import { CareNav } from './CareNav';
import { Header } from './Header';
import { MobileTabBar } from './MobileTabBar';
import type { ShellBrand } from './Sidebar';
import type { WorkspaceLayout } from '@/config/workspace';
import { WorkspaceLayoutProvider } from '@/components/providers/WorkspaceLayoutProvider';

export default function DashboardShell({ children, layout = 'sales', brand = { name: 'Sua organização', logoUrl: null, logoTone: 'dark' }, receptionMenu = true, professionalOnly = false, billingOnly = false }: { children: React.ReactNode; layout?: WorkspaceLayout; brand?: ShellBrand; receptionMenu?: boolean; professionalOnly?: boolean; billingOnly?: boolean }) {
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
    const care = layout === 'care';

    // The desktop rail is persistent. The mobile drawer is a modal navigation
    // surface: keyboard users must not reach the obscured workspace.
    useEffect(() => {
        if (!isMobileMenuOpen) return;
        const drawer = document.getElementById('crm-sidebar');
        const opener = document.querySelector<HTMLElement>('[data-slot="crm-mobile-menu-trigger"]');
        if (!drawer) return;
        const desktop = window.matchMedia('(min-width: 1024px)');
        if (desktop.matches) {
            setIsMobileMenuOpen(false);
            return;
        }
        const controls = () => Array.from(drawer.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(node => node.tabIndex >= 0 && node.getClientRects().length > 0 &&
            getComputedStyle(node).visibility === 'visible');
        const close = drawer.querySelector<HTMLElement>('[data-slot="crm-mobile-menu-close"]');
        close?.focus();
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setIsMobileMenuOpen(false);
            } else if (event.key === 'Tab') {
                const items = controls();
                if (!items.length) return;
                const active = document.activeElement;
                const first = items[0], last = items[items.length - 1];
                if (!drawer.contains(active) || (event.shiftKey && active === first) ||
                    (!event.shiftKey && active === last)) {
                    event.preventDefault();
                    (event.shiftKey ? last : first).focus();
                }
            }
        };
        const onResize = (event: MediaQueryListEvent) => {
            if (event.matches) setIsMobileMenuOpen(false);
        };
        document.addEventListener('keydown', onKeyDown, true);
        desktop.addEventListener('change', onResize);
        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            desktop.removeEventListener('change', onResize);
            if (!desktop.matches) requestAnimationFrame(() => opener?.focus());
        };
    }, [isMobileMenuOpen]);

    return (
        <WorkspaceLayoutProvider layout={layout} receptionMenu={receptionMenu} professionalOnly={professionalOnly} billingOnly={billingOnly}>
        <div data-slot="crm-dashboard-shell" data-layout={layout}
            className={`flex h-dvh overflow-hidden transition-colors ${care ? 'bg-[var(--ds-care-canvas)]' : 'bg-surface-subtle'}`}>
            {care ? (
                <CareNav brand={brand} receptionMenu={receptionMenu} isMobileMenuOpen={isMobileMenuOpen} setIsMobileMenuOpen={setIsMobileMenuOpen} />
            ) : (
                <Sidebar
                    layout={layout}
                    brand={brand}
                    isMobileMenuOpen={isMobileMenuOpen}
                    setIsMobileMenuOpen={setIsMobileMenuOpen}
                    isCollapsed={isSidebarCollapsed}
                />
            )}

            {isMobileMenuOpen && (
                <button
                    aria-label="Fechar menu"
                    aria-hidden="true"
                    tabIndex={-1}
                    className="fixed inset-0 z-40 bg-foreground/20 backdrop-blur-[1px] lg:hidden"
                    onClick={() => setIsMobileMenuOpen(false)}
                />
            )}
            {/* Inert prevents interaction, not painting. While the mobile drawer
                is open, confine all workspace z-index layers below it. */}
            <main inert={isMobileMenuOpen} className={`flex-1 flex min-w-0 flex-col overflow-hidden w-full relative ${isMobileMenuOpen ? 'isolate' : ''} ${care ? 'lg:py-2 lg:pr-2' : ''}`}>
                <Header
                    layout={layout}
                    brand={brand}
                    isMobileMenuOpen={isMobileMenuOpen}
                    isSidebarCollapsed={isSidebarCollapsed}
                    onToggleSidebar={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                />
                {/* Care: the page sits on one rounded sheet over the canvas, so the
                    light rail and the content read as two planes. */}
                <div data-slot={care ? 'crm-care-sheet' : undefined}
                    className={`flex-1 overflow-auto px-3 pb-24 sm:px-4 lg:px-6 lg:pb-6 w-full ${care ? 'ds-care-sheet lg:rounded-[var(--ds-care-sheet-radius)] lg:border lg:border-border lg:shadow-[var(--shadow-panel)]' : ''}`}>
                    <div className="app-content">{children}</div>
                </div>
                <MobileTabBar layout={layout} receptionMenu={receptionMenu} isMenuOpen={isMobileMenuOpen} onMenuClick={() => setIsMobileMenuOpen(true)} />
            </main>
        </div>
        </WorkspaceLayoutProvider>
    );
}
