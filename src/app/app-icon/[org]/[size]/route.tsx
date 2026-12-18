import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { SettingsService } from '@/services/SettingsService';
import { resolveOrganizationBrand } from '@/config/brand';
import { APP_INSTALL_COLORS } from '@/design-system/app-install-colors';
import { createTtlCache } from '@/lib/ttl-cache';

export const dynamic = 'force-dynamic';

const SIZES: Record<string, { size: number; padding: number }> = {
    '180': { size: 180, padding: 0.14 },
    '192': { size: 192, padding: 0.14 },
    '512': { size: 512, padding: 0.14 },
    // Android cuts maskable icons into a circle: the logo stays inside the middle 60%.
    maskable: { size: 512, padding: 0.24 },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_CONTROL = 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=86400';

// The route is public: any valid UUID reaches it. Rendered icons are kept for a while (the platform's
// own icon once per size, an organization's logo once per size), and an organization without a logo
// of its own is remembered, so repeated addresses do not read the database or draw again. A made-up
// address still costs one settings read, once per cache period; it never costs a new drawing.
const images = createTtlCache<Promise<ArrayBuffer>>({ ttlMs: 10 * 60_000, maxEntries: 200 });
const withoutLogo = createTtlCache<true>({ ttlMs: 10 * 60_000, maxEntries: 2000 });

async function defaultIcon(): Promise<string> {
    const file = await readFile(path.join(process.cwd(), 'public', 'assets', 'brand', 'icon.png'));
    return `data:image/png;base64,${file.toString('base64')}`;
}

async function render(src: string | null, spec: { size: number; padding: number }): Promise<ArrayBuffer> {
    const inner = Math.round(spec.size * (1 - spec.padding * 2));
    const image = new ImageResponse(
        (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: APP_INSTALL_COLORS.iconBackground }}>
                {src
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={src} alt="" width={inner} height={inner} style={{ objectFit: 'contain', width: inner, height: inner }} />
                    : <div style={{ fontSize: inner * 0.6, fontWeight: 700, color: APP_INSTALL_COLORS.iconLetter }}>A</div>}
            </div>
        ),
        { width: spec.size, height: spec.size },
    );
    return image.arrayBuffer();
}

/** Renders once per key; a failed render is not kept. */
function cached(key: string, build: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
    const known = images.get(key);
    if (known) return known;
    const pending = build();
    images.set(key, pending);
    pending.catch(() => images.delete(key));
    return pending;
}

const respond = (bytes: ArrayBuffer, cacheControl = CACHE_CONTROL) => new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Cache-Control': cacheControl } });

/** Icon of the installed app: the organization's logo on a white square (public: a logo is not private). */
export async function GET(_request: Request, { params }: { params: Promise<{ org: string; size: string }> }) {
    const { org, size } = await params;
    const spec = SIZES[size];
    if (!spec || (org !== 'default' && !UUID.test(org))) return new Response('Not found', { status: 404 });
    const key = org.toLowerCase();
    try {
        if (key !== 'default' && !withoutLogo.get(key)) {
            const own = images.get(`${key}:${size}`);
            if (own) return respond(await own);
            let unreadable = false;
            const settings = await SettingsService.getOrgSettings(key).catch(() => { unreadable = true; return null; });
            // A read that failed says nothing about the logo: the platform's icon for now, not remembered and not cached.
            if (unreadable) return respond(await cached(`default:${size}`, async () => render(await defaultIcon().catch(() => null), spec)), 'no-store');
            const brand = resolveOrganizationBrand(settings);
            if (!brand.usesDefaultLogo && /^data:image\/(png|jpeg|webp|gif);base64,/.test(brand.logoUrl)) {
                const logo = brand.logoUrl;
                return respond(await cached(`${key}:${size}`, () => render(logo, spec)));
            }
            // Unknown organization or one without a logo of its own: the platform's icon.
            withoutLogo.set(key, true);
        }
        return respond(await cached(`default:${size}`, async () => render(await defaultIcon().catch(() => null), spec)));
    } catch {
        return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
}
