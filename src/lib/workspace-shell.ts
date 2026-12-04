import { cache } from 'react';
import { requireSessionContext } from '@/lib/auth-server';
import { SettingsService } from '@/services/SettingsService';
import { resolveOrganizationBrand } from '@/config/brand';
import { DEFAULT_WORKSPACE, resolveWorkspace, type Workspace } from '@/config/workspace';
import { createAdminClient } from '@/lib/supabase/admin';
import { roleAllowsPermission } from '@/lib/permission-matrix';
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
}

const FALLBACK: WorkspaceShell = { workspace: DEFAULT_WORKSPACE, brand: { name: 'Sua organização', logoUrl: null, logoTone: 'dark' }, professionalOnly: false };

async function isProfessionalOnly(organizationId: string, userId: string): Promise<boolean> {
    const { data } = await createAdminClient().from('profiles').select('role').eq('id', userId).eq('organization_id', organizationId).maybeSingle();
    if (roleAllowsPermission((data as { role: string | null } | null)?.role, 'leads:edit')) return false;
    const notes = await SessionNoteService.settings(organizationId);
    return Object.values(notes.professionalUsers).includes(userId.toLowerCase());
}

/**
 * Shell settings for the signed-in user's organization. Read-only and never
 * throws: a failure falls back to the default commercial layout. Cached per
 * request, so the root and dashboard layouts share one read.
 */
export const loadWorkspaceShell = cache(async (): Promise<WorkspaceShell> => {
    try {
        const { organizationId, userId } = await requireSessionContext();
        const [stored, funnel, org, professionalOnly] = await Promise.all([
            SettingsService.getWorkspaceSettings(organizationId),
            SettingsService.getLeadFunnelSettings(organizationId),
            SettingsService.getOrgSettings(organizationId).catch(() => null),
            isProfessionalOnly(organizationId, userId).catch(() => false),
        ]);
        const brand = resolveOrganizationBrand(org);
        return {
            workspace: resolveWorkspace(stored, funnel.preset),
            brand: {
                name: org?.name?.trim() ? brand.displayName : FALLBACK.brand.name,
                logoUrl: brand.usesDefaultLogo ? null : brand.logoUrl,
                logoTone: org?.logo_tone === 'light' ? 'light' : 'dark',
            },
            professionalOnly,
        };
    } catch {
        return FALLBACK;
    }
});
