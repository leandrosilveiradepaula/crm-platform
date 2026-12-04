import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_NAVIGATION, activeNavHref } from '../src/config/workspace';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Service (care) layout shell', () => {
    it('uses the light rail for care and keeps the commercial sidebar for sales', () => {
        const shell = source('src/components/layout/DashboardShell.tsx');
        expect(shell).toContain('<CareNav');
        expect(shell).toContain('<Sidebar');
        expect(shell).toContain("layout === 'care'");
        expect(shell).toContain('ds-care-sheet');
    });

    it('keeps navigation accessible: named nav, current page, phone drawer as a dialog', () => {
        const nav = source('src/components/layout/CareNav.tsx');
        expect(nav).toContain('aria-label="Navegação principal"');
        expect(nav).toContain("aria-current={isActive ? 'page' : undefined}");
        expect(nav).toContain('id="crm-sidebar"');
        expect(nav).toContain('data-slot="crm-mobile-menu-close"');
        expect(nav).toContain('careNavigationFor(profile?.role, receptionMenu, professionalOnly)');
        // Search, theme and sign-out stay reachable without the desktop header.
        expect(nav).toContain('Buscar pessoa');
        expect(nav).toContain('Sair do sistema');
        expect(nav).toContain('toggleTheme');
    });

    it('opens the people search from the rail through the header dialog', () => {
        const header = source('src/components/layout/Header.tsx');
        expect(header).toContain('OPEN_SEARCH_EVENT');
        expect(header).toContain('lg:hidden');
        expect(header).toContain('<CareCommandBar');
    });

    it('declares the care geometry and sheet in the design system, in both themes', () => {
        const css = source('src/design-system/tokens.css');
        for (const token of ['--ds-care-rail-width', '--ds-care-sheet-radius', '--ds-care-canvas']) expect(css).toContain(token);
        expect(css).toContain('.ds-care-sheet');
        expect(css).toContain('[data-layout="care"]');
        expect(css).toContain('.ds-care-nav-label');
    });

    it('page headers of care destinations show their menu icon', () => {
        const navigation = WORKSPACE_NAVIGATION.care;
        expect(activeNavHref(navigation, '/atendimento')).toBe('/atendimento');
        expect(activeNavHref(navigation, '/leads/indicadores')).toBe('/leads/indicadores');
        const header = source('src/components/layout/PageHeader.tsx');
        expect(header).toContain('useWorkspaceLayout');
        expect(header).toContain('NAV_ICONS[item.icon]');
    });
});
