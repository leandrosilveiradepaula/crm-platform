/**
 * How the application shell looks for an organization: which navigation it
 * gets, where "home" is and which brand color the interface uses.
 *
 * Two layouts exist. `sales` is the commercial CRM (pipeline, proposals,
 * revenue). `care` puts service first: the day's overview, conversations,
 * the lead journey and the agenda. A layout changes navigation and the home
 * screen, and the care layout turns the commercial-only screens away (they
 * send the person home); every route that remains keeps its own permission
 * checks. No client name appears here: an organization picks a
 * layout in Settings, and organizations that never chose one get `care` when
 * their lead funnel is a health-care preset.
 */

import type { LeadFunnelPresetId } from './lead-funnel';
import { roleAllowsPermission } from '@/lib/permission-matrix';
import type { Permission } from '@/types/auth';

export const WORKSPACE_SETTINGS_KEY = 'workspace';

export const WORKSPACE_LAYOUTS = ['sales', 'care'] as const;
export type WorkspaceLayout = typeof WORKSPACE_LAYOUTS[number];

export const WORKSPACE_LAYOUT_LABELS: Readonly<Record<WorkspaceLayout, { name: string; description: string }>> = Object.freeze({
    sales: { name: 'Comercial', description: 'Painel de vendas, pipeline, propostas, pedidos e metas.' },
    care: { name: 'Atendimento', description: 'Tela Hoje, conversas, jornada das pessoas e agenda da semana. Os módulos de vendas ficam fora do menu.' },
});

/** Brand colors are vetted presets (contrast checked in both themes), never free CSS. */
export const BRAND_COLORS = ['verde', 'petroleo', 'ameixa', 'azul'] as const;
export type BrandColor = typeof BRAND_COLORS[number];
export const DEFAULT_BRAND_COLOR: BrandColor = 'verde';

export const BRAND_COLOR_OPTIONS: Readonly<Record<BrandColor, { name: string; swatch: string }>> = Object.freeze({
    verde: { name: 'Verde', swatch: '#1f6b5c' },
    petroleo: { name: 'Petróleo', swatch: '#1b5d85' },
    ameixa: { name: 'Ameixa', swatch: '#76406f' },
    azul: { name: 'Azul', swatch: '#2a4fd6' },
});

export interface WorkspaceSettings {
    layout?: WorkspaceLayout | string | null;
    color?: BrandColor | string | null;
    receptionMenu?: boolean | null;
}

export interface StoredWorkspaceSettings {
    layout?: WorkspaceLayout;
    color?: BrandColor;
    /** False turns the short reception menu off; absent means on. */
    receptionMenu?: boolean;
}

export interface Workspace {
    layout: WorkspaceLayout;
    color: BrandColor;
    /** True when the organization chose the layout; false when it was inferred. */
    layoutChosen: boolean;
    /** Service layout: the reception team gets the short menu (on unless turned off). */
    receptionMenu: boolean;
}

const isLayout = (value: unknown): value is WorkspaceLayout =>
    typeof value === 'string' && (WORKSPACE_LAYOUTS as readonly string[]).includes(value);
export const isBrandColor = (value: unknown): value is BrandColor =>
    typeof value === 'string' && (BRAND_COLORS as readonly string[]).includes(value);

/** Keep only known values; anything else is dropped, never stored. */
export function sanitizeWorkspaceSettings(input: unknown): StoredWorkspaceSettings {
    const raw = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as WorkspaceSettings;
    const stored: StoredWorkspaceSettings = {};
    if (isLayout(raw.layout)) stored.layout = raw.layout;
    if (isBrandColor(raw.color)) stored.color = raw.color;
    if (typeof raw.receptionMenu === 'boolean') stored.receptionMenu = raw.receptionMenu;
    return stored;
}

/** Health-care funnels start in the service layout until the organization chooses. */
export function defaultLayoutFor(funnelPreset: LeadFunnelPresetId | null | undefined): WorkspaceLayout {
    return funnelPreset === 'psychology_clinic' ? 'care' : 'sales';
}

export function resolveWorkspace(settings: unknown, funnelPreset?: LeadFunnelPresetId | null): Workspace {
    const stored = sanitizeWorkspaceSettings(settings);
    return Object.freeze({
        layout: stored.layout ?? defaultLayoutFor(funnelPreset),
        color: stored.color ?? DEFAULT_BRAND_COLOR,
        layoutChosen: Boolean(stored.layout),
        receptionMenu: stored.receptionMenu !== false,
    });
}

export const DEFAULT_WORKSPACE: Workspace = resolveWorkspace(null, null);

// ─── Navigation ──────────────────────────────────────────────────────────────

/** Icon names map to icons in the Sidebar; config stays free of UI imports. */
export type NavIcon =
    | 'today' | 'dashboard' | 'conversations' | 'journey' | 'agenda' | 'tasks' | 'indicators' | 'settings'
    | 'pipeline' | 'leads' | 'companies' | 'contacts' | 'contracts' | 'sales' | 'orders' | 'products'
    | 'price-lists' | 'proposals' | 'inbox' | 'automations' | 'service-desk' | 'reports' | 'goals' | 'integrations'
    | 'statistics' | 'assistant' | 'team-chat' | 'flows' | 'wallet' | 'receipt';

export interface NavItem {
    href: string;
    label: string;
    icon: NavIcon;
    /** Extra path prefixes that belong to this item (e.g. a detail route). */
    also?: readonly string[];
    /**
     * Permission the screen asks for. A menu hides the item from roles without
     * it, so nobody is sent to a page that only says "no access". The page and
     * its server actions still check on their own.
     */
    requires?: Permission;
}

export interface NavSection {
    /** Section heading; the first section of a layout has none. */
    label?: string;
    items: readonly NavItem[];
}

export interface WorkspaceNavigation {
    home: string;
    sections: readonly NavSection[];
    /** Phone bottom bar: three or four destinations; a last "Menu" button opens the drawer. */
    tabs: readonly NavItem[];
}

const SALES_SECTIONS: readonly NavSection[] = [
    { items: [{ href: '/dashboard', label: 'Início', icon: 'dashboard' }] },
    { label: 'Comercial', items: [
        { href: '/pipeline', label: 'Pipeline', icon: 'pipeline' },
        { href: '/leads', label: 'Leads', icon: 'leads' },
        { href: '/customers', label: 'Empresas', icon: 'companies' },
        { href: '/contacts', label: 'Contatos', icon: 'contacts' },
    ] },
    { label: 'Relacionamento', items: [
        { href: '/activities', label: 'Atividades', icon: 'tasks' },
        { href: '/contracts', label: 'Contratos', icon: 'contracts' },
    ] },
    { label: 'Receita', items: [
        { href: '/sales', label: 'Vendas', icon: 'sales' },
        { href: '/sales-orders', label: 'Pedidos', icon: 'orders' },
        { href: '/products', label: 'Produtos', icon: 'products' },
        { href: '/price-lists', label: 'Tabelas de preço', icon: 'price-lists' },
        { href: '/proposals', label: 'Propostas', icon: 'proposals' },
    ] },
    { label: 'Operação', items: [
        { href: '/atendimento', label: 'Atendimento', icon: 'conversations' },
        { href: '/inbox', label: 'Inbox', icon: 'inbox' },
        { href: '/automations', label: 'Automações', icon: 'automations' },
        { href: '/service-desk', label: 'Service Desk', icon: 'service-desk' },
    ] },
    { label: 'Análises', items: [
        { href: '/reports', label: 'Relatórios', icon: 'reports' },
        { href: '/goals', label: 'Metas', icon: 'goals', also: ['/goals-commissions'] },
    ] },
    { label: 'Administração', items: [
        { href: '/settings', label: 'Configurações', icon: 'settings' },
        { href: '/integrations', label: 'Integrações', icon: 'integrations' },
    ] },
];

const CARE_SECTIONS: readonly NavSection[] = [
    { items: [
        { href: '/hoje', label: 'Hoje', icon: 'today', requires: 'leads:edit' },
        { href: '/atendimento', label: 'Conversas', icon: 'conversations', requires: 'leads:edit' },
        { href: '/leads', label: 'Jornada', icon: 'journey' },
        { href: '/agenda', label: 'Agenda', icon: 'agenda', requires: 'leads:edit' },
        { href: '/activities', label: 'Tarefas', icon: 'tasks' },
        { href: '/atendimento/equipe', label: 'Chat da equipe', icon: 'team-chat', requires: 'leads:edit' },
        // Back in the full menu at Leandro's request (10/12): administrators show it to the owner.
        { href: '/minha-agenda', label: 'Minha agenda', icon: 'agenda' },
    ] },
    // Administrators and managers reach the money screens from here; the financial profile has its own menu.
    { label: 'Financeiro', items: [
        { href: '/financeiro', label: 'Painel financeiro', icon: 'indicators', requires: 'billing:view' },
        { href: '/financeiro/revisao', label: 'Revisão financeira', icon: 'wallet', requires: 'billing:view' },
        { href: '/financeiro/saldos', label: 'Cobranças', icon: 'receipt', requires: 'billing:view' },
        { href: '/financeiro/inadimplencia', label: 'Inadimplência', icon: 'wallet', requires: 'billing:view' },
        { href: '/financeiro/recebimentos', label: 'Recebimentos', icon: 'reports', requires: 'billing:view' },
        { href: '/financeiro/conciliacao', label: 'Conciliação Pix', icon: 'reports', requires: 'billing:view' },
        { href: '/financeiro/comprovantes', label: 'Comprovantes Pix', icon: 'receipt', requires: 'billing:confirm' },
        { href: '/financeiro/convenios', label: 'Convênios', icon: 'wallet', requires: 'billing:view' },
        { href: '/financeiro/pacotes', label: 'Pacotes', icon: 'wallet', requires: 'billing:view' },
        { href: '/financeiro/repasses', label: 'Repasses', icon: 'wallet', requires: 'billing:view' },
        { href: '/financeiro/despesas', label: 'Despesas', icon: 'receipt', requires: 'billing:view' },
        { href: '/financeiro/resultado', label: 'Resultado', icon: 'indicators', requires: 'billing:view' },
        { href: '/financeiro/dmed', label: 'DMED', icon: 'reports', requires: 'billing:confirm' },
    ] },
    { label: 'Gestão', items: [
        // One place for the numbers: patients, conversations, cancellations, satisfaction and the TV.
        { href: '/leads/indicadores', label: 'Relatórios', icon: 'indicators', also: ['/atendimento/estatisticas'] },
        // Fluxos is part of the assistant: it opens from Agente IA.
        { href: '/assistente', label: 'Agente IA', icon: 'assistant', also: ['/fluxos'], requires: 'settings:manage_organization' },
        { href: '/settings', label: 'Configurações', icon: 'settings' },
    ] },
];

/** Financial profile: one destination and no person or sales search. */
export const BILLING_NAVIGATION: WorkspaceNavigation = Object.freeze({
    home: '/financeiro',
    sections: [{ items: [
        { href: '/financeiro', label: 'Painel', icon: 'indicators' as const },
        { href: '/financeiro/revisao', label: 'Revisão financeira', icon: 'wallet' as const },
        { href: '/financeiro/saldos', label: 'Cobranças', icon: 'receipt' as const },
        { href: '/financeiro/inadimplencia', label: 'Inadimplência', icon: 'wallet' as const },
        { href: '/financeiro/recebimentos', label: 'Recebimentos', icon: 'reports' as const },
        { href: '/financeiro/conciliacao', label: 'Conciliação Pix', icon: 'reports' as const },
        { href: '/financeiro/comprovantes', label: 'Comprovantes Pix', icon: 'receipt' as const },
        { href: '/financeiro/convenios', label: 'Convênios', icon: 'wallet' as const },
        { href: '/financeiro/pacotes', label: 'Pacotes', icon: 'wallet' as const },
        { href: '/financeiro/repasses', label: 'Repasses', icon: 'wallet' as const },
        { href: '/financeiro/despesas', label: 'Despesas', icon: 'receipt' as const },
        { href: '/financeiro/resultado', label: 'Resultado', icon: 'indicators' as const },
        { href: '/financeiro/dmed', label: 'DMED', icon: 'reports' as const },
    ] }],
    tabs: [
        { href: '/financeiro', label: 'Painel', icon: 'indicators' as const },
        { href: '/financeiro/revisao', label: 'Revisão', icon: 'wallet' as const },
        { href: '/financeiro/saldos', label: 'Saldos', icon: 'receipt' as const },
        { href: '/financeiro/inadimplencia', label: 'Atrasos', icon: 'wallet' as const },
        { href: '/financeiro/recebimentos', label: 'Recebido', icon: 'reports' as const },
        { href: '/financeiro/conciliacao', label: 'Pix', icon: 'reports' as const },
        { href: '/financeiro/comprovantes', label: 'Comprovantes', icon: 'receipt' as const },
        { href: '/financeiro/convenios', label: 'Convênios', icon: 'wallet' as const },
        { href: '/financeiro/pacotes', label: 'Pacotes', icon: 'wallet' as const },
        { href: '/financeiro/repasses', label: 'Repasses', icon: 'wallet' as const },
        { href: '/financeiro/despesas', label: 'Despesas', icon: 'receipt' as const },
        { href: '/financeiro/resultado', label: 'Resultado', icon: 'indicators' as const },
        { href: '/financeiro/dmed', label: 'DMED', icon: 'reports' as const },
    ],
});

/** Every screen the financial profile may open: its menu plus the screens reached from inside another one. */
export const BILLING_PATHS: readonly string[] = [
    ...BILLING_NAVIGATION.sections.flatMap((section) => section.items.map((item) => item.href)),
    '/financeiro/extrato',
];

/**
 * A professional's own day. In the full menu (administrators, managers) and
 * the only item of a professional-only user; the reception still opens any
 * professional's day from the Agenda ("Dia do profissional").
 */
const MY_AGENDA_ITEM: NavItem = { href: '/minha-agenda', label: 'Minha agenda', icon: 'agenda' };

/**
 * Screens of the service layout that open from inside another one (Relatórios,
 * Agente IA, Agenda) rather than from the menu. The search (Ctrl+K) still
 * lists them, so nothing becomes hard to find.
 */
export const CARE_SEARCH_EXTRAS: readonly NavItem[] = [
    { href: '/atendimento/estatisticas', label: 'Relatórios de conversas', icon: 'statistics' },
    { href: '/leads/indicadores/cancelamentos', label: 'Cancelamentos e faltas', icon: 'indicators', requires: 'settings:manage_organization' },
    { href: '/leads/indicadores/satisfacao', label: 'Satisfação', icon: 'indicators' },
    { href: '/fluxos', label: 'Fluxos', icon: 'flows', requires: 'settings:manage_organization' },
];

export const WORKSPACE_NAVIGATION: Readonly<Record<WorkspaceLayout, WorkspaceNavigation>> = Object.freeze({
    sales: {
        home: '/dashboard',
        sections: SALES_SECTIONS,
        tabs: [SALES_SECTIONS[0].items[0], SALES_SECTIONS[1].items[0], SALES_SECTIONS[1].items[1]],
    },
    care: {
        home: '/hoje',
        sections: CARE_SECTIONS,
        tabs: [CARE_SECTIONS[0].items[0], CARE_SECTIONS[0].items[1], CARE_SECTIONS[0].items[2], CARE_SECTIONS[0].items[3]],
    },
});

/**
 * Reception menu of the service layout: the few places the front desk works
 * in every day. Nothing is removed: the other screens keep their addresses,
 * the search (Ctrl+K) still lists every destination, and administrators and
 * managers keep the full menu. Hiding an item is not access control: every
 * route and server action checks permissions on its own.
 */
const RECEPTION_SECTIONS: readonly NavSection[] = [
    { items: [
        CARE_SECTIONS[0].items[0], // Hoje
        CARE_SECTIONS[0].items[1], // Conversas
        CARE_SECTIONS[0].items[3], // Agenda
        CARE_SECTIONS[0].items[4], // Tarefas
        CARE_SECTIONS[0].items[5], // Chat da equipe
    ] },
];

export const RECEPTION_NAVIGATION: WorkspaceNavigation = Object.freeze({
    home: '/hoje',
    sections: RECEPTION_SECTIONS,
    tabs: [RECEPTION_SECTIONS[0].items[0], RECEPTION_SECTIONS[0].items[1], RECEPTION_SECTIONS[0].items[2], RECEPTION_SECTIONS[0].items[3]],
});

/** Roles that do the front-desk work; administrators and managers are never in it. */
export const RECEPTION_ROLES = ['vendedor', 'support'] as const;

export function isReceptionRole(role: string | null | undefined): boolean {
    return typeof role === 'string' && (RECEPTION_ROLES as readonly string[]).includes(role);
}

/**
 * Menu of a psychologist (or any professional of the Agenda) who only sees
 * patients: their own day, nothing else. Given to users linked to a
 * professional whose role does not run the agenda (no `leads:edit`).
 */
const PROFESSIONAL_SECTIONS: readonly NavSection[] = [
    { items: [MY_AGENDA_ITEM] },
];

export const PROFESSIONAL_NAVIGATION: WorkspaceNavigation = Object.freeze({
    home: '/minha-agenda',
    sections: PROFESSIONAL_SECTIONS,
    tabs: [PROFESSIONAL_SECTIONS[0].items[0]],
});

/**
 * "Consulta" (support) only reads: it opens the patient list and record, the
 * tasks and the reports. Today, Conversas, Agenda and the team chat need
 * `leads:edit`, so they are not in its menu. It lands on Jornada.
 */
const CONSULTA_SECTIONS: readonly NavSection[] = [
    { items: [
        CARE_SECTIONS[0].items[2], // Jornada
        CARE_SECTIONS[0].items[4], // Tarefas
        CARE_SECTIONS[2].items[0], // Relatórios
    ] },
];

export const CONSULTA_NAVIGATION: WorkspaceNavigation = Object.freeze({
    home: '/leads',
    sections: CONSULTA_SECTIONS,
    tabs: [CONSULTA_SECTIONS[0].items[0], CONSULTA_SECTIONS[0].items[1], CONSULTA_SECTIONS[0].items[2]],
});

/** Whether this person gets the short reception menu in the service layout. A professional-only user never does. */
export function usesReceptionMenu(role: string | null | undefined, receptionMenu: boolean, professionalOnly = false): boolean {
    return !professionalOnly && receptionMenu && isReceptionRole(role);
}

/** Whether this role may open the screen behind a menu item; an unknown role (profile still loading) sees everything. */
export function roleSeesNavItem(role: string | null | undefined, item: Pick<NavItem, 'requires'>): boolean {
    return !role || !item.requires || roleAllowsPermission(role, item.requires);
}

const navigationByRole = new Map<string, WorkspaceNavigation>();

/**
 * The menu without the items this role cannot open. Nothing else changes: the
 * same object comes back when nothing was removed, so a menu is only ever a
 * shorter list, never a different one.
 */
function navigationForRole(key: string, navigation: WorkspaceNavigation, role: string | null | undefined): WorkspaceNavigation {
    if (!role) return navigation;
    const cacheKey = `${key}:${role}`;
    const cached = navigationByRole.get(cacheKey);
    if (cached) return cached;
    const keep = (item: NavItem) => roleSeesNavItem(role, item);
    const sections = navigation.sections.map((section) => ({ ...section, items: section.items.filter(keep) })).filter((section) => section.items.length > 0);
    const tabs = navigation.tabs.filter(keep);
    const removed = sections.reduce((total, section) => total + section.items.length, 0) < navigation.sections.reduce((total, section) => total + section.items.length, 0) || tabs.length < navigation.tabs.length;
    const result = removed ? { home: navigation.home, sections, tabs } : navigation;
    navigationByRole.set(cacheKey, result);
    return result;
}

/** Navigation of the service layout for one person. */
export function careNavigationFor(role: string | null | undefined, receptionMenu: boolean, professionalOnly = false): WorkspaceNavigation {
    if (professionalOnly) return PROFESSIONAL_NAVIGATION;
    if (role === 'finance') return BILLING_NAVIGATION;
    if (role === 'support') return CONSULTA_NAVIGATION;
    return usesReceptionMenu(role, receptionMenu)
        ? navigationForRole('reception', RECEPTION_NAVIGATION, role)
        : navigationForRole('full', WORKSPACE_NAVIGATION.care, role);
}

const belongs = (prefix: string, pathname: string) => pathname === prefix || pathname.startsWith(prefix + '/');

/**
 * Screens of the commercial CRM that a clinic does not use. In the care layout
 * they are not offered anywhere and an address typed or bookmarked sends the
 * person home. /activities (Tarefas), /atendimento and /leads are shared with
 * the clinic and stay out of this list.
 */
export const CARE_TURNED_AWAY_PATHS: readonly string[] = Object.freeze([
    '/pipeline', '/products', '/price-lists', '/proposals', '/contracts', '/sales', '/sales-orders',
    '/goals', '/goals-commissions', '/customers', '/contacts', '/automations', '/reports',
    '/integrations', '/service-desk', '/inbox',
]);

export function isTurnedAwayInCare(pathname: string): boolean {
    return CARE_TURNED_AWAY_PATHS.some((prefix) => belongs(prefix, pathname));
}

/**
 * The item that owns `pathname`: the longest matching prefix wins, so
 * /leads/indicadores selects "Indicadores" and not "Jornada".
 */
export function activeNavHref(navigation: WorkspaceNavigation, pathname: string): string | null {
    let best: { href: string; length: number } | null = null;
    for (const section of navigation.sections) {
        for (const item of section.items) {
            for (const prefix of [item.href, ...(item.also || [])]) {
                if (belongs(prefix, pathname) && (!best || prefix.length > best.length)) best = { href: item.href, length: prefix.length };
            }
        }
    }
    return best?.href ?? null;
}

/** One or two letters for the brand tile when the organization has no logo. */
export function brandInitials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean)
        .filter((word) => !/^(da|de|do|das|dos|e|clínica|clinica)$/i.test(word));
    const pick = words.length ? words : name.trim().split(/\s+/).filter(Boolean);
    if (!pick.length) return '•';
    return pick[0].charAt(0).toUpperCase();
}
