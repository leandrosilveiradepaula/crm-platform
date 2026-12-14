import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { SettingsService } from '@/services/SettingsService';
import { resolveOrganizationBrand } from '@/config/brand';
import { APP_INSTALL_COLORS } from '@/design-system/app-install-colors';

export const dynamic = 'force-dynamic';

const SIZES: Record<string, { size: number; padding: number }> = {
    '180': { size: 180, padding: 0.14 },
    '192': { size: 192, padding: 0.14 },
    '512': { size: 512, padding: 0.14 },
    // Android cuts maskable icons into a circle: the logo stays inside the middle 60%.
    maskable: { size: 512, padding: 0.24 },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function defaultIcon(): Promise<string> {
    const file = await readFile(path.join(process.cwd(), 'public', 'assets', 'brand', 'icon.png'));
    return `data:image/png;base64,${file.toString('base64')}`;
}

/** Icon of the installed app: the organization's logo on a white square (public: a logo is not private). */
export async function GET(_request: Request, { params }: { params: Promise<{ org: string; size: string }> }) {
    const { org, size } = await params;
    const spec = SIZES[size];
    if (!spec || (org !== 'default' && !UUID.test(org))) return new Response('Not found', { status: 404 });
    let logo: string | null = null;
    if (org !== 'default') {
        const settings = await SettingsService.getOrgSettings(org).catch(() => null);
        const brand = resolveOrganizationBrand(settings);
        if (!brand.usesDefaultLogo && /^data:image\/(png|jpeg|webp|gif);base64,/.test(brand.logoUrl)) logo = brand.logoUrl;
    }
    const src = logo ?? await defaultIcon().catch(() => null);
    const inner = Math.round(spec.size * (1 - spec.padding * 2));
    return new ImageResponse(
        (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: APP_INSTALL_COLORS.iconBackground }}>
                {src
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={src} alt="" width={inner} height={inner} style={{ objectFit: 'contain', width: inner, height: inner }} />
                    : <div style={{ fontSize: inner * 0.6, fontWeight: 700, color: APP_INSTALL_COLORS.iconLetter }}>A</div>}
            </div>
        ),
        { width: spec.size, height: spec.size, headers: { 'Cache-Control': 'public, max-age=86400' } },
    );
}
