import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARE_SEARCH_EXTRAS, CARE_TURNED_AWAY_PATHS, WORKSPACE_NAVIGATION, careNavigationFor, isTurnedAwayInCare, roleSeesNavItem } from '../src/config/workspace';
import {
    CARE_SETTINGS_ENTRIES, CARE_SETTINGS_GROUPS, careSettingsEntryFor, careSettingsHref, visibleCareSettingsEntries,
} from '../src/config/settings-sections';
import { roleAllowsPermission } from '../src/lib/permission-matrix';
import { SCHEDULING_AREAS } from '../src/components/settings/SchedulingSettings';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const hrefs = (navigation: { sections: readonly { items: readonly { href: string }[] }[] }) => navigation.sections.flatMap((section) => section.items.map((item) => item.href));
const labels = (navigation: { sections: readonly { items: readonly { label: string }[] }[] }) => navigation.sections.flatMap((section) => section.items.map((item) => item.label));
const CARE_ROLES = ['admin', 'manager', 'finance', 'vendedor', 'support', 'therapist'];

describe('menu by role', () => {
    it('shows the money screens to administrators and managers, with Comprovantes and DMED only for who can confirm', () => {
        const admin = hrefs(careNavigationFor('admin', true));
        const manager = hrefs(careNavigationFor('manager', true));
        for (const href of ['/financeiro', '/financeiro/revisao', '/financeiro/saldos', '/financeiro/inadimplencia', '/financeiro/recebimentos', '/financeiro/conciliacao', '/financeiro/convenios', '/financeiro/pacotes', '/financeiro/repasses', '/financeiro/despesas', '/financeiro/resultado']) {
            expect(admin).toContain(href);
            expect(manager).toContain(href);
        }
        expect(admin).toContain('/financeiro/comprovantes');
        expect(manager).not.toContain('/financeiro/comprovantes');
        expect(admin).toContain('/financeiro/dmed');
        expect(manager).not.toContain('/financeiro/dmed');
    });

    it('lists no screen the role would be refused', () => {
        for (const role of CARE_ROLES.filter((item) => item !== 'finance' && item !== 'therapist')) {
            for (const receptionMenu of [true, false]) {
                for (const section of careNavigationFor(role, receptionMenu).sections) {
                    for (const item of section.items) {
                        if (!item.requires) continue;
                        expect(roleAllowsPermission(role, item.requires), `${role} sees ${item.label}`).toBe(true);
                    }
                }
            }
        }
        expect(roleSeesNavItem('support', { requires: 'leads:edit' })).toBe(false);
        expect(roleSeesNavItem('support', { requires: 'settings:manage_organization' })).toBe(false);
        expect(roleSeesNavItem(null, { requires: 'settings:manage_organization' })).toBe(true);
    });

    it('keeps Agente IA and Fluxos for administrators only, in the menu and in the search', () => {
        expect(hrefs(careNavigationFor('manager', true))).not.toContain('/assistente');
        expect(roleSeesNavItem('manager', CARE_SEARCH_EXTRAS.find((item) => item.href === '/fluxos')!)).toBe(false);
        expect(roleSeesNavItem('manager', CARE_SEARCH_EXTRAS.find((item) => item.href === '/leads/indicadores/cancelamentos')!)).toBe(false);
        expect(roleSeesNavItem('admin', CARE_SEARCH_EXTRAS.find((item) => item.href === '/fluxos')!)).toBe(true);
        expect(source('src/components/layout/CareCommandBar.tsx')).toContain('roleSeesNavItem(profile?.role, item)');
    });

    it('pins the visible labels of the full care menu and the role names', () => {
        expect(labels(WORKSPACE_NAVIGATION.care)).toEqual(['Hoje', 'Conversas', 'Jornada', 'Agenda', 'Tarefas', 'Chat da equipe', 'Minha agenda',
            'Painel financeiro', 'Revisão financeira', 'Cobranças', 'Inadimplência', 'Recebimentos', 'Conciliação Pix', 'Comprovantes Pix', 'Convênios', 'Pacotes', 'Repasses', 'Despesas', 'Resultado', 'DMED',
            'Relatórios', 'Agente IA', 'Configurações']);
        expect(WORKSPACE_NAVIGATION.care.sections.map((section) => section.label)).toEqual([undefined, 'Financeiro', 'Gestão']);
        const nav = source('src/components/layout/CareNav.tsx');
        for (const text of ["manager: 'Gerente'", "support: 'Consulta'", "therapist: 'Terapeuta'", "vendedor: 'Recepção'"]) expect(nav).toContain(text);
    });
});

describe('Configurações of the service layout', () => {
    it('covers every area of the agenda tab and every tab of the screen exactly once', () => {
        const areas = CARE_SETTINGS_ENTRIES.filter((entry) => entry.tab === 'scheduling').map((entry) => entry.area);
        expect([...areas].sort()).toEqual([...SCHEDULING_AREAS].sort());
        const tabs = CARE_SETTINGS_ENTRIES.filter((entry) => entry.tab && entry.tab !== 'scheduling').map((entry) => entry.tab);
        expect([...tabs].sort()).toEqual(['alerts', 'audit', 'branding', 'channels', 'general', 'pipeline', 'profile', 'security', 'survey', 'users']);
        expect(new Set(CARE_SETTINGS_ENTRIES.map((entry) => entry.id)).size).toBe(CARE_SETTINGS_ENTRIES.length);
    });

    it('groups by subject: payment is not under the agenda and the agenda holds no cadastro', () => {
        const group = (id: string) => CARE_SETTINGS_ENTRIES.find((entry) => entry.id === id)!.group;
        expect(group('payment')).toBe('finance');
        expect(group('payouts')).toBe('finance');
        expect(group('session-notes')).toBe('records');
        expect(group('services')).toBe('care');
        expect(group('professionals')).toBe('team');
        expect(group('units')).toBe('clinic');
        expect(group('assistant')).toBe('assistant');
        const known = new Set(CARE_SETTINGS_GROUPS.map((item) => item.id));
        for (const entry of CARE_SETTINGS_ENTRIES) expect(known.has(entry.group)).toBe(true);
    });

    it('keeps the old addresses working', () => {
        expect(careSettingsEntryFor('scheduling', 'plans')?.id).toBe('plans');
        expect(careSettingsEntryFor('scheduling', 'professionals')?.id).toBe('professionals');
        expect(careSettingsEntryFor('scheduling', null)?.id).toBe('official');
        expect(careSettingsEntryFor('alerts', null)?.id).toBe('phone-alerts');
        expect(careSettingsEntryFor('profile', null)?.unlisted).toBe(true);
        expect(careSettingsEntryFor('scheduling', 'nope')).toBeNull();
        expect(careSettingsEntryFor(null, null)).toBeNull();
        expect(careSettingsHref(careSettingsEntryFor('scheduling', 'units')!)).toBe('/settings?tab=scheduling&area=units');
        expect(careSettingsHref(CARE_SETTINGS_ENTRIES.find((entry) => entry.id === 'payouts')!)).toBe('/financeiro/repasses');
    });

    it('lists for each role only what it can open', () => {
        const ids = (role: string | null) => visibleCareSettingsEntries(role).map((entry) => entry.id);
        expect(ids('admin')).toHaveLength(CARE_SETTINGS_ENTRIES.filter((entry) => !entry.unlisted).length);
        expect(ids('manager')).toEqual(expect.arrayContaining(['general', 'journey', 'security', 'payouts']));
        expect(ids('manager')).not.toEqual(expect.arrayContaining(['services']));
        expect(ids('manager')).not.toContain('users');
        expect(ids('manager')).not.toContain('assistant');
        expect(ids('vendedor')).toEqual(['general', 'security']);
        expect(ids('admin')).not.toContain('profile');
        expect(ids(null)).toContain('services');
    });

    it('is wired: the care layout uses the grouped list, the agenda keeps all its state in one component', () => {
        const client = source('src/app/(dashboard)/settings/client-page.tsx');
        expect(client).toContain("props.initialWorkspace?.layout === 'care' ? <CareSettingsPage");
        expect(client).toContain('visibleCareSettingsEntries(profile?.role)');
        expect(client).toContain('aria-label="Seções de configurações"');
        const scheduling = source('src/components/settings/SchedulingSettings.tsx');
        expect(scheduling).toContain('onAreaChange');
        expect(scheduling).toContain('{!controlled && <nav aria-label="Partes da agenda"');
        for (const link of ['/assistente', '/fluxos', '/financeiro/repasses']) {
            expect(CARE_SETTINGS_ENTRIES.some((entry) => entry.href === link)).toBe(true);
        }
    });
});

describe('commercial screens in the clinic layout', () => {
    it('turns away the commercial-only addresses and their sub-routes', () => {
        for (const path of ['/pipeline', '/pipeline/proposals/editor/abc', '/products', '/price-lists', '/proposals', '/contracts', '/sales', '/sales-orders', '/goals', '/goals-commissions', '/customers', '/contacts', '/automations', '/reports', '/integrations', '/service-desk', '/service-desk/knowledge', '/inbox']) {
            expect(isTurnedAwayInCare(path), path).toBe(true);
        }
    });

    it('keeps every screen the clinic menu, the search or a clinic link uses', () => {
        const kept = [...WORKSPACE_NAVIGATION.care.sections.flatMap((section) => section.items), ...CARE_SEARCH_EXTRAS].flatMap((item) => [item.href, ...(item.also ?? [])]);
        for (const path of [...kept, '/activities', '/atendimento', '/leads', '/minha-agenda', '/dashboard', '/design-preview', '/painel']) {
            expect(isTurnedAwayInCare(path), path).toBe(false);
        }
        // /sales must not catch /sales-orders by prefix and the list holds no entry the care menu offers.
        expect(CARE_TURNED_AWAY_PATHS.filter((prefix) => kept.includes(prefix))).toEqual([]);
    });

    it('is applied by the dashboard layout in the care layout only, after the role redirects', () => {
        const layout = source('src/app/(dashboard)/layout.tsx');
        expect(layout).toContain("shell.workspace.layout === 'care'");
        expect(layout).toContain('isTurnedAwayInCare(pathname)');
        expect(layout.indexOf('shell.billingOnly')).toBeLessThan(layout.indexOf('isTurnedAwayInCare(pathname)'));
    });
});
