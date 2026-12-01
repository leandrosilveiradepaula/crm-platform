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

// ─── Organization logo upload ────────────────────────────────────────────────

/** Largest logo file accepted from Settings (decoded bytes). */
export const LOGO_MAX_BYTES = 256 * 1024;
/** Light logos sit straight on the dark navigation; dark ones get a white plate. */
export const LOGO_TONES = ['light', 'dark'] as const;
export type LogoTone = typeof LOGO_TONES[number];
export const isLogoTone = (value: unknown): value is LogoTone =>
    typeof value === 'string' && (LOGO_TONES as readonly string[]).includes(value);

const LOGO_SIGNATURES: Readonly<Record<string, (bytes: Uint8Array) => boolean>> = {
    png: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
    jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    webp: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
};

/**
 * A logo uploaded in Settings is stored as a data URL. Only PNG, JPEG and
 * WebP whose bytes match the declared type, up to LOGO_MAX_BYTES; SVG is
 * refused because it can carry scripts.
 */
export function isAcceptedLogoDataUrl(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > Math.ceil(LOGO_MAX_BYTES / 3) * 4 + 40) return false;
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) return false;
    let bytes: Uint8Array;
    try {
        bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
    } catch {
        return false;
    }
    return bytes.length > 12 && bytes.length <= LOGO_MAX_BYTES && LOGO_SIGNATURES[match[1]](bytes);
}
