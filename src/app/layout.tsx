import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { PLATFORM_PRODUCT } from "@/config/brand";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { getUserTheme } from "@/app/actions/theme-actions";
import { Toaster } from "@/components/ui/sonner";
import { loadWorkspaceShell } from "@/lib/workspace-shell";
import { DEFAULT_BRAND_COLOR } from "@/config/workspace";
import { APP_INSTALL_COLORS } from "@/design-system/app-install-colors";
import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
import { requireSessionContext } from "@/lib/auth-server";

const inter = Inter({ subsets: ["latin"], variable: "--ds-font-inter" });

export const metadata: Metadata = {
  title: PLATFORM_PRODUCT.name,
  description: "CRM modular, multiempresa e configurável",
  // Installable on the phone ("Adicionar à tela inicial"); the manifest link is in <head> below.
  appleWebApp: { capable: true, title: PLATFORM_PRODUCT.shortName, statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: APP_INSTALL_COLORS.background },
    { media: "(prefers-color-scheme: dark)", color: APP_INSTALL_COLORS.backgroundDark },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [theme, shell] = await Promise.all([getUserTheme(), loadWorkspaceShell()]);
  // Only an organization with a logo of its own needs its id for the icon; everyone else (and every
  // public page without a session) uses the platform's, with no extra read.
  const session = shell.brand.logoUrl ? await requireSessionContext({ allowOwnAgendaOnly: true }).catch(() => null) : null;
  const appIcon = session ? session.organizationId : "default";
  // Brand color is a vetted preset name, applied as a data attribute that
  // tokens.css maps to color primitives; the default needs no attribute.
  const brandColor = shell.workspace.color === DEFAULT_BRAND_COLOR ? undefined : shell.workspace.color;

  return (
    <html lang="pt-BR" suppressHydrationWarning className={inter.variable} data-brand-color={brandColor}>
      <head>
        {/* With the session cookie, so the installed app carries the organization's name and icon. */}
        <link rel="manifest" href="/app.webmanifest" crossOrigin="use-credentials" />
        <link rel="apple-touch-icon" href={`/app-icon/${appIcon}/180`} />
      </head>
      <body>
        <ServiceWorkerRegister />
        <ThemeProvider initialTheme={theme}>
          <AuthProvider>
            {children}
            <Toaster />
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
