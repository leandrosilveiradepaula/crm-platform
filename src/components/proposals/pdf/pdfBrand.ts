import type { OrganizationBrand } from '@/config/brand';
import { LOGO_BASE64 } from './pdfAssetsBase64';

/**
 * Logo source for server-side PDF rendering: the organization's configured
 * absolute logo URL when present, otherwise the embedded neutral platform logo.
 */
export function pdfLogoSource(brand: OrganizationBrand): string {
    return !brand.usesDefaultLogo && /^(https?:|data:image\/)/.test(brand.logoUrl) ? brand.logoUrl : LOGO_BASE64;
}
