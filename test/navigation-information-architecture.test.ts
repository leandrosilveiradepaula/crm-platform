import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_NAVIGATION, activeNavHref } from '../src/config/workspace';

const sidebar = readFileSync(resolve(process.cwd(), 'src/components/layout/Sidebar.tsx'), 'utf8');
const header = readFileSync(resolve(process.cwd(), 'src/components/layout/Header.tsx'), 'utf8');
const hrefs = (layout: 'sales' | 'care') => WORKSPACE_NAVIGATION[layout].sections.flatMap((section) => section.items.map((item) => item.href));

describe('dashboard navigation information architecture', () => {
    it('uses one named navigation column grouped in sections instead of an icon rail with submenus', () => {
        expect(sidebar).toContain('aria-label="Navegação principal"');
        expect(sidebar).not.toContain('Áreas principais');
        const labels = WORKSPACE_NAVIGATION.sales.sections.map((section) => section.label).filter(Boolean);
        expect(labels).toEqual(['Comercial', 'Relacionamento', 'Receita', 'Operação', 'Análises', 'Administração']);
    });

    it('keeps existing product routes reachable in the commercial layout while excluding the internal design catalog', () => {
        for (const route of ['/dashboard', '/pipeline', '/leads', '/customers', '/contacts', '/activities', '/contracts', '/sales', '/sales-orders', '/products', '/price-lists', '/proposals', '/atendimento', '/inbox', '/automations', '/service-desk', '/reports', '/goals', '/settings', '/integrations']) {
            expect(hrefs('sales')).toContain(route);
        }
        expect([...hrefs('sales'), ...hrefs('care')]).not.toContain('/design-preview');
    });

    it('puts service first in the care layout and keeps sales modules out of its menu', () => {
        expect(WORKSPACE_NAVIGATION.care.home).toBe('/hoje');
        // Relatórios groups Indicadores and Estatísticas; Fluxos opens from Agente IA; Minha agenda is back in the full menu (10/12);
        // the Financeiro group is the money screens for administrators and managers (a role only sees the items it can open).
        expect(hrefs('care')).toEqual(['/hoje', '/atendimento', '/leads', '/agenda', '/activities', '/atendimento/equipe', '/minha-agenda',
            '/financeiro', '/financeiro/revisao', '/financeiro/saldos', '/financeiro/inadimplencia', '/financeiro/recebimentos', '/financeiro/conciliacao', '/financeiro/comprovantes', '/financeiro/convenios', '/financeiro/pacotes', '/financeiro/repasses', '/financeiro/despesas', '/financeiro/resultado', '/financeiro/dmed',
            '/leads/indicadores', '/assistente', '/settings']);
        for (const route of ['/pipeline', '/proposals', '/sales', '/goals', '/goals-commissions']) expect(hrefs('care')).not.toContain(route);
        expect(WORKSPACE_NAVIGATION.care.tabs.map((item) => item.href)).toEqual(['/hoje', '/atendimento', '/leads', '/agenda']);
    });

    it('selects the most specific item for nested routes', () => {
        expect(activeNavHref(WORKSPACE_NAVIGATION.care, '/leads/indicadores')).toBe('/leads/indicadores');
        expect(activeNavHref(WORKSPACE_NAVIGATION.care, '/leads')).toBe('/leads');
        expect(activeNavHref(WORKSPACE_NAVIGATION.care, '/atendimento/estatisticas')).toBe('/leads/indicadores');
        expect(activeNavHref(WORKSPACE_NAVIGATION.care, '/fluxos')).toBe('/assistente');
        expect(activeNavHref(WORKSPACE_NAVIGATION.sales, '/goals-commissions')).toBe('/goals');
        expect(activeNavHref(WORKSPACE_NAVIGATION.sales, '/service-desk/knowledge')).toBe('/service-desk');
        expect(activeNavHref(WORKSPACE_NAVIGATION.sales, '/pipeline-old')).toBeNull();
    });

    it('keeps the global header as compact utility chrome with named icon controls', () => {
        expect(header).toContain('aria-label="Alternar tema"');
        expect(header).not.toContain('👋');
    });
});
