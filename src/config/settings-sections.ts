/**
 * Where each clinic setting lives in Configurações. The service layout groups
 * them by what they are about, not by the screen that used to hold them: the
 * old "Agenda" tab carried services, health plans, payment and audio notes
 * next to the agenda itself.
 *
 * Nothing here stores data. An entry points at an existing tab (and, for the
 * "scheduling" tab, one of its areas) or at another screen, so the old
 * `?tab=…&area=…` addresses keep working.
 */

import { roleAllowsPermission } from '@/lib/permission-matrix';
import type { Permission } from '@/types/auth';

export type CareSettingsGroupId = 'clinic' | 'team' | 'care' | 'finance' | 'assistant' | 'records';

export interface CareSettingsGroup {
    id: CareSettingsGroupId;
    label: string;
}

export const CARE_SETTINGS_GROUPS: readonly CareSettingsGroup[] = Object.freeze([
    { id: 'clinic', label: 'Clínica' },
    { id: 'team', label: 'Equipe' },
    { id: 'care', label: 'Atendimento' },
    { id: 'finance', label: 'Financeiro' },
    { id: 'assistant', label: 'Assistente e canais' },
    { id: 'records', label: 'Prontuário e segurança' },
]);

export interface CareSettingsEntry {
    id: string;
    label: string;
    group: CareSettingsGroupId;
    /** Existing tab of the settings screen that holds the content. */
    tab?: string;
    /** For the "scheduling" tab: which of its areas. */
    area?: string;
    /** Another screen that owns the setting; the entry opens it. */
    href?: string;
    /** Permission the content asks for; the entry is hidden from roles without it. */
    requires?: Permission;
    /** Reachable by address but not listed (the person's own profile opens from the account menu). */
    unlisted?: boolean;
}

export const CARE_SETTINGS_ENTRIES: readonly CareSettingsEntry[] = Object.freeze([
    { id: 'general', label: 'Dados da clínica', group: 'clinic', tab: 'general' },
    { id: 'branding', label: 'Identidade', group: 'clinic', tab: 'branding', requires: 'settings:manage_organization' },
    { id: 'units', label: 'Unidades e salas', group: 'clinic', tab: 'scheduling', area: 'units', requires: 'settings:manage_organization' },

    { id: 'users', label: 'Usuários e perfis', group: 'team', tab: 'users', requires: 'settings:manage_users' },
    { id: 'professionals', label: 'Profissionais', group: 'team', tab: 'scheduling', area: 'professionals', requires: 'settings:manage_organization' },

    { id: 'services', label: 'Serviços', group: 'care', tab: 'scheduling', area: 'services', requires: 'settings:manage_organization' },
    { id: 'plans', label: 'Planos de saúde', group: 'care', tab: 'scheduling', area: 'plans', requires: 'settings:manage_organization' },
    { id: 'official', label: 'Agenda oficial', group: 'care', tab: 'scheduling', area: 'official', requires: 'settings:manage_organization' },
    { id: 'hours', label: 'Horários', group: 'care', tab: 'scheduling', area: 'hours', requires: 'settings:manage_organization' },
    { id: 'reminder', label: 'Lembrete da consulta', group: 'care', tab: 'scheduling', area: 'reminder', requires: 'settings:manage_organization' },
    { id: 'online-notice', label: 'Aviso de mudança para online', group: 'care', tab: 'scheduling', area: 'alerts', requires: 'settings:manage_organization' },
    { id: 'phone-alerts', label: 'Alertas no celular', group: 'care', tab: 'alerts', requires: 'settings:manage_organization' },
    { id: 'survey', label: 'Pesquisa de satisfação', group: 'care', tab: 'survey', requires: 'settings:manage_organization' },
    { id: 'journey', label: 'Jornada do paciente', group: 'care', tab: 'pipeline', requires: 'settings:configure_pipeline' },

    { id: 'payment', label: 'Pagamento e cobrança', group: 'finance', tab: 'scheduling', area: 'payment', requires: 'settings:manage_organization' },
    { id: 'payouts', label: 'Regras do repasse', group: 'finance', href: '/financeiro/repasses', requires: 'billing:view' },

    { id: 'channels', label: 'Canais', group: 'assistant', tab: 'channels', requires: 'integrations:manage' },
    { id: 'assistant', label: 'Agente de IA', group: 'assistant', href: '/assistente', requires: 'settings:manage_organization' },
    { id: 'flows', label: 'Fluxos', group: 'assistant', href: '/fluxos', requires: 'settings:manage_organization' },

    { id: 'session-notes', label: 'Anotações por áudio', group: 'records', tab: 'scheduling', area: 'audio', requires: 'settings:manage_organization' },
    { id: 'security', label: 'Segurança', group: 'records', tab: 'security' },
    { id: 'audit', label: 'Auditoria', group: 'records', tab: 'audit', requires: 'audit:view' },

    { id: 'profile', label: 'Meu perfil', group: 'team', tab: 'profile', unlisted: true },
] satisfies CareSettingsEntry[]);

/** Entries a role can open, listed ones only, in menu order. An unknown role (profile loading) sees them all. */
export function visibleCareSettingsEntries(role: string | null | undefined): CareSettingsEntry[] {
    return CARE_SETTINGS_ENTRIES.filter((entry) => !entry.unlisted && (!role || !entry.requires || roleAllowsPermission(role, entry.requires)));
}

/** The entry an address opens: `?tab=` and, for the agenda tab, `?area=`. Null when nothing matches. */
export function careSettingsEntryFor(tab: string | null | undefined, area: string | null | undefined): CareSettingsEntry | null {
    if (!tab) return null;
    if (tab === 'scheduling') {
        const wanted = area || 'official';
        return CARE_SETTINGS_ENTRIES.find((entry) => entry.tab === 'scheduling' && entry.area === wanted) ?? null;
    }
    return CARE_SETTINGS_ENTRIES.find((entry) => entry.tab === tab) ?? null;
}

/** The address of an entry on the settings screen. */
export function careSettingsHref(entry: CareSettingsEntry): string {
    if (entry.href) return entry.href;
    const params = new URLSearchParams({ tab: entry.tab ?? 'general' });
    if (entry.area) params.set('area', entry.area);
    return `/settings?${params.toString()}`;
}
