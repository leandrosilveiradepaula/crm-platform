/**
 * Single source of platform and organization identity.
 *
 * Platform values are neutral defaults for a fresh installation. Each
 * organization can override display name, legal identification and logo
 * through its existing settings (`app_settings` key `organization`, see
 * SettingsService.OrgSettings). Colors keep flowing through the existing
 * proposal theme props and Design System tokens; nothing here defines color.
 */

export const PLATFORM_PRODUCT = {
    name: 'CRM Platform',
    shortName: 'CRM',
    copyrightHolder: 'CRM Platform',
    /** Login wordmark: lead text followed by an accent-colored part. */
    wordmark: { lead: 'CRM', accent: 'PLATFORM' },
} as const;

/** Neutral public assets bundled with the platform (no third-party branding). */
export const PLATFORM_ASSETS = {
    logo: '/assets/brand/logo.png',
    icon: '/assets/brand/icon.png',
    coverImage: '/assets/brand/cover.jpg',
    closingImage: '/assets/brand/closing.jpg',
} as const;

export interface OrganizationBrand {
    /** Name shown on documents, portal and headers. */
    displayName: string;
    /** Legal entity name used where the source showed the company billing card. */
    legalName: string;
    /** Company tax id as stored in settings; empty when not configured. */
    cnpj: string;
    /** State registration (IE) as stored in settings; empty when not configured. */
    stateRegistration: string;
    /** Short subtitle used on proposal covers and document footers. */
    tagline: string;
    /** Public path or absolute URL of the organization logo. */
    logoUrl: string;
    /** True when the logo is the bundled platform default. */
    usesDefaultLogo: boolean;
}

export const DEFAULT_ORGANIZATION_BRAND: OrganizationBrand = Object.freeze({
    displayName: 'Sua Empresa',
    legalName: 'Sua Empresa',
    cnpj: '',
    stateRegistration: '',
    tagline: 'Soluções para o seu negócio',
    logoUrl: PLATFORM_ASSETS.logo,
    usesDefaultLogo: true,
});

/** Subset of organization settings that carries identity. */
export interface OrganizationBrandSettings {
    name?: string | null;
    legal_name?: string | null;
    cnpj?: string | null;
    ie?: string | null;
    tagline?: string | null;
    logo_url?: string | null;
}

const clean = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function resolveOrganizationBrand(settings?: OrganizationBrandSettings | null): OrganizationBrand {
    const name = clean(settings?.name);
    const logo = clean(settings?.logo_url);
    return {
        displayName: name || DEFAULT_ORGANIZATION_BRAND.displayName,
        legalName: clean(settings?.legal_name) || name || DEFAULT_ORGANIZATION_BRAND.legalName,
        cnpj: clean(settings?.cnpj),
        stateRegistration: clean(settings?.ie),
        tagline: clean(settings?.tagline) || DEFAULT_ORGANIZATION_BRAND.tagline,
        logoUrl: logo || DEFAULT_ORGANIZATION_BRAND.logoUrl,
        usesDefaultLogo: !logo,
    };
}

/** Footer text used on every proposal page, e.g. "Sua Empresa - Confidencial". */
export function documentFooter(brand: OrganizationBrand, suffix: string): string {
    return `${brand.displayName} - ${suffix}`;
}

/**
 * Billing performed directly by the organization (as opposed to a distributor).
 * The stored data value remains `infodive` for compatibility with the imported
 * schema; only the visible label is neutral. See docs/handoff/IMPORT_INVENTORY.md.
 */
export const OWN_BILLING_ENTITY_VALUE = 'infodive' as const;
export const OWN_BILLING_LABEL = 'Próprio';
