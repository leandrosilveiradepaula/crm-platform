import { cache } from 'react';
import { requireSessionContext } from '@/lib/auth-server';
import { SettingsService } from '@/services/SettingsService';
import { resolveOrganizationBrand } from '@/config/brand';
import { DEFAULT_WORKSPACE, resolveWorkspace, type Workspace } from '@/config/workspace';

export interface WorkspaceShell {
    workspace: Workspace;
    /** Organization name and logo for the navigation header. */
    brand: { name: string; logoUrl: string | null; logoTone: 'light' | 'dark' };
}

const FALLBACK: WorkspaceShell = { workspace: DEFAULT_WORKSPACE, brand: { name: 'Sua organização', logoUrl: null, logoTone: 'dark' } };

/**
 * Shell settings for the signed-in user's organization. Read-only and never
 * throws: a failure falls back to the default commercial layout. Cached per
 * request, so the root and dashboard layouts share one read.
 */
export const loadWorkspaceShell = cache(async (): Promise<WorkspaceShell> => {
    try {
        const { organizationId } = await requireSessionContext();
        const [stored, funnel, org] = await Promise.all([
            SettingsService.getWorkspaceSettings(organizationId),
            SettingsService.getLeadFunnelSettings(organizationId),
            SettingsService.getOrgSettings(organizationId).catch(() => null),
        ]);
        const brand = resolveOrganizationBrand(org);
        return {
            workspace: resolveWorkspace(stored, funnel.preset),
            brand: {
                name: org?.name?.trim() ? brand.displayName : FALLBACK.brand.name,
                logoUrl: brand.usesDefaultLogo ? null : brand.logoUrl,
                logoTone: org?.logo_tone === 'light' ? 'light' : 'dark',
            },
        };
    } catch {
        return FALLBACK;
    }
});
