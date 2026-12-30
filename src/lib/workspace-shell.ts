import { cache } from 'react';
import { requireSessionContext } from '@/lib/auth-server';
import { SettingsService } from '@/services/SettingsService';
import { resolveOrganizationBrand } from '@/config/brand';
import { DEFAULT_WORKSPACE, resolveWorkspace, type Workspace } from '@/config/workspace';
import { createAdminClient } from '@/lib/supabase/admin';
import { isOwnAgendaOnlyRole, roleAllowsPermission } from '@/lib/permission-matrix';
import { SessionNoteService } from '@/services/SessionNoteService';

export interface WorkspaceShell {
    workspace: Workspace;
    /** Organization name and logo for the navigation header. */
    brand: { name: string; logoUrl: string | null; logoTone: 'light' | 'dark' };
    /**
     * The user is linked to a professional of the Agenda and does not run the
     * agenda (no `leads:edit`): the service layout shows only Minha agenda.
     * Display only; every route checks permissions on its own.
     */
    professionalOnly: boolean;
    /**
     * The role itself is confined to "Minha agenda" (Terapeuta): the server
     * refuses every other screen, so the dashboard sends them back there.
     */
    ownAgendaOnly: boolean;
    /** The finance profile is confined to the financial review screen. */
    billingOnly: boolean;
    /** The sign-in no longer counts (ended by a password reset, archived person or suspended company). */
    sessionEnded: boolean;
}

const FALLBACK: WorkspaceShell = { workspace: DEFAULT_WORKSPACE, brand: { name: 'Sua organização', logoUrl: null, logoTone: 'dark' }, professionalOnly: false, ownAgendaOnly: false, billingOnly: false, sessionEnded: false };

const ENDED_SESSION = /^(Unauthorized|Forbidden: organization suspended)/;

async function professionalAccess(organizationId: string, userId: string): Promise<{ professionalOnly: boolean; ownAgendaOnly: boolean; billingOnly: boolean }> {
    const { data } = await createAdminClient().from('profiles').select('role').eq('id', userId).eq('organization_id', organizationId).maybeSingle();
    const role = (data as { role: string | null } | null)?.role;
    if (role === 'finance') return { professionalOnly: false, ownAgendaOnly: false, billingOnly: true };
    // A therapist always gets only "Minha agenda", linked to a professional or not yet.
    if (isOwnAgendaOnlyRole(role)) return { professionalOnly: true, ownAgendaOnly: true, billingOnly: false };
    if (roleAllowsPermission(role, 'leads:edit')) return { professionalOnly: false, ownAgendaOnly: false, billingOnly: false };
    const notes = await SessionNoteService.settings(organizationId);
    return { professionalOnly: Object.values(notes.professionalUsers).includes(userId.toLowerCase()), ownAgendaOnly: false, billingOnly: false };
}

/**
 * Shell settings for the signed-in user's organization. Read-only and never
 * throws: a failure falls back to the default commercial layout. Cached per
 * request, so the root and dashboard layouts share one read.
 */
export const loadWorkspaceShell = cache(async (): Promise<WorkspaceShell> => {
    try {
        const { organizationId, userId } = await requireSessionContext({ allowOwnAgendaOnly: true, allowBillingOnly: true });
        const [stored, funnel, org, professional] = await Promise.all([
            SettingsService.getWorkspaceSettings(organizationId),
            SettingsService.getLeadFunnelSettings(organizationId),
            SettingsService.getOrgSettings(organizationId).catch(() => null),
            professionalAccess(organizationId, userId).catch(() => ({ professionalOnly: false, ownAgendaOnly: false, billingOnly: false })),
        ]);
        const brand = resolveOrganizationBrand(org);
        return {
            workspace: resolveWorkspace(stored, funnel.preset),
            brand: {
                name: org?.name?.trim() ? brand.displayName : FALLBACK.brand.name,
                logoUrl: brand.usesDefaultLogo ? null : brand.logoUrl,
                logoTone: org?.logo_tone === 'light' ? 'light' : 'dark',
            },
            professionalOnly: professional.professionalOnly,
            ownAgendaOnly: professional.ownAgendaOnly,
            billingOnly: professional.billingOnly,
            sessionEnded: false,
        };
    } catch (error) {
        return { ...FALLBACK, sessionEnded: error instanceof Error && ENDED_SESSION.test(error.message) };
    }
});
