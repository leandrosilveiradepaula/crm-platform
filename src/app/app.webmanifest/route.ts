import { NextResponse } from 'next/server';
import { requireSessionContext } from '@/lib/auth-server';
import { loadWorkspaceShell } from '@/lib/workspace-shell';
import { PLATFORM_PRODUCT } from '@/config/brand';
import { APP_INSTALL_COLORS } from '@/design-system/app-install-colors';

export const dynamic = 'force-dynamic';

/**
 * Manifest of the installable CRM ("Adicionar à tela inicial" on Android and
 * iPhone). With a session it carries the organization's name and icon, and a
 * professional who only has "Minha agenda" opens straight on it; without one
 * it is the platform's.
 */
export async function GET() {
    const context = await requireSessionContext({ allowOwnAgendaOnly: true }).catch(() => null);
    const shell = context ? await loadWorkspaceShell() : null;
    const name = shell && shell.brand.name !== 'Sua organização' ? shell.brand.name : PLATFORM_PRODUCT.name;
    const icon = shell?.brand.logoUrl && context ? context.organizationId : 'default';
    const startUrl = shell?.professionalOnly ? '/minha-agenda' : '/';
    const manifest = {
        id: '/',
        name,
        short_name: name.length > 14 ? (shell?.professionalOnly ? 'Agenda' : PLATFORM_PRODUCT.shortName) : name,
        description: 'Agenda e atendimento',
        lang: 'pt-BR',
        start_url: startUrl,
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: APP_INSTALL_COLORS.background,
        theme_color: APP_INSTALL_COLORS.background,
        icons: [
            { src: `/app-icon/${icon}/192`, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: `/app-icon/${icon}/512`, sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: `/app-icon/${icon}/maskable`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [{ name: 'Minha agenda', url: '/minha-agenda' }],
    };
    return new NextResponse(JSON.stringify(manifest), {
        headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'private, no-cache' },
    });
}
