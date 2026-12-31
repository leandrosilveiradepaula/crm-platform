import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_NAVIGATION, careNavigationFor } from '../src/config/workspace';
import { CARE_SETTINGS_ENTRIES, visibleCareSettingsEntries } from '../src/config/settings-sections';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const D = 'src/app/(dashboard)/';
const hrefs = (navigation: { sections: readonly { items: readonly { href: string }[] }[] }) => navigation.sections.flatMap((section) => section.items.map((item) => item.href));

const FINANCE = ['/financeiro', '/financeiro/revisao', '/financeiro/saldos', '/financeiro/inadimplencia', '/financeiro/recebimentos', '/financeiro/conciliacao', '/financeiro/comprovantes', '/financeiro/convenios', '/financeiro/pacotes', '/financeiro/repasses', '/financeiro/despesas', '/financeiro/resultado', '/financeiro/dmed'];
const DESK = ['/hoje', '/atendimento', '/agenda', '/activities', '/atendimento/equipe'];
const FULL_WITHOUT_MONEY_AND_AGENT = ['/hoje', '/atendimento', '/leads', '/agenda', '/activities', '/atendimento/equipe', '/minha-agenda', '/leads/indicadores', '/settings'];

/** The file that holds the first permission check of each screen the menu can show. */
const SCREEN_GUARD: Record<string, string> = {
    '/hoje': D + 'hoje/actions.ts',
    '/atendimento': D + 'atendimento/actions.ts',
    '/agenda': D + 'agenda/actions.ts',
    '/atendimento/equipe': D + 'atendimento/equipe/page.tsx',
    '/financeiro': D + 'financeiro/page.tsx',
    '/financeiro/revisao': D + 'financeiro/revisao/page.tsx',
    '/financeiro/saldos': D + 'financeiro/saldos/page.tsx',
    '/financeiro/inadimplencia': D + 'financeiro/inadimplencia/page.tsx',
    '/financeiro/recebimentos': D + 'financeiro/recebimentos/page.tsx',
    '/financeiro/conciliacao': D + 'financeiro/conciliacao/page.tsx',
    '/financeiro/comprovantes': D + 'financeiro/comprovantes/page.tsx',
    '/financeiro/convenios': D + 'financeiro/convenios/page.tsx',
    '/financeiro/pacotes': D + 'financeiro/pacotes/page.tsx',
    '/financeiro/repasses': D + 'financeiro/repasses/page.tsx',
    '/financeiro/despesas': D + 'financeiro/despesas/page.tsx',
    '/financeiro/resultado': D + 'financeiro/resultado/page.tsx',
    '/financeiro/dmed': D + 'financeiro/dmed/page.tsx',
    '/assistente': D + 'settings/actions.ts',
    '/leads/indicadores/cancelamentos': D + 'leads/actions.ts',
    '/fluxos': D + 'settings/actions.ts',
};

describe('what each role sees in the clinic menu', () => {
    it('pins the full table', () => {
        expect(hrefs(careNavigationFor('admin', true))).toEqual(hrefs(WORKSPACE_NAVIGATION.care));
        expect(hrefs(careNavigationFor('manager', true)).filter((href) => !FINANCE.includes(href))).toEqual(FULL_WITHOUT_MONEY_AND_AGENT);
        expect(hrefs(careNavigationFor('manager', true)).filter((href) => FINANCE.includes(href))).toEqual(FINANCE.filter((href) => href !== '/financeiro/comprovantes' && href !== '/financeiro/dmed'));
        expect(hrefs(careNavigationFor('vendedor', true))).toEqual(DESK);
        // Consulta only reads: the screens that need leads:edit are not in its menu.
        expect(hrefs(careNavigationFor('support', true))).toEqual(['/leads', '/activities', '/leads/indicadores']);
        expect(hrefs(careNavigationFor('support', false))).toEqual(['/leads', '/activities', '/leads/indicadores']);
        expect(hrefs(careNavigationFor('finance', true))).toEqual(FINANCE);
        expect(hrefs(careNavigationFor('therapist', true, true))).toEqual(['/minha-agenda']);
    });

    it('gives the front desk the full menu, without the money and the agent, when the short menu is off', () => {
        expect(hrefs(careNavigationFor('vendedor', false))).toEqual(FULL_WITHOUT_MONEY_AND_AGENT);
    });
});

describe('menu and screen agree', () => {
    it('every item that declares a permission points at a screen that checks that same permission', () => {
        const declared = WORKSPACE_NAVIGATION.care.sections.flatMap((section) => section.items).filter((item) => item.requires);
        expect(declared.length).toBeGreaterThanOrEqual(13);
        for (const item of declared) {
            const guard = SCREEN_GUARD[item.href];
            expect(guard, `no guard file mapped for ${item.href}`).toBeTruthy();
            expect(source(guard), `${item.href} does not check ${item.requires}`).toContain(`requirePermission('${item.requires}')`);
        }
    });

    it('every settings entry that declares a permission opens content that checks it', () => {
        const guards: Record<string, string[]> = {
            'settings:manage_organization': [D + 'settings/actions.ts', D + 'settings/scheduling-actions.ts'],
            'settings:manage_users': [D + 'settings/actions.ts'],
            'audit:view': [D + 'settings/audit-actions.ts'],
            'integrations:manage': [D + 'settings/channel-actions.ts'],
            'settings:configure_pipeline': ['src/lib/admin-audit.ts'],
            'billing:view': [D + 'financeiro/repasses/page.tsx'],
        };
        for (const entry of CARE_SETTINGS_ENTRIES.filter((item) => item.requires)) {
            const files = guards[entry.requires!];
            expect(files, `no guard mapped for ${entry.requires}`).toBeTruthy();
            expect(files.some((file) => source(file).includes(`'${entry.requires}'`)), `${entry.id} -> ${entry.requires}`).toBe(true);
        }
    });

    it('lists the settings each role can open', () => {
        const ids = (role: string) => visibleCareSettingsEntries(role).map((entry) => entry.id);
        expect(ids('manager')).toEqual(['general', 'journey', 'payouts', 'security']);
        expect(ids('vendedor')).toEqual(['general', 'security']);
        expect(ids('support')).toEqual(['general', 'security']);
        expect(ids('finance')).toEqual(['general', 'payouts', 'security']);
    });

    it('keeps the roles with a confined menu confined on the server too', () => {
        const layout = source(D + 'layout.tsx');
        expect(layout).toContain('shell.ownAgendaOnly');
        expect(layout).toContain('shell.billingOnly');
        const auth = source('src/lib/auth-server.ts');
        expect(auth).toContain('allowOwnAgendaOnly');
        expect(auth).toContain('allowBillingOnly');
    });
});
